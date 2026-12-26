package httpapi

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"co-tuong-wiki-api/internal/engine"
	"co-tuong-wiki-api/internal/lessons"
)

type testEngine struct {
	source    engine.Source
	available bool
	analyze   func(context.Context, engine.Request) (engine.Response, error)
}

func (e *testEngine) Source() engine.Source         { return e.source }
func (e *testEngine) Capabilities() engine.Capabilities { return engine.Capabilities{MultiPV: true} }
func (e *testEngine) Available() bool               { return e.available }
func (e *testEngine) Analyze(ctx context.Context, request engine.Request) (engine.Response, error) {
	if e.analyze != nil {
		return e.analyze(ctx, request)
	}
	return engine.Response{FEN: request.FEN, SideToMove: request.SideToMove, Source: e.source}, nil
}

func serverWithEngines(engines *engine.Registry) *Server {
	server := &Server{mux: http.NewServeMux(), engines: engines, lineEvalCache: newLineEvaluationByteCache(256)}
	server.routes()
	return server
}

func writeLessonsFixture(t *testing.T) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "lessons.json")
	body := []byte(`[
		{
			"id": "lesson-1",
			"title": "Pháo đầu",
			"category": "Khai cuộc",
			"difficulty": "Nhập môn",
			"lines": [
				{
					"id": "line-1",
					"title": "Line 1",
					"moves": [
						{"id": "m1", "side": "red", "from": {"file": 7, "rank": 7}, "to": {"file": 4, "rank": 7}, "comment": "first"}
					]
				}
			],
			"choice": {"prompt": "", "options": []}
		},
		{
			"id": "lesson-2",
			"title": "Bình phong mã",
			"category": "Trung cuộc",
			"difficulty": "Cơ bản",
			"initialFen": "rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C5C1/9/RNBAKABNR w - - 0 1",
			"lines": [],
			"choice": {"prompt": "", "options": []}
		}
	]`)
	if err := os.WriteFile(path, body, 0o644); err != nil {
		t.Fatal(err)
	}
	return path
}

func newFixtureServer(t *testing.T) *Server {
	t.Helper()
	repo, err := lessons.LoadRepository(writeLessonsFixture(t))
	if err != nil {
		t.Fatalf("load fixture repository: %v", err)
	}
	server := NewServer(repo).(*Server)
	return server
}

