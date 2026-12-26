package httpapi

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"co-tuong-wiki-api/internal/cacheutil"
	"co-tuong-wiki-api/internal/engine"
	"co-tuong-wiki-api/internal/lessons"
)

func TestCountFENPieces(t *testing.T) {
	cases := map[string]int{
		defaultXiangqiFEN:                                                 32,
		"":                                                                32,
		"   ":                                                             32,
		"9/9/9/9/9/9/9/9/9/9 w - - 0 1":                                   0,
		"4k4/9/9/9/9/9/9/9/9/4K4 w - - 0 1":                               2,
		"rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C5C1/9/RNBAKABNR b":    32,
		"ppppppppp/9/9/9/9/9/9/9/9/ppppppp":                               16,
	}
	for fen, want := range cases {
		if got := countFENPieces(fen); got != want {
			t.Fatalf("countFENPieces(%q) = %d, want %d", fen, got, want)
		}
	}
	for count := 0; count <= 32; count++ {
		fen := strings.Repeat("p", count) + "/9 w - - 0 1"
		if got := countFENPieces(fen); got != count {
			t.Fatalf("countFENPieces(%d pieces) = %d", count, got)
		}
	}
}

func TestEffectiveFENPrecedenceAndPhase(t *testing.T) {
	lesson := lessons.Lesson{InitialFEN: "  custom-lesson  "}
	if got := effectiveLessonInitialFEN(lesson); got != "custom-lesson" {
		t.Fatalf("lesson FEN = %q", got)
	}
	line := lessons.Line{InitialFEN: "  line-fen  "}
	if got := effectiveLineInitialFEN(lesson, line); got != "line-fen" {
		t.Fatalf("line FEN should win: %q", got)
	}
	line.InitialFEN = "   "
	if got := effectiveLineInitialFEN(lesson, line); got != "custom-lesson" {
		t.Fatalf("empty line FEN should fall back to lesson: %q", got)
	}
	empty := lessons.Lesson{}
	if got := effectiveLessonInitialFEN(empty); got != defaultXiangqiFEN {
		t.Fatalf("default FEN = %q", got)
	}
	if got := effectiveLinePieceCount(empty, lessons.Line{}); got != 32 {
		t.Fatalf("default piece count = %d", got)
	}
	if got := effectiveLinePieceCount(lessons.Lesson{}, lessons.Line{InitialFEN: "4k4/9/9/9/2p6/9/9/9/9/4K4"}); got != 3 {
		t.Fatalf("custom piece count = %d", got)
	}

	for pieces, want := range map[int]string{32: "opening", 28: "opening", 27: "middlegame", 14: "middlegame", 13: "endgame", 2: "endgame", 0: "endgame"} {
		placement := strings.Repeat("p", pieces)
		if pieces == 0 {
			placement = "9"
		}
		line := lessons.Line{InitialFEN: placement}
		if got := combinedLinePhase(empty, line); got != want {
			t.Fatalf("phase for %d pieces = %q, want %q", pieces, got, want)
		}
	}
}

func TestQueryInt(t *testing.T) {
	cases := []struct {
		query    string
		fallback int
		min      int
		max      int
		want     int
	}{
		{"", 4, 0, 10, 4},
		{"7", 4, 0, 10, 7},
		{" 7 ", 4, 0, 10, 7},
		{"-3", 4, 0, 10, 0},
		{"99", 4, 0, 10, 10},
		{"abc", 4, 0, 10, 4},
		{"1.5", 4, 0, 10, 4},
	}
	for _, tc := range cases {
		request := httptest.NewRequest(http.MethodGet, "/x", nil)
		request.URL.RawQuery = "n=" + url.QueryEscape(tc.query)
		if got := queryInt(request, "n", tc.fallback, tc.min, tc.max); got != tc.want {
			t.Fatalf("queryInt(%q, %d, %d, %d) = %d, want %d", tc.query, tc.fallback, tc.min, tc.max, got, tc.want)
		}
	}
}

