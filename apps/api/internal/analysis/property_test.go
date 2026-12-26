package analysis

import (
	"fmt"
	"math/rand"
	"strings"
	"testing"
	"time"
)

func TestMateScoreExhaustive(t *testing.T) {
	for mateIn := -50; mateIn <= 50; mateIn++ {
		got := mateScore(mateIn)
		want := 30000 - mateIn
		if mateIn < 0 {
			want = -30000 - mateIn
		}
		if got != want {
			t.Fatalf("mateScore(%d) = %d, want %d", mateIn, got, want)
		}
	}
	if mateScore(1) != 29999 || mateScore(-1) != -29999 || mateScore(0) != 30000 {
		t.Fatalf("mateScore boundaries changed: %d %d %d", mateScore(1), mateScore(-1), mateScore(0))
	}
}

func TestNormalizeScoreForRed(t *testing.T) {
	for score := -500; score <= 500; score++ {
		if got := normalizeScoreForRed(score, "red"); got != score {
			t.Fatalf("normalizeScoreForRed(%d, red) = %d", score, got)
		}
		if got := normalizeScoreForRed(score, "black"); got != -score {
			t.Fatalf("normalizeScoreForRed(%d, black) = %d", score, got)
		}
		if got := normalizeScoreForRed(score, ""); got != score {
			t.Fatalf("normalizeScoreForRed(%d, empty) = %d", score, got)
		}
	}
}

func TestClampPositiveExhaustive(t *testing.T) {
	for value := -20; value <= 200; value++ {
		for _, fallback := range []int{1, 8, 500} {
			for _, maxValue := range []int{1, 12, 100} {
				want := value
				if want <= 0 {
					want = fallback
				}
				if want > maxValue {
					want = maxValue
				}
				if got := clampPositive(value, fallback, maxValue); got != want {
					t.Fatalf("clampPositive(%d,%d,%d) = %d, want %d", value, fallback, maxValue, got, want)
				}
			}
		}
	}
}

func TestCoordinateFromEngineSquareExhaustive(t *testing.T) {
	files := "abcdefghi"
	for file := 0; file < 9; file++ {
		for rank := 0; rank < 10; rank++ {
			square := fmt.Sprintf("%c%d", files[file], rank)
			got, ok := coordinateFromEngineSquare(square)
			if !ok {
				t.Fatalf("coordinateFromEngineSquare(%q) rejected", square)
			}
			if got.File != file || got.Rank != 9-rank {
				t.Fatalf("coordinateFromEngineSquare(%q) = %+v", square, got)
			}
		}
	}
	for _, square := range []string{"", "a", "a10", "j0", "a ", " a0", "A0", "0a", "a:", "a-1"} {
		if got, ok := coordinateFromEngineSquare(square); ok {
			t.Fatalf("coordinateFromEngineSquare(%q) = %+v, want rejection", square, got)
		}
	}
}

func TestMoveFromNotationAndPVConversion(t *testing.T) {
	files := "abcdefghi"
	for fromFile := 0; fromFile < 9; fromFile++ {
		for toFile := 0; toFile < 9; toFile++ {
			notation := string(files[fromFile]) + "4" + string(files[toFile]) + "6"
			scored := moveFromNotation(notation, 42)
			if scored == nil || scored.Notation != notation || scored.Score == nil || *scored.Score != 42 {
				t.Fatalf("moveFromNotation(%q) = %+v", notation, scored)
			}
			plain := moveFromNotationWithoutScore(notation)
			if plain == nil || plain.Score != nil || plain.Notation != notation {
				t.Fatalf("moveFromNotationWithoutScore(%q) = %+v", notation, plain)
			}
		}
	}
	for _, notation := range []string{"", "a0", "a0a", "z0a1", "a0j1", "a0 ", "a10b2"} {
		if move := moveFromNotationWithoutScore(notation); move != nil {
			t.Fatalf("moveFromNotationWithoutScore(%q) = %+v, want nil", notation, move)
		}
	}

	request := Request{FEN: "fen", SideToMove: "black"}
	response, err := UCIAnalyzer{config: Config{DefaultDepth: 8, MaxDepth: 12}}.responseFromResult(request, uciSearchResult{
		Depth:    7,
		ScoreCP:  120,
		BestMove: "b2e2",
		PV:       []string{"b2e2", "h9g7", "bad", "a0a1"},
	})
	if err != nil {
		t.Fatalf("responseFromResult error: %v", err)
	}
	if response.Score.CP != -120 || response.BestMove == nil || response.BestMove.Notation != "b2e2" {
		t.Fatalf("unexpected response: %+v", response)
	}
	if len(response.PrincipalVariation) != 3 {
		t.Fatalf("pv = %+v, want 3 valid moves", response.PrincipalVariation)
	}
	if response.PrincipalVariation[1].Notation != "h9g7" || response.PrincipalVariation[2].Notation != "a0a1" {
		t.Fatalf("unexpected pv: %+v", response.PrincipalVariation)
	}
	fallback, err := UCIAnalyzer{config: Config{}}.responseFromResult(request, uciSearchResult{BestMove: "b2e2"})
	if err != nil || len(fallback.PrincipalVariation) != 1 || fallback.PrincipalVariation[0].Notation != "b2e2" {
		t.Fatalf("pv fallback = %+v, %v", fallback, err)
	}
	if _, err := (UCIAnalyzer{config: Config{}}).responseFromResult(request, uciSearchResult{BestMove: "bad"}); err == nil {
		t.Fatal("expected unsupported bestmove error")
	}
}