func writeCombinedFixture(t *testing.T) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "combined-lesson.json")
	body := []byte(`{
		"id": "combined",
		"title": "Tổng hợp",
		"category": "Tổng hợp",
		"difficulty": "Tất cả",
		"lines": [
			{
				"id": "line-a",
				"title": "Line A",
				"initialFen": "rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C5C1/9/RNBAKABNR w - - 0 1",
				"moves": [
					{"id": "a1", "side": "red", "from": {"file": 7, "rank": 7}, "to": {"file": 4, "rank": 7}, "comment": "a1"},
					{"id": "a2", "side": "black", "from": {"file": 1, "rank": 0}, "to": {"file": 2, "rank": 2}, "comment": "a2"},
					{"id": "a3", "side": "red", "from": {"file": 7, "rank": 9}, "to": {"file": 6, "rank": 7}, "comment": "a3"}
				]
			},
			{
				"id": "line-b",
				"title": "Line B",
				"moves": [
					{"id": "b1", "side": "red", "from": {"file": 7, "rank": 7}, "to": {"file": 4, "rank": 7}, "comment": "b1"},
					{"id": "b2", "side": "black", "from": {"file": 7, "rank": 0}, "to": {"file": 6, "rank": 2}, "comment": "b2"}
				]
			},
			{
				"id": "line-c",
				"title": "Line C",
				"initialFen": "4k4/9/9/9/9/9/9/9/9/4K4 w - - 0 1",
				"moves": [
					{"id": "c1", "side": "red", "from": {"file": 4, "rank": 9}, "to": {"file": 4, "rank": 8}, "comment": "c1"}
				]
			}
		],
		"choice": {"prompt": "", "options": []}
	}`)
	if err := os.WriteFile(path, body, 0o644); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestHealthAndCatalogRoutes(t *testing.T) {
	server := newFixtureServer(t)

	t.Run("health", func(t *testing.T) {
		response := httptest.NewRecorder()
		server.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/health", nil))
		if response.Code != http.StatusOK || !strings.Contains(response.Body.String(), `"status":"ok"`) {
			t.Fatalf("health = %d %s", response.Code, response.Body.String())
		}
	})

	t.Run("categories with ETag", func(t *testing.T) {
		first := httptest.NewRecorder()
		server.ServeHTTP(first, httptest.NewRequest(http.MethodGet, "/api/categories", nil))
		if first.Code != http.StatusOK || first.Body.String() != `["Khai cuộc","Trung cuộc"]` {
			t.Fatalf("categories = %d %s", first.Code, first.Body.String())
		}
		if first.Header().Get("ETag") == "" || first.Header().Get("X-Data-Version") == "" || first.Header().Get("Last-Modified") == "" {
			t.Fatalf("missing headers: %v", first.Header())
		}
		if first.Header().Get("Cache-Control") != "public, max-age=0, must-revalidate" || first.Header().Get("X-Cache") != "hit" {
			t.Fatalf("unexpected cache headers: %v", first.Header())
		}
		second := httptest.NewRequest(http.MethodGet, "/api/categories", nil)
		second.Header.Set("If-None-Match", `"other", `+first.Header().Get("ETag"))
		secondRec := httptest.NewRecorder()
		server.ServeHTTP(secondRec, second)
		if secondRec.Code != http.StatusNotModified || secondRec.Body.Len() != 0 || secondRec.Header().Get("X-Cache") != "revalidate" {
			t.Fatalf("304 = %d %q %s", secondRec.Code, secondRec.Body.String(), secondRec.Header().Get("X-Cache"))
		}
		wildcard := httptest.NewRequest(http.MethodGet, "/api/categories", nil)
		wildcard.Header.Set("If-None-Match", "*")
		wildcardRec := httptest.NewRecorder()
		server.ServeHTTP(wildcardRec, wildcard)
		if wildcardRec.Code != http.StatusNotModified {
			t.Fatalf("wildcard status = %d", wildcardRec.Code)
		}
	})

	t.Run("lessons filters and caching", func(t *testing.T) {
		response := httptest.NewRecorder()
		server.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/lessons?category=%20khai%20cu%E1%BB%99c%20&q=ph%C3%A1o", nil))
		if response.Code != http.StatusOK {
			t.Fatalf("lessons status = %d %s", response.Code, response.Body.String())
		}
		var summaries []lessons.Summary
		if err := json.Unmarshal(response.Body.Bytes(), &summaries); err != nil {
			t.Fatal(err)
		}
		if len(summaries) != 1 || summaries[0].ID != "lesson-1" {
			t.Fatalf("summaries = %+v", summaries)
		}
		etag := response.Header().Get("ETag")
		if etag == "" {
			t.Fatal("missing ETag")
		}
		other := httptest.NewRecorder()
		server.ServeHTTP(other, httptest.NewRequest(http.MethodGet, "/api/lessons?category=Trung+cu%E1%BB%99c", nil))
		if other.Header().Get("ETag") == etag {
			t.Fatal("different filter scopes must have different ETags")
		}
		notModified := httptest.NewRequest(http.MethodGet, "/api/lessons?category=%20khai%20cu%E1%BB%99c%20&q=ph%C3%A1o", nil)
		notModified.Header.Set("If-None-Match", etag)
		notModifiedRec := httptest.NewRecorder()
		server.ServeHTTP(notModifiedRec, notModified)
		if notModifiedRec.Code != http.StatusNotModified {
			t.Fatalf("lessons 304 = %d", notModifiedRec.Code)
		}
		all := httptest.NewRecorder()
		server.ServeHTTP(all, httptest.NewRequest(http.MethodGet, "/api/lessons", nil))
		if err := json.Unmarshal(all.Body.Bytes(), &summaries); err != nil || len(summaries) != 2 {
			t.Fatalf("all lessons = %s err %v", all.Body.String(), err)
		}
	})

	t.Run("lesson detail", func(t *testing.T) {
		response := httptest.NewRecorder()
		server.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/lessons/lesson-1", nil))
		if response.Code != http.StatusOK {
			t.Fatalf("detail status = %d %s", response.Code, response.Body.String())
		}
		var lesson lessons.Lesson
		if err := json.Unmarshal(response.Body.Bytes(), &lesson); err != nil || lesson.ID != "lesson-1" || len(lesson.Lines) != 1 {
			t.Fatalf("lesson = %+v err %v", lesson, err)
		}
		missing := httptest.NewRecorder()
		server.ServeHTTP(missing, httptest.NewRequest(http.MethodGet, "/api/lessons/missing", nil))
		if missing.Code != http.StatusNotFound || !strings.Contains(missing.Body.String(), "lesson not found") {
			t.Fatalf("missing = %d %s", missing.Code, missing.Body.String())
		}
		notModified := httptest.NewRequest(http.MethodGet, "/api/lessons/lesson-1", nil)
		notModified.Header.Set("If-None-Match", response.Header().Get("ETag"))
		notModifiedRec := httptest.NewRecorder()
		server.ServeHTTP(notModifiedRec, notModified)
		if notModifiedRec.Code != http.StatusNotModified {
			t.Fatalf("detail 304 = %d", notModifiedRec.Code)
		}
	})

	t.Run("wrong method and unknown path", func(t *testing.T) {
		postHealth := httptest.NewRecorder()
		server.ServeHTTP(postHealth, httptest.NewRequest(http.MethodPost, "/api/health", nil))
		if postHealth.Code != http.StatusMethodNotAllowed {
			t.Fatalf("POST health = %d", postHealth.Code)
		}
		missing := httptest.NewRecorder()
		server.ServeHTTP(missing, httptest.NewRequest(http.MethodGet, "/api/nope", nil))
		if missing.Code != http.StatusNotFound {
			t.Fatalf("unknown path = %d", missing.Code)
		}
	})
}