func TestMatchesETag(t *testing.T) {
	cases := []struct {
		header string
		etag   string
		want   bool
	}{
		{"", `"a"`, false},
		{`"a"`, `"a"`, true},
		{`"b", "a"`, `"a"`, true},
		{` "a" , "b" `, `"a"`, true},
		{"*", `"a"`, true},
		{`"b"`, `"a"`, false},
		{`"a"`, `"a-1"`, false},
		{`W/"a"`, `"a"`, false},
	}
	for _, tc := range cases {
		if got := matchesETag(tc.header, tc.etag); got != tc.want {
			t.Fatalf("matchesETag(%q, %q) = %v, want %v", tc.header, tc.etag, got, tc.want)
		}
	}
}

func TestCompareAgreements(t *testing.T) {
	if agreement, move := compareAgreements(nil, &engine.Move{Notation: "a"}); agreement != "indeterminate" || move != "" {
		t.Fatalf("nil primary = %q %q", agreement, move)
	}
	if agreement, move := compareAgreements(&engine.Move{Notation: "a"}, nil); agreement != "indeterminate" || move != "" {
		t.Fatalf("nil secondary = %q %q", agreement, move)
	}
	if agreement, move := compareAgreements(&engine.Move{Notation: "a"}, &engine.Move{Notation: "a"}); agreement != "same" || move != "a" {
		t.Fatalf("same = %q %q", agreement, move)
	}
	if agreement, move := compareAgreements(&engine.Move{Notation: "a"}, &engine.Move{Notation: "b"}); agreement != "different" || move != "" {
		t.Fatalf("different = %q %q", agreement, move)
	}
}

func TestResolveEngineSourcesAndSecondary(t *testing.T) {
	primary := &testEngine{source: engine.SourcePikafish, available: true}
	fairy := &testEngine{source: engine.SourceFairyStockfish, available: true}
	unavailable := &testEngine{source: engine.Source("other"), available: false}
	registry := engine.NewRegistry(primary, fairy, unavailable)

	if got := resolveEngineSources(registry, nil); len(got) != 1 || got[0] != engine.SourcePikafish {
		t.Fatalf("default sources = %v", got)
	}
	if got := resolveEngineSources(registry, []string{" FAIRY-STOCKFISH ", "unknown", "pikafish", "fairy-stockfish"}); len(got) != 3 || got[0] != engine.SourceFairyStockfish || got[1] != engine.SourcePikafish || got[2] != engine.SourceFairyStockfish {
		t.Fatalf("requested sources = %v", got)
	}
	if got := resolveEngineSources(engine.NewRegistry(&testEngine{source: engine.SourcePikafish, available: false}), nil); got != nil {
		t.Fatalf("no available primary = %v", got)
	}
	if got := sourcesToNames([]engine.Source{engine.SourcePikafish, engine.SourceFairyStockfish}); strings.Join(got, ",") != "pikafish,fairy-stockfish" {
		t.Fatalf("names = %v", got)
	}

	secondaryCases := []struct {
		sources []engine.Source
		primary engine.Source
		want    engine.Source
		ok      bool
	}{
		{[]engine.Source{engine.SourcePikafish, engine.SourceFairyStockfish}, engine.SourcePikafish, engine.SourceFairyStockfish, true},
		{[]engine.Source{engine.SourceFairyStockfish, engine.SourcePikafish}, engine.SourcePikafish, engine.SourceFairyStockfish, true},
		{[]engine.Source{engine.SourcePikafish, engine.Source("custom")}, engine.SourcePikafish, engine.Source("custom"), true},
		{[]engine.Source{engine.Source("custom"), engine.SourceFairyStockfish}, engine.Source("custom"), engine.SourceFairyStockfish, true},
		{[]engine.Source{engine.SourceFairyStockfish}, engine.SourceFairyStockfish, "", false},
		{[]engine.Source{engine.Source("custom")}, engine.Source("custom"), "", false},
		{nil, engine.SourcePikafish, "", false},
	}
	for _, tc := range secondaryCases {
		got, ok := findSecondary(tc.sources, tc.primary)
		if got != tc.want || ok != tc.ok {
			t.Fatalf("findSecondary(%v, %q) = %q %v, want %q %v", tc.sources, tc.primary, got, ok, tc.want, tc.ok)
		}
	}
}