func TestSearchCommandClampsDepthAndTime(t *testing.T) {
	config := Config{DefaultDepth: 8, MaxDepth: 12, DefaultTimeMS: 500, MaxTimeMS: 10000}
	analyzer := UCIAnalyzer{config: config}
	for value := -5; value <= 30; value++ {
		if value > 0 {
			wantDepth := value
			if wantDepth > 12 {
				wantDepth = 12
			}
			if got := analyzer.searchCommand(Request{Depth: value}); got != fmt.Sprintf("go depth %d", wantDepth) {
				t.Fatalf("searchCommand(depth=%d) = %q", value, got)
			}
		} else if got := analyzer.searchCommand(Request{Depth: value}); got != "go movetime 500" {
			t.Fatalf("searchCommand(depth=%d) = %q, want movetime fallback", value, got)
		}
		wantTime := value
		if wantTime <= 0 {
			wantTime = 500
		}
		if wantTime > 10000 {
			wantTime = 10000
		}
		if got := analyzer.searchCommand(Request{TimeMS: value}); got != fmt.Sprintf("go movetime %d", wantTime) {
			t.Fatalf("searchCommand(time=%d) = %q", value, got)
		}
	}
	if got := analyzer.searchCommand(Request{TimeMS: 999999}); got != "go movetime 10000" {
		t.Fatalf("large time = %q", got)
	}
}

func TestRequestTimeoutClamps(t *testing.T) {
	config := Config{DefaultTimeMS: 500, MaxTimeMS: 10000, TimeoutSlack: 3 * time.Second}
	if got := requestTimeout(Request{}, config); got != 3*time.Second+500*time.Millisecond {
		t.Fatalf("default timeout = %s", got)
	}
	if got := requestTimeout(Request{TimeMS: 2000}, config); got != 5*time.Second {
		t.Fatalf("request timeout = %s", got)
	}
	if got := requestTimeout(Request{TimeMS: 999999}, config); got != 13*time.Second {
		t.Fatalf("max timeout = %s", got)
	}
}

func TestParseUCILineAgainstReference(t *testing.T) {
	rng := rand.New(rand.NewSource(7))
	for run := 0; run < 500; run++ {
		depth := rng.Intn(20)
		scoreType := "cp"
		if rng.Intn(2) == 0 {
			scoreType = "mate"
		}
		score := rng.Intn(201) - 100
		pvLen := rng.Intn(4)
		pv := make([]string, 0, pvLen)
		for i := 0; i < pvLen; i++ {
			pv = append(pv, fmt.Sprintf("a%d", i%10))
		}
		line := fmt.Sprintf("info depth %d score %s %d nodes 100 pv %s", depth, scoreType, score, strings.Join(pv, " "))
		result := uciSearchResult{}
		parseUCILine(&result, line)
		if result.Depth != depth {
			t.Fatalf("depth = %d, want %d for %q", result.Depth, depth, line)
		}
		wantScore := score
		if scoreType == "mate" {
			wantScore = mateScore(score)
		}
		if result.ScoreCP != wantScore {
			t.Fatalf("score = %d, want %d for %q", result.ScoreCP, wantScore, line)
		}
		if strings.Join(result.PV, ",") != strings.Join(pv, ",") {
			t.Fatalf("pv = %v, want %v", result.PV, pv)
		}
	}
	result := uciSearchResult{Depth: 3, ScoreCP: 9, PV: []string{"a0a1"}}
	parseUCILine(&result, "info depth nope score cp nope pv a0a2")
	if result.Depth != 3 || result.ScoreCP != 9 || len(result.PV) != 1 || result.PV[0] != "a0a2" {
		t.Fatalf("invalid numbers should be ignored: %+v", result)
	}
	parseUCILine(&result, "bestmove (none)")
	if result.BestMove != "" {
		t.Fatalf("(none) should not set bestmove: %q", result.BestMove)
	}
	parseUCILine(&result, "bestmove h2e2 ponder h0g2")
	if result.BestMove != "h2e2" {
		t.Fatalf("bestmove = %q", result.BestMove)
	}
	parseUCILine(&result, "")
	parseUCILine(&result, "info")
}