func TestCORSAndOptions(t *testing.T) {
	server := newFixtureServer(t)
	for _, origin := range []string{"http://localhost:5173", "http://127.0.0.1:8090"} {
		request := httptest.NewRequest(http.MethodOptions, "/api/health", nil)
		request.Header.Set("Origin", origin)
		response := httptest.NewRecorder()
		server.ServeHTTP(response, request)
		if response.Code != http.StatusNoContent {
			t.Fatalf("OPTIONS %s = %d", origin, response.Code)
		}
		if response.Header().Get("Access-Control-Allow-Origin") != origin || response.Header().Get("Vary") != "Origin" {
			t.Fatalf("CORS headers for %s: %v", origin, response.Header())
		}
		if response.Header().Get("Access-Control-Allow-Headers") != "Content-Type, If-None-Match" ||
			response.Header().Get("Access-Control-Allow-Methods") != "GET, POST, OPTIONS" ||
			response.Header().Get("Access-Control-Expose-Headers") != "ETag, Last-Modified, X-Cache, X-Data-Version" {
			t.Fatalf("CORS capabilities: %v", response.Header())
		}
	}
	for _, origin := range []string{"https://evil.example", "http://localhost.evil.example:80", "http://localhost", ""} {
		request := httptest.NewRequest(http.MethodGet, "/api/health", nil)
		if origin != "" {
			request.Header.Set("Origin", origin)
		}
		response := httptest.NewRecorder()
		server.ServeHTTP(response, request)
		if response.Header().Get("Access-Control-Allow-Origin") != "" {
			t.Fatalf("origin %q should not be allowed", origin)
		}
	}
	optionsNoOrigin := httptest.NewRecorder()
	server.ServeHTTP(optionsNoOrigin, httptest.NewRequest(http.MethodOptions, "/api/health", nil))
	if optionsNoOrigin.Code != http.StatusNoContent {
		t.Fatalf("OPTIONS without origin = %d", optionsNoOrigin.Code)
	}
}