func TestOpeningETagSignatureAndItoa(t *testing.T) {
	entry := openingBookEntry{
		Moves: []openingBookMove{
			{Move: "1,7->4,7", Notation: "Pháo 2 bình 5", Name: "Pháo đầu", Frequency: 10, Popularity: 0.5},
			{Move: "7,7->6,7", Notation: "Xe 2 bình 3", Name: "", Frequency: 5, Popularity: 0.25},
		},
		Visits: 20,
	}
	if openingMovesSignature(entry) != "1,7->4,7:Pháo 2 bình 5:10|7,7->6,7:Xe 2 bình 3:5" {
		t.Fatalf("signature = %q", openingMovesSignature(entry))
	}
	changed := entry
	changed.Moves = append([]openingBookMove(nil), entry.Moves...)
	changed.Moves[0].Frequency = 11
	if openingMovesSignature(changed) == openingMovesSignature(entry) {
		t.Fatal("frequency change must change signature")
	}
	if openingETag("fen", changed) == openingETag("fen", entry) {
		t.Fatal("move change must change ETag")
	}
	if openingETag("fen", entry) == openingETag("other", entry) {
		t.Fatal("fen change must change ETag")
	}
	etag := openingETag("fen", entry)
	if !strings.HasPrefix(etag, `"`) || !strings.HasSuffix(etag, `"`) || etag != openingETag("fen", entry) {
		t.Fatalf("etag = %q", etag)
	}
	for value, want := range map[int]string{0: "0", 1: "1", 9: "9", 10: "10", 12345: "12345", -1: "-1", -250: "-250"} {
		if got := itoa(value); got != want {
			t.Fatalf("itoa(%d) = %q, want %q", value, got, want)
		}
	}
}