func TestAnalysisCacheKeyDistinguishesRequests(t *testing.T) {
	config := Config{Path: "/engine", DefaultTimeMS: 500, MaxTimeMS: 10000, DefaultDepth: 8, MaxDepth: 12}
	base := Request{FEN: "fen", SideToMove: "red", TimeMS: 100, Depth: 5}
	key := analysisCacheKey(config, base)
	if key != analysisCacheKey(config, base) {
		t.Fatal("cache key is not deterministic")
	}
	mutations := []func(*Config, *Request){
		func(c *Config, r *Request) { c.Path = "/other" },
		func(c *Config, r *Request) { c.DefaultTimeMS = 501 },
		func(c *Config, r *Request) { c.MaxTimeMS = 10001 },
		func(c *Config, r *Request) { c.DefaultDepth = 9 },
		func(c *Config, r *Request) { c.MaxDepth = 13 },
		func(c *Config, r *Request) { r.FEN = "other" },
		func(c *Config, r *Request) { r.SideToMove = "black" },
		func(c *Config, r *Request) { r.TimeMS = 101 },
		func(c *Config, r *Request) { r.Depth = 6 },
		func(c *Config, r *Request) { r.NextMove = &Move{From: Coordinate{File: 1, Rank: 2}, To: Coordinate{File: 3, Rank: 4}} },
	}
	seen := map[string]bool{key: true}
	for index, mutate := range mutations {
		nextConfig := config
		nextRequest := base
		mutate(&nextConfig, &nextRequest)
		nextKey := analysisCacheKey(nextConfig, nextRequest)
		if nextKey == key {
			t.Fatalf("mutation %d did not change the cache key", index)
		}
		if seen[nextKey] {
			t.Fatalf("mutation %d collided with an earlier key", index)
		}
		seen[nextKey] = true
	}
}

func TestAnalysisCacheRandomOpsAgainstReference(t *testing.T) {
	rng := rand.New(rand.NewSource(11))
	keys := []string{"a", "b", "c", "d"}
	type entry struct {
		value     Response
		expiresAt bool
	}
	for trial := 0; trial < 30; trial++ {
		maxEntries := 1 + rng.Intn(3)
		cache := newAnalysisCache(maxEntries)
		entries := map[string]entry{}
		var order []string
		for step := 0; step < 300; step++ {
			key := keys[rng.Intn(len(keys))]
			switch rng.Intn(4) {
			case 0, 1:
				response := Response{Depth: step, Message: key}
				cache.set(key, response)
				if _, exists := entries[key]; !exists {
					order = append(order, key)
				}
				entries[key] = entry{value: response, expiresAt: false}
				for len(order) > maxEntries {
					oldest := order[0]
					order = order[1:]
					delete(entries, oldest)
				}
			case 2:
				if rng.Intn(4) == 0 {
					if item, ok := entries[key]; ok {
						item.expiresAt = true
						entries[key] = item
						cache.entries[key] = analysisCacheEntry{response: item.value, expiresAt: time.Now().Add(-time.Second)}
					}
				}
				got, ok := cache.get(key)
				want, exists := entries[key]
				if ok != (exists && !want.expiresAt) {
					t.Fatalf("trial %d step %d get(%s) hit=%v want %v", trial, step, key, ok, exists && !want.expiresAt)
				}
				if ok && (got.Depth != want.value.Depth || got.Message != want.value.Message) {
					t.Fatalf("trial %d step %d get(%s) = %+v, want %+v", trial, step, key, got, want.value)
				}
				if exists && want.expiresAt {
					delete(entries, key)
					nextOrder := order[:0]
					for _, item := range order {
						if item != key {
							nextOrder = append(nextOrder, item)
						}
					}
					order = nextOrder
				}
			case 3:
				if rng.Intn(5) == 0 {
					cache.clear()
					entries = map[string]entry{}
					order = nil
				}
			}
			if len(cache.entries) != len(entries) || len(cache.order) != len(order) {
				t.Fatalf("trial %d step %d size cache=%d/%d ref=%d/%d", trial, step, len(cache.entries), len(cache.order), len(entries), len(order))
			}
			for index, item := range order {
				if cache.order[index] != item {
					t.Fatalf("trial %d step %d order = %v, want %v", trial, step, cache.order, order)
				}
			}
		}
	}
}