func TestCombinedLessonEndpointsBoundaries(t *testing.T) {
	t.Setenv("COMBINED_LESSON_FILE", writeCombinedFixture(t))
	server := newFixtureServer(t)

	t.Run("overview metadata and 304", func(t *testing.T) {
		response := httptest.NewRecorder()
		server.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/combined-lesson", nil))
		if response.Code != http.StatusOK {
			t.Fatalf("status = %d %s", response.Code, response.Body.String())
		}
		var payload combinedLessonOverview
		if err := json.Unmarshal(response.Body.Bytes(), &payload); err != nil {
			t.Fatal(err)
		}
		if len(payload.Lines) != 3 || payload.Lines[0].Phase != "opening" || payload.Lines[0].MoveCount != 3 || payload.Lines[2].Phase != "endgame" || payload.Lines[2].PieceCount != 2 {
			t.Fatalf("overview = %+v", payload)
		}
		etag := response.Header().Get("ETag")
		second := httptest.NewRequest(http.MethodGet, "/api/combined-lesson", nil)
		second.Header.Set("If-None-Match", etag)
		secondRec := httptest.NewRecorder()
		server.ServeHTTP(secondRec, second)
		if secondRec.Code != http.StatusNotModified {
			t.Fatalf("overview 304 = %d", secondRec.Code)
		}
	})

	t.Run("moves windows clamp query values and filter phase", func(t *testing.T) {
		response := httptest.NewRecorder()
		server.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/combined-lesson/moves?from=-5&limit=999&phase=opening", nil))
		if response.Code != http.StatusOK {
			t.Fatalf("status = %d %s", response.Code, response.Body.String())
		}
		var window combinedStepMoveWindow
		if err := json.Unmarshal(response.Body.Bytes(), &window); err != nil {
			t.Fatal(err)
		}
		if window.From != 0 || window.Limit != 8 || len(window.Lines) != 2 {
			t.Fatalf("window = %+v", window)
		}
		if len(window.Lines[0].Moves) != 3 || window.Lines[0].TotalMoves != 3 || window.Lines[0].Phase != "opening" {
			t.Fatalf("line window = %+v", window.Lines[0])
		}
		etagResponse := httptest.NewRecorder()
		server.ServeHTTP(etagResponse, httptest.NewRequest(http.MethodGet, "/api/combined-lesson/moves?from=0&limit=8&phase=opening", nil))
		etag := etagResponse.Header().Get("ETag")
		if etag == "" {
			t.Fatal("missing ETag")
		}
		conditional := httptest.NewRequest(http.MethodGet, "/api/combined-lesson/moves?from=0&limit=8&phase=opening", nil)
		conditional.Header.Set("If-None-Match", etag)
		conditionalRec := httptest.NewRecorder()
		server.ServeHTTP(conditionalRec, conditional)
		if conditionalRec.Code != http.StatusNotModified {
			t.Fatalf("moves 304 = %d", conditionalRec.Code)
		}
		pastEnd := httptest.NewRecorder()
		server.ServeHTTP(pastEnd, httptest.NewRequest(http.MethodGet, "/api/combined-lesson/moves?from=999&limit=1", nil))
		var emptyWindow combinedStepMoveWindow
		if err := json.Unmarshal(pastEnd.Body.Bytes(), &emptyWindow); err != nil || len(emptyWindow.Lines) != 3 || len(emptyWindow.Lines[0].Moves) != 0 {
			t.Fatalf("past end window = %s err %v", pastEnd.Body.String(), err)
		}
		badQuery := httptest.NewRecorder()
		server.ServeHTTP(badQuery, httptest.NewRequest(http.MethodGet, "/api/combined-lesson/moves?from=abc&limit=xyz", nil))
		if badQuery.Code != http.StatusOK {
			t.Fatalf("bad numeric query = %d", badQuery.Code)
		}
	})

	t.Run("line moves window clamps and 404s", func(t *testing.T) {
		response := httptest.NewRecorder()
		server.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/combined-lesson/lines/line-a/moves?from=1&limit=1", nil))
		if response.Code != http.StatusOK {
			t.Fatalf("status = %d %s", response.Code, response.Body.String())
		}
		var window combinedLineMoveWindow
		if err := json.Unmarshal(response.Body.Bytes(), &window); err != nil {
			t.Fatal(err)
		}
		if window.LineID != "line-a" || window.From != 1 || window.TotalMoves != 3 || len(window.Moves) != 1 || window.Moves[0].Comment != "a2" {
			t.Fatalf("line window = %+v", window)
		}
		if window.Phase != "opening" || window.PieceCount != 32 {
			t.Fatalf("line metadata = %+v", window)
		}
		pastEnd := httptest.NewRecorder()
		server.ServeHTTP(pastEnd, httptest.NewRequest(http.MethodGet, "/api/combined-lesson/lines/line-a/moves?from=99&limit=2", nil))
		if err := json.Unmarshal(pastEnd.Body.Bytes(), &window); err != nil || len(window.Moves) != 0 || window.From != 3 {
			t.Fatalf("past end = %s err %v", pastEnd.Body.String(), err)
		}
		missing := httptest.NewRecorder()
		server.ServeHTTP(missing, httptest.NewRequest(http.MethodGet, "/api/combined-lesson/lines/nope/moves", nil))
		if missing.Code != http.StatusNotFound {
			t.Fatalf("missing line = %d", missing.Code)
		}
		etag := response.Header().Get("ETag")
		if etag == "" {
			t.Fatal("missing ETag")
		}
	})

	t.Run("next steps rejects bad input and filters prefix/phase", func(t *testing.T) {
		bad := httptest.NewRecorder()
		server.ServeHTTP(bad, httptest.NewRequest(http.MethodPost, "/api/combined-lesson/next-steps", strings.NewReader("{")))
		if bad.Code != http.StatusBadRequest {
			t.Fatalf("bad JSON = %d", bad.Code)
		}
		body := `{
			"phase": "opening",
			"initialFen": "` + defaultXiangqiFEN + `",
			"from": 2,
			"limit": 50,
			"prefix": [
				{"side":"red","from":{"file":7,"rank":7},"to":{"file":4,"rank":7}},
				{"side":"black","from":{"file":1,"rank":0},"to":{"file":2,"rank":2}}
			]
		}`
		response := httptest.NewRecorder()
		server.ServeHTTP(response, httptest.NewRequest(http.MethodPost, "/api/combined-lesson/next-steps", strings.NewReader(body)))
		if response.Code != http.StatusOK {
			t.Fatalf("status = %d %s", response.Code, response.Body.String())
		}
		var window combinedStepMoveWindow
		if err := json.Unmarshal(response.Body.Bytes(), &window); err != nil {
			t.Fatal(err)
		}
		if window.From != 2 || window.Limit != 8 || len(window.Lines) != 1 || window.Lines[0].LineID != "line-a" {
			t.Fatalf("window = %+v", window)
		}
		if len(window.Lines[0].Moves) != 1 || window.Lines[0].Moves[0].Comment != "a3" {
			t.Fatalf("moves = %+v", window.Lines[0].Moves)
		}

		noMatch := httptest.NewRecorder()
		server.ServeHTTP(noMatch, httptest.NewRequest(http.MethodPost, "/api/combined-lesson/next-steps", strings.NewReader(`{"phase":"endgame","initialFen":"missing","prefix":[]}`)))
		if noMatch.Code != http.StatusOK || !strings.Contains(noMatch.Body.String(), `"lines":[]`) {
			t.Fatalf("no match = %d %s", noMatch.Code, noMatch.Body.String())
		}
	})

	t.Run("missing artifact returns 404 on every combined route", func(t *testing.T) {
		t.Setenv("COMBINED_LESSON_FILE", filepath.Join(t.TempDir(), "missing.json"))
		fresh := newFixtureServer(t)
		for _, request := range []*http.Request{
			httptest.NewRequest(http.MethodGet, "/api/combined-lesson", nil),
			httptest.NewRequest(http.MethodGet, "/api/combined-lesson/moves", nil),
			httptest.NewRequest(http.MethodPost, "/api/combined-lesson/next-steps", strings.NewReader(`{}`)),
			httptest.NewRequest(http.MethodGet, "/api/combined-lesson/lines/line-a/moves", nil),
		} {
			rec := httptest.NewRecorder()
			fresh.ServeHTTP(rec, request)
			if rec.Code != http.StatusNotFound {
				t.Fatalf("%s %s = %d %s", request.Method, request.URL.Path, rec.Code, rec.Body.String())
			}
		}
	})

	t.Run("invalid combined artifact JSON returns 404", func(t *testing.T) {
		path := filepath.Join(t.TempDir(), "bad.json")
		if err := os.WriteFile(path, []byte("{"), 0o644); err != nil {
			t.Fatal(err)
		}
		t.Setenv("COMBINED_LESSON_FILE", path)
		fresh := newFixtureServer(t)
		rec := httptest.NewRecorder()
		fresh.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/combined-lesson", nil))
		if rec.Code != http.StatusNotFound {
			t.Fatalf("invalid combined JSON = %d %s", rec.Code, rec.Body.String())
		}
	})
}