func TestCombinedWindowHelpers(t *testing.T) {
	lesson := lessons.Lesson{
		ID: "l", Title: "T", Category: "C", Difficulty: "D",
		Lines: []lessons.Line{
			{ID: "a", Title: "A", Moves: []lessons.Move{
				{ID: "a1", Side: "red", From: lessons.Coordinate{File: 1, Rank: 2}, To: lessons.Coordinate{File: 1, Rank: 3}},
				{ID: "a2", Side: "black", From: lessons.Coordinate{File: 2, Rank: 2}, To: lessons.Coordinate{File: 2, Rank: 3}},
				{ID: "a3", Side: "red", From: lessons.Coordinate{File: 3, Rank: 2}, To: lessons.Coordinate{File: 3, Rank: 3}},
			}},
			{ID: "b", Title: "B", Moves: []lessons.Move{
				{ID: "b1", Side: "red", From: lessons.Coordinate{File: 1, Rank: 2}, To: lessons.Coordinate{File: 1, Rank: 3}},
			}},
			{ID: "c", Title: "C", InitialFEN: "4k4/9/9/9/9/9/9/9/9/4K4 w - - 0 1", Moves: nil},
		},
	}
	if got := maxCombinedMoveCount(lesson); got != 3 {
		t.Fatalf("maxMoves = %d", got)
	}
	overview := combinedOverview(lesson)
	if overview.ID != "l" || len(overview.Lines) != 3 || overview.Lines[0].Phase != "opening" || overview.Lines[2].Phase != "endgame" || overview.Lines[2].PieceCount != 2 {
		t.Fatalf("overview = %+v", overview)
	}
	window := combinedMoveWindow(lesson, 1, 2, "opening")
	if len(window.Lines) != 2 || len(window.Lines[0].Moves) != 2 || window.Lines[0].Moves[0].ID != "a2" || len(window.Lines[1].Moves) != 0 {
		t.Fatalf("window = %+v", window)
	}
	if window.Lines[1].TotalMoves != 1 || window.Lines[1].From != 1 {
		t.Fatalf("short line window = %+v", window.Lines[1])
	}
	noPhase := combinedMoveWindow(lesson, 0, 1, "")
	if len(noPhase.Lines) != 3 || noPhase.Lines[2].Moves == nil || len(noPhase.Lines[2].Moves) != 0 {
		t.Fatalf("empty phase window = %+v", noPhase)
	}
	past := combinedMoveWindow(lesson, 99, 2, "")
	if len(past.Lines[0].Moves) != 0 {
		t.Fatalf("past end = %+v", past.Lines[0])
	}

	if got := movePrefixSignature(nil); got != "" {
		t.Fatalf("empty prefix signature = %q", got)
	}
	prefix := []lessons.Move{lesson.Lines[0].Moves[0]}
	if sig := movePrefixSignature(prefix); sig != "red:1,2>1,3;" {
		t.Fatalf("prefix signature = %q", sig)
	}
	if !sameMoveStep(prefix[0], lessons.Move{Side: "red", From: prefix[0].From, To: prefix[0].To, ID: "ignored", Comment: "x"}) {
		t.Fatal("sameMoveStep should ignore id/comment")
	}
	if sameMoveStep(prefix[0], lessons.Move{Side: "black", From: prefix[0].From, To: prefix[0].To}) {
		t.Fatal("sameMoveStep must compare side")
	}
	if !lineHasMovePrefix(lesson.Lines[0], nil) || !lineHasMovePrefix(lesson.Lines[0], prefix) {
		t.Fatal("valid prefix not matched")
	}
	if lineHasMovePrefix(lesson.Lines[0], []lessons.Move{lesson.Lines[0].Moves[1]}) {
		t.Fatal("mismatched prefix matched")
	}
	if lineHasMovePrefix(lesson.Lines[1], []lessons.Move{lesson.Lines[0].Moves[0], lesson.Lines[0].Moves[1]}) {
		t.Fatal("oversized prefix matched")
	}

	steps := combinedNextStepWindow(lesson, "", "", nil, 0, 2)
	if len(steps.Lines) != 3 || steps.Lines[0].LineID != "a" || len(steps.Lines[0].Moves) != 2 || len(steps.Lines[1].Moves) != 1 || len(steps.Lines[2].Moves) != 0 {
		// Empty prefix matches every line, including the empty line c (no moves in the window).
		t.Fatalf("next steps with empty prefix = %+v", steps)
	}
	filtered := combinedNextStepWindow(lesson, "endgame", "", nil, 0, 2)
	if len(filtered.Lines) != 1 || filtered.Lines[0].LineID != "c" {
		t.Fatalf("endgame phase filter = %+v", filtered)
	}
	byFen := combinedNextStepWindow(lesson, "", " standard ", nil, 0, 2)
	if len(byFen.Lines) != 0 {
		t.Fatalf("unmatched initialFen filter = %+v", byFen)
	}
	byPrefix := combinedNextStepWindow(lesson, "opening", "", prefix, 1, 1)
	if len(byPrefix.Lines) != 2 || len(byPrefix.Lines[0].Moves) != 1 || byPrefix.Lines[0].Moves[0].ID != "a2" || len(byPrefix.Lines[1].Moves) != 0 {
		t.Fatalf("prefix window = %+v", byPrefix)
	}
}