func TestAnalyzeHandlerWithStubEngines(t *testing.T) {
	fen := "9/9/9/9/9/9/9/9/9/9 w - - 0 1"
	t.Run("bad JSON and missing FEN", func(t *testing.T) {
		server := serverWithEngines(engine.NewRegistry(&testEngine{source: engine.SourcePikafish, available: true}))
		bad := httptest.NewRecorder()
		server.ServeHTTP(bad, httptest.NewRequest(http.MethodPost, "/api/analyze", strings.NewReader("{")))
		if bad.Code != http.StatusBadRequest {
			t.Fatalf("bad JSON = %d", bad.Code)
		}
		missing := httptest.NewRecorder()
		server.ServeHTTP(missing, httptest.NewRequest(http.MethodPost, "/api/analyze", strings.NewReader(`{"fen":"  "}`)))
		if missing.Code != http.StatusBadRequest || !strings.Contains(missing.Body.String(), "fen is required") {
			t.Fatalf("missing fen = %d %s", missing.Code, missing.Body.String())
		}
	})

	t.Run("no configured engine returns 503", func(t *testing.T) {
		server := serverWithEngines(engine.NewRegistry(&testEngine{source: engine.SourcePikafish, available: false}))
		rec := httptest.NewRecorder()
		server.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/analyze", strings.NewReader(`{"fen":"`+fen+`"}`)))
		if rec.Code != http.StatusServiceUnavailable {
			t.Fatalf("no engine = %d %s", rec.Code, rec.Body.String())
		}
	})

	t.Run("unknown requested engines filtered out", func(t *testing.T) {
		server := serverWithEngines(engine.NewRegistry(&testEngine{source: engine.SourcePikafish, available: true}))
		rec := httptest.NewRecorder()
		server.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/analyze", strings.NewReader(`{"fen":"`+fen+`","engines":["nope"]}`)))
		if rec.Code != http.StatusServiceUnavailable {
			t.Fatalf("unknown engines = %d %s", rec.Code, rec.Body.String())
		}
	})

	t.Run("single engine error maps to 502", func(t *testing.T) {
		server := serverWithEngines(engine.NewRegistry(&testEngine{
			source:    engine.SourcePikafish,
			available: true,
			analyze: func(context.Context, engine.Request) (engine.Response, error) {
				return engine.Response{}, errors.New("boom")
			},
		}))
		rec := httptest.NewRecorder()
		server.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/analyze", strings.NewReader(`{"fen":"`+fen+`"}`)))
		if rec.Code != http.StatusBadGateway || !strings.Contains(rec.Body.String(), "Engine không thể phân tích") {
			t.Fatalf("engine error = %d %s", rec.Code, rec.Body.String())
		}
	})

	t.Run("multi engine agreement same, different and indeterminate", func(t *testing.T) {
		makeServer := func(primaryMove, secondaryMove string, primaryErr, secondaryErr error) *Server {
			return serverWithEngines(engine.NewRegistry(
				&testEngine{source: engine.SourcePikafish, available: true, analyze: func(_ context.Context, r engine.Request) (engine.Response, error) {
					if primaryErr != nil {
						return engine.Response{}, primaryErr
					}
					response := engine.Response{FEN: r.FEN, SideToMove: r.SideToMove, Source: engine.SourcePikafish, Score: engine.Score{CP: 10, Perspective: "red"}}
					if primaryMove != "" {
						move := &engine.Move{From: engine.Coordinate{File: 1, Rank: 2}, To: engine.Coordinate{File: 4, Rank: 2}, Notation: primaryMove}
						response.BestMove = move
						response.PrincipalVariation = []engine.Move{*move}
					}
					return response, nil
				}},
				&testEngine{source: engine.SourceFairyStockfish, available: true, analyze: func(_ context.Context, r engine.Request) (engine.Response, error) {
					if secondaryErr != nil {
						return engine.Response{}, secondaryErr
					}
					response := engine.Response{FEN: r.FEN, SideToMove: r.SideToMove, Source: engine.SourceFairyStockfish, Score: engine.Score{CP: 5, Perspective: "red"}}
					if secondaryMove != "" {
						move := &engine.Move{From: engine.Coordinate{File: 7, Rank: 2}, To: engine.Coordinate{File: 4, Rank: 2}, Notation: secondaryMove}
						response.BestMove = move
						response.PrincipalVariation = []engine.Move{*move}
					}
					return response, nil
				}},
			))
		}
		for _, tc := range []struct {
			name      string
			primary   string
			secondary string
			agreement string
			move      string
		}{
			{"same", "h2e2", "h2e2", "same", "h2e2"},
			{"different", "h2e2", "b2e2", "different", ""},
			{"indeterminate", "", "b2e2", "indeterminate", ""},
		} {
			t.Run(tc.name, func(t *testing.T) {
				server := makeServer(tc.primary, tc.secondary, nil, nil)
				rec := httptest.NewRecorder()
				server.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/analyze", strings.NewReader(`{"fen":"`+fen+`","sideToMove":"red","engines":["pikafish","fairy-stockfish"]}`)))
				if rec.Code != http.StatusOK {
					t.Fatalf("status = %d %s", rec.Code, rec.Body.String())
				}
				var payload analyzeAPIResponse
				if err := json.Unmarshal(rec.Body.Bytes(), &payload); err != nil {
					t.Fatal(err)
				}
				if payload.Agreement != tc.agreement || payload.AgreementMove != tc.move || payload.Primary == nil || payload.Secondary == nil {
					t.Fatalf("payload = %+v", payload)
				}
			})
		}

		t.Run("primary failure with healthy secondary still returns 200", func(t *testing.T) {
			server := makeServer("", "b2e2", errors.New("primary down"), nil)
			rec := httptest.NewRecorder()
			server.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/analyze", strings.NewReader(`{"fen":"`+fen+`","engines":["pikafish","fairy-stockfish"]}`)))
			if rec.Code != http.StatusOK {
				t.Fatalf("status = %d %s", rec.Code, rec.Body.String())
			}
			var payload analyzeAPIResponse
			if err := json.Unmarshal(rec.Body.Bytes(), &payload); err != nil {
				t.Fatal(err)
			}
			if payload.Primary == nil || payload.Primary.Error == "" || payload.Secondary == nil || payload.Secondary.Error != "" {
				t.Fatalf("payload = %+v", payload)
			}
			if payload.Agreement != "indeterminate" {
				t.Fatalf("agreement = %q", payload.Agreement)
			}
			if rec.Header().Get("X-Cache") != "miss" {
				t.Fatalf("X-Cache = %q", rec.Header().Get("X-Cache"))
			}
		})

		t.Run("only fairy requested becomes primary", func(t *testing.T) {
			server := makeServer("h2e2", "h2e2", nil, nil)
			rec := httptest.NewRecorder()
			server.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/analyze", strings.NewReader(`{"fen":"`+fen+`","engines":[" FAIRY-STOCKFISH "]}`)))
			if rec.Code != http.StatusOK {
				t.Fatalf("status = %d %s", rec.Code, rec.Body.String())
			}
			var payload analyzeAPIResponse
			if err := json.Unmarshal(rec.Body.Bytes(), &payload); err != nil {
				t.Fatal(err)
			}
			if payload.Primary == nil || payload.Primary.Source != engine.SourceFairyStockfish || payload.Secondary != nil || payload.Agreement != "" {
				t.Fatalf("payload = %+v", payload)
			}
		})
	})
}

func TestLineEvaluationHandlerBranchesWithStubEngine(t *testing.T) {
	fen1 := "stub-fen-1 w - - 0 1"
	fen2 := "stub-fen-2 b - - 0 1"
	fen3 := "stub-fen-3 w - - 0 1"
	bestScore := 80
	stub := &testEngine{
		source:    engine.SourcePikafish,
		available: true,
		analyze: func(_ context.Context, request engine.Request) (engine.Response, error) {
			if request.FEN == fen3 {
				return engine.Response{}, errors.New("engine failed this ply")
			}
			cp := 20
			if request.FEN == fen1 {
				cp = 10
			}
			move := &engine.Move{From: engine.Coordinate{File: 7, Rank: 7}, To: engine.Coordinate{File: 4, Rank: 7}, Notation: "h2e2", Score: &bestScore}
			return engine.Response{
				FEN:                request.FEN,
				SideToMove:         request.SideToMove,
				Score:              engine.Score{CP: cp, Perspective: "red"},
				BestMove:           move,
				PrincipalVariation: []engine.Move{*move},
				Depth:              6,
				Source:             engine.SourcePikafish,
			}, nil
		},
	}
	server := serverWithEngines(engine.NewRegistry(stub))

	t.Run("method and validation errors", func(t *testing.T) {
		direct := httptest.NewRecorder()
		(&Server{}).handleLineEvaluation(direct, httptest.NewRequest(http.MethodGet, "/api/line-evaluation", nil))
		if direct.Code != http.StatusMethodNotAllowed {
			t.Fatalf("direct GET = %d", direct.Code)
		}
		for name, body := range map[string]string{
			"bad-json":    "{",
			"no-plies":    `{"plies":[]}`,
			"missing":     `{}`,
		} {
			rec := httptest.NewRecorder()
			server.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/line-evaluation", strings.NewReader(body)))
			if rec.Code != http.StatusBadRequest {
				t.Fatalf("%s = %d %s", name, rec.Code, rec.Body.String())
			}
		}
		tooMany := make([]map[string]any, 65)
		for index := range tooMany {
			tooMany[index] = map[string]any{"ply": index, "fen": fen1, "sideToMove": "red"}
		}
		payload, _ := json.Marshal(map[string]any{"plies": tooMany})
		rec := httptest.NewRecorder()
		server.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/line-evaluation", bytes.NewReader(payload)))
		if rec.Code != http.StatusBadRequest {
			t.Fatalf("too many = %d", rec.Code)
		}
	})

	t.Run("unavailable adapter returns 503", func(t *testing.T) {
		rec := httptest.NewRecorder()
		body := `{"engine":"fairy-stockfish","plies":[{"ply":0,"fen":"` + fen1 + `","sideToMove":"red"}]}`
		server.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/line-evaluation", strings.NewReader(body)))
		if rec.Code != http.StatusServiceUnavailable {
			t.Fatalf("unavailable = %d %s", rec.Code, rec.Body.String())
		}
	})

	t.Run("classification, error ply, nextMove and cache key", func(t *testing.T) {
		body := `{
			"engine": "pikafish",
			"openingFen": "opening",
			"plies": [
				{"ply": 0, "fen": "` + fen1 + `", "sideToMove": "red"},
				{"ply": 1, "fen": "` + fen2 + `", "sideToMove": "black", "nextMove": {"side": "black", "from": {"file": 1, "rank": 0}, "to": {"file": 2, "rank": 2}}},
				{"ply": 2, "fen": "` + fen3 + `", "sideToMove": "red"},
				{"ply": 3, "fen": "` + fen1 + `x", "sideToMove": "black"}
			]
		}`
		rec := httptest.NewRecorder()
		server.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/line-evaluation", strings.NewReader(body)))
		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d %s", rec.Code, rec.Body.String())
		}
		var payload lineEvaluationResponse
		if err := json.Unmarshal(rec.Body.Bytes(), &payload); err != nil {
			t.Fatal(err)
		}
		if len(payload.Plies) != 4 || payload.Engine != engine.SourcePikafish || payload.Plies[0].Status != "ok" {
			t.Fatalf("payload = %+v", payload)
		}
		if payload.Plies[0].BestMove != "h2e2" || payload.Plies[0].BestScore == nil || *payload.Plies[0].BestScore != 80 || payload.Plies[0].Depth != 6 {
			t.Fatalf("ply0 = %+v", payload.Plies[0])
		}
		if payload.Plies[1].CpLoss == nil || *payload.Plies[1].CpLoss != 60 || payload.Plies[1].Classification != string(classificationGood) {
			t.Fatalf("ply1 = %+v", payload.Plies[1])
		}
		if payload.Plies[2].Status != "error" || payload.Plies[2].Error == "" || payload.Plies[2].Classification != "" {
			t.Fatalf("ply2 = %+v", payload.Plies[2])
		}
		if payload.Plies[3].Status != "ok" || payload.Plies[3].Classification != "" {
			t.Fatalf("ply3 = %+v", payload.Plies[3])
		}
	})

	t.Run("missing best score yields unknown classification", func(t *testing.T) {
		noBest := &testEngine{
			source:    engine.SourcePikafish,
			available: true,
			analyze: func(_ context.Context, request engine.Request) (engine.Response, error) {
				return engine.Response{FEN: request.FEN, SideToMove: request.SideToMove, Score: engine.Score{CP: 30}, Source: engine.SourcePikafish}, nil
			},
		}
		server := serverWithEngines(engine.NewRegistry(noBest))
		body := `{"plies":[
			{"ply":0,"fen":"no-best-1 w","sideToMove":"red"},
			{"ply":1,"fen":"no-best-2 b","sideToMove":"black"}
		]}`
		rec := httptest.NewRecorder()
		server.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/line-evaluation", strings.NewReader(body)))
		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d %s", rec.Code, rec.Body.String())
		}
		var payload lineEvaluationResponse
		if err := json.Unmarshal(rec.Body.Bytes(), &payload); err != nil {
			t.Fatal(err)
		}
		if payload.Plies[1].Classification != "unknown" || payload.Plies[1].Score != 30 || payload.Plies[1].Perspective != "" {
			t.Fatalf("payload = %+v", payload.Plies)
		}
	})

	t.Run("cache hit returns identical body", func(t *testing.T) {
		body := `{"plies":[{"ply":0,"fen":"cache-fen w","sideToMove":"red"}]}`
		first := httptest.NewRecorder()
		server.ServeHTTP(first, httptest.NewRequest(http.MethodPost, "/api/line-evaluation", strings.NewReader(body)))
		second := httptest.NewRecorder()
		server.ServeHTTP(second, httptest.NewRequest(http.MethodPost, "/api/line-evaluation", strings.NewReader(body)))
		if first.Header().Get("X-Cache") != "miss" || second.Header().Get("X-Cache") != "hit" || first.Body.String() != second.Body.String() {
			t.Fatalf("cache: %q %q bodies equal=%v", first.Header().Get("X-Cache"), second.Header().Get("X-Cache"), first.Body.String() == second.Body.String())
		}
	})
}