func TestWriteJSONHelpersAndZeroVersion(t *testing.T) {
	rec := httptest.NewRecorder()
	writeJSON(rec, http.StatusTeapot, map[string]string{"a": "b"})
	if rec.Code != http.StatusTeapot || !strings.Contains(rec.Body.String(), `"a":"b"`) {
		t.Fatalf("writeJSON = %d %s", rec.Code, rec.Body.String())
	}
	zero := cacheutil.DataVersion{}
	rec = httptest.NewRecorder()
	request := httptest.NewRequest(http.MethodGet, "/x", nil)
	request.Header.Set("If-None-Match", "*")
	writeCacheableJSONBytes(rec, request, []byte(`[]`), zero, "scope", "hit")
	if rec.Code != http.StatusOK || rec.Header().Get("ETag") != "" || rec.Header().Get("X-Data-Version") != "" || rec.Header().Get("Last-Modified") != "" || rec.Header().Get("X-Cache") != "hit" {
		t.Fatalf("zero version headers = %d %v", rec.Code, rec.Header())
	}
	version := cacheutil.VersionFromBytes([]byte("x"), time.Now())
	rec = httptest.NewRecorder()
	writeVersionedJSONBytes(rec, http.StatusCreated, []byte(`{"ok":true}`), version, "coalesced")
	if rec.Code != http.StatusCreated || rec.Header().Get("X-Cache") != "coalesced" || rec.Header().Get("X-Data-Version") != version.Value || rec.Header().Get("Last-Modified") == "" || rec.Header().Get("ETag") != "" {
		t.Fatalf("writeVersionedJSONBytes = %d %v", rec.Code, rec.Header())
	}
	rec = httptest.NewRecorder()
	writeVersionedJSONBytes(rec, http.StatusOK, []byte(`{}`), zero, "")
	if rec.Header().Get("X-Cache") != "" || rec.Header().Get("X-Data-Version") != "" {
		t.Fatalf("zero version versioned = %v", rec.Header())
	}
}

func TestCheckServerHelpers(t *testing.T) {
	t.Setenv("HELPER_KEY", "  value  ")
	if got := envValue("HELPER_KEY"); got != "  value  " {
		t.Fatalf("envValue = %q", got)
	}
	if got := getenvDefault("HELPER_KEY", "fallback"); got != "value" {
		t.Fatalf("getenvDefault trimmed = %q", got)
	}
	t.Setenv("HELPER_KEY", "   ")
	if got := getenvDefault("HELPER_KEY", "fallback"); got != "fallback" {
		t.Fatalf("getenvDefault blank = %q", got)
	}
	t.Setenv("HELPER_KEY", "")
	if got := getenvDefault("HELPER_KEY", "fallback"); got != "fallback" {
		t.Fatalf("getenvDefault empty = %q", got)
	}
	if got := isAllowedDevOrigin("http://localhost:5173"); !got {
		t.Fatal("localhost origin should be allowed")
	}
	if got := isAllowedDevOrigin("https://example.com"); got {
		t.Fatal("https origin should not be allowed")
	}
}