func TestOpeningHandlerUnitBranches(t *testing.T) {
	direct := httptest.NewRecorder()
	(&Server{}).handleOpeningLookup(direct, httptest.NewRequest(http.MethodPost, "/api/opening?fen=x", nil))
	if direct.Code != http.StatusMethodNotAllowed {
		t.Fatalf("direct POST opening = %d", direct.Code)
	}
	server := newFixtureServer(t)

	t.Run("bad missing artifact returns 503", func(t *testing.T) {
		resetOpeningBookForTest()
		t.Cleanup(resetOpeningBookForTest)
		t.Setenv("OPENING_BOOK_FILE", filepath.Join(t.TempDir(), "missing.json"))
		rec := httptest.NewRecorder()
		server.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/opening?fen=anything", nil))
		if rec.Code != http.StatusServiceUnavailable {
			t.Fatalf("missing book = %d %s", rec.Code, rec.Body.String())
		}
	})

	t.Run("invalid artifact returns 503", func(t *testing.T) {
		resetOpeningBookForTest()
		t.Cleanup(resetOpeningBookForTest)
		path := filepath.Join(t.TempDir(), "open-book-bad.json")
		if err := os.WriteFile(path, []byte("{"), 0o644); err != nil {
			t.Fatal(err)
		}
		t.Setenv("OPENING_BOOK_FILE", path)
		rec := httptest.NewRecorder()
		server.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/opening?fen=anything", nil))
		if rec.Code != http.StatusServiceUnavailable {
			t.Fatalf("invalid book = %d %s", rec.Code, rec.Body.String())
		}
	})

	t.Run("lookup with wildcard and list etag", func(t *testing.T) {
		resetOpeningBookForTest()
		t.Cleanup(resetOpeningBookForTest)
		t.Setenv("OPENING_BOOK_FILE", writeOpeningBookFixture(t))
		fen := "rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C5C1/9/RNBAKABNR w - - 0 1"
		first := httptest.NewRecorder()
		server.ServeHTTP(first, httptest.NewRequest(http.MethodGet, "/api/opening?fen="+urlEncode(fen), nil))
		if first.Code != http.StatusOK || first.Header().Get("X-Cache") != "hit" {
			t.Fatalf("first = %d %v", first.Code, first.Header())
		}
		etag := first.Header().Get("ETag")
		for _, headerValue := range []string{etag, `"old", ` + etag} {
			req := httptest.NewRequest(http.MethodGet, "/api/opening?fen="+urlEncode(fen), nil)
			req.Header.Set("If-None-Match", headerValue)
			rec := httptest.NewRecorder()
			server.ServeHTTP(rec, req)
			if rec.Code != http.StatusNotModified || rec.Header().Get("ETag") != etag {
				t.Fatalf("If-None-Match %q => %d %q", headerValue, rec.Code, rec.Header().Get("ETag"))
			}
		}
		unknown := httptest.NewRecorder()
		server.ServeHTTP(unknown, httptest.NewRequest(http.MethodGet, "/api/opening?fen=unknown", nil))
		if unknown.Code != http.StatusOK || !strings.Contains(unknown.Body.String(), `"available":true`) {
			t.Fatalf("unknown = %d %s", unknown.Code, unknown.Body.String())
		}
	})
}

func resetOpeningBookForTest() {
	openingBookOnce = sync.Once{}
	openingBookValue = nil
	openingBookErr = nil
	openingBookLoaded = time.Time{}
}