func TestOpeningBookLoadAndTTLReload(t *testing.T) {
	resetOpeningBookForTest()
	t.Cleanup(resetOpeningBookForTest)

	dir := t.TempDir()
	path := filepath.Join(dir, "book.json")
	writeBook := func(notation string) {
		body := map[string]any{
			"version": 1,
			"depth":   8,
			"source":  "test",
			"stats":   map[string]any{"positions": 1},
			"positions": map[string]any{
				"fen-x": map[string]any{
					"moves": []map[string]any{{
						"move": "1,7->4,7", "notation": notation, "name": "", "frequency": 1, "popularity": 1.0,
					}},
					"visits": 1,
				},
			},
		}
		data, err := json.Marshal(body)
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, data, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	t.Setenv("OPENING_BOOK_FILE", path)
	writeBook("first")
	book, err := loadOpeningBook()
	if err != nil || book.Positions["fen-x"].Moves[0].Notation != "first" {
		t.Fatalf("first load = %+v %v", book, err)
	}
	// Within TTL the in-memory book is reused even if the file changes.
	writeBook("second")
	again, err := loadOpeningBook()
	if err != nil || again.Positions["fen-x"].Moves[0].Notation != "first" {
		t.Fatalf("cached load changed early: %+v %v", again, err)
	}
	// After TTL the file is re-read.
	openingBookLoaded = time.Now().Add(-2 * openingBookTTL)
	reloaded, err := loadOpeningBook()
	if err != nil || reloaded.Positions["fen-x"].Moves[0].Notation != "second" {
		t.Fatalf("reloaded = %+v %v", reloaded, err)
	}
	// If the file disappears or turns invalid, keep the last good copy.
	openingBookLoaded = time.Now().Add(-2 * openingBookTTL)
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	if kept, err := loadOpeningBook(); err != nil || kept.Positions["fen-x"].Moves[0].Notation != "second" {
		t.Fatalf("missing file should keep last book: %+v %v", kept, err)
	}
	openingBookLoaded = time.Now().Add(-2 * openingBookTTL)
	if err := os.WriteFile(path, []byte("{"), 0o644); err != nil {
		t.Fatal(err)
	}
	if kept, err := loadOpeningBook(); err != nil || kept.Positions["fen-x"].Moves[0].Notation != "second" {
		t.Fatalf("invalid file should keep last book: %+v %v", kept, err)
	}
}

func TestOpeningBookPathDefaultAndEnv(t *testing.T) {
	t.Setenv("OPENING_BOOK_FILE", "/tmp/custom-book.json")
	if got := openingBookPath(); got != "/tmp/custom-book.json" {
		t.Fatalf("openingBookPath env = %q", got)
	}
	t.Setenv("OPENING_BOOK_FILE", "   ")
	if got := openingBookPath(); !strings.HasSuffix(got, filepath.Join("data", "book", "opening-book.json")) {
		t.Fatalf("openingBookPath default = %q", got)
	}
}

func TestOpeningBookLoadInvalidAndEmptyPath(t *testing.T) {
	resetOpeningBookForTest()
	t.Cleanup(resetOpeningBookForTest)
	dir := t.TempDir()
	bad := filepath.Join(dir, "bad.json")
	if err := os.WriteFile(bad, []byte("not json"), 0o644); err != nil {
		t.Fatal(err)
	}
	t.Setenv("OPENING_BOOK_FILE", bad)
	if _, err := loadOpeningBook(); err == nil {
		t.Fatal("invalid book should fail")
	}
}

func TestAnalyzeHandlerRepositoryNilPaths(t *testing.T) {
	// Sanity check that the fixture server can also run a complete analyze request
	// through the real analysis package when a stub binary is configured.
	enginePath := writeStubUCIEngine(t, "pikafish")
	t.Setenv("ENGINE_KIND", "uci")
	t.Setenv("ENGINE_PATH", enginePath)
	t.Setenv("ENGINE_FAIRY_PATH", "")
	t.Setenv("ENGINE_DEFAULT_TIME_MS", "5000")
	t.Setenv("ENGINE_MAX_TIME_MS", "5000")
	server := newFixtureServer(t)
	rec := httptest.NewRecorder()
	request := httptest.NewRequest(http.MethodPost, "/api/analyze", strings.NewReader(`{"fen":"`+defaultXiangqiFEN+`","sideToMove":"red"}`))
	server.ServeHTTP(rec, request)
	if rec.Code != http.StatusOK {
		t.Fatalf("analyze = %d %s", rec.Code, rec.Body.String())
	}
	var payload analyzeAPIResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &payload); err != nil || payload.Primary == nil {
		t.Fatalf("payload = %+v err %v", payload, err)
	}
}

func TestRoundToInt(t *testing.T) {
	cases := map[float64]int{
		0: 0, 1.4: 1, 1.5: 2, 2.5: 3, -1.4: -1, -1.5: -2, -2.5: -3, 100.49: 100, 100.5: 101,
	}
	for input, want := range cases {
		if got := roundToInt(input); got != want {
			t.Fatalf("roundToInt(%v) = %d, want %d", input, got, want)
		}
	}
}

func TestDefaultOpeningBookPathFindsWorkspaceFile(t *testing.T) {
	dir := t.TempDir()
	bookDir := filepath.Join(dir, "data", "book")
	if err := os.MkdirAll(bookDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(bookDir, "opening-book.json"), []byte("{}"), 0o644); err != nil {
		t.Fatal(err)
	}
	previous, err := os.Getwd()
	if err != nil {
		t.Fatal(err)
	}
	if err := os.Chdir(dir); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chdir(previous) })
	if got := defaultOpeningBookPath(); got != filepath.Join("data", "book", "opening-book.json") {
		t.Fatalf("defaultOpeningBookPath = %q", got)
	}
}
