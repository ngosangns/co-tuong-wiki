package engine

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"co-tuong-wiki-api/internal/analysis"
)

func writeFakeEngineScript(t *testing.T, name, bestMove string, score int, depth int, pv string) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), name+".sh")
	script := `#!/bin/sh
while IFS= read -r line; do
  case "$line" in
    uci) echo "id name fake"; echo "uciok" ;;
    isready) echo "readyok" ;;
    go*) echo "info depth ` + itoaTest(depth) + ` score cp ` + itoaTest(score) + ` pv ` + pv + `"; echo "bestmove ` + bestMove + `" ;;
    quit) exit 0 ;;
  esac
done
`
	if err := os.WriteFile(path, []byte(script), 0o755); err != nil {
		t.Fatalf("write fake engine: %v", err)
	}
	return path
}

func writeFailingEngineScript(t *testing.T, name string) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), name+".sh")
	script := `#!/bin/sh
while IFS= read -r line; do
  case "$line" in
    uci) echo "uciok" ;;
    isready) echo "readyok" ;;
    go*) echo "bestmove zz" ;;
    quit) exit 0 ;;
  esac
done
`
	if err := os.WriteFile(path, []byte(script), 0o755); err != nil {
		t.Fatalf("write failing engine: %v", err)
	}
	return path
}

func itoaTest(value int) string {
	if value == 0 {
		return "0"
	}
	negative := value < 0
	if negative {
		value = -value
	}
	digits := []byte{}
	for value > 0 {
		digits = append([]byte{byte('0' + value%10)}, digits...)
		value /= 10
	}
	if negative {
		digits = append([]byte{'-'}, digits...)
	}
	return string(digits)
}

func TestPikafishAdapterUsesItsOwnConfig(t *testing.T) {
	t.Setenv("ENGINE_KIND", "uci")
	t.Setenv("ENGINE_PATH", "")
	t.Setenv("ENGINE_DEFAULT_TIME_MS", "50")
	t.Setenv("ENGINE_MAX_TIME_MS", "50")
	t.Setenv("ENGINE_DEFAULT_DEPTH", "5")
	t.Setenv("ENGINE_MAX_DEPTH", "10")

	path := writeFakeEngineScript(t, "pika", "h2e2", 50, 7, "h2e2 b2e2")
	adapter := NewPikafishAdapter(Config{Path: path, TimeoutSlack: 8000})
	if !adapter.Available() {
		t.Fatal("adapter with an existing path should be available")
	}
	response, err := adapter.Analyze(context.Background(), Request{
		FEN:        "rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C5C1/9/RNBAKABNR w - - 0 1",
		SideToMove: "red",
		TimeMS:     10,
		NextMove:   &Move{From: Coordinate{File: 7, Rank: 7}, To: Coordinate{File: 4, Rank: 7}},
	})
	if err != nil {
		t.Fatalf("Pikafish Analyze: %v", err)
	}
	if response.Source != SourcePikafish || response.Score.CP != 50 || response.Score.Perspective != "red" || response.Depth != 7 {
		t.Fatalf("response = %+v", response)
	}
	if response.BestMove == nil || response.BestMove.Notation != "h2e2" || response.BestMove.Score == nil || *response.BestMove.Score != 50 {
		t.Fatalf("best move = %+v", response.BestMove)
	}
	if len(response.PrincipalVariation) != 2 || response.PrincipalVariation[1].Notation != "b2e2" {
		t.Fatalf("pv = %+v", response.PrincipalVariation)
	}
}

func TestFairyStockfishAdapterUsesItsOwnBinary(t *testing.T) {
	primary := writeFakeEngineScript(t, "primary", "h2e2", 50, 7, "h2e2")
	fairy := writeFakeEngineScript(t, "fairy", "b2e2", 20, 3, "b2e2 c3c4")
	t.Setenv("ENGINE_KIND", "uci")
	t.Setenv("ENGINE_PATH", primary)
	t.Setenv("ENGINE_DEFAULT_TIME_MS", "50")
	t.Setenv("ENGINE_MAX_TIME_MS", "50")

	adapter := NewFairyStockfishAdapter(Config{Path: fairy, TimeoutSlack: 8000})
	if adapter.Source() != SourceFairyStockfish {
		t.Fatalf("source = %q", adapter.Source())
	}
	caps := adapter.Capabilities()
	if !caps.MultiPV || !caps.SupportsXiangqi || caps.MaxHashMB != 1024 {
		t.Fatalf("capabilities = %+v", caps)
	}
	response, err := adapter.Analyze(context.Background(), Request{
		FEN:        "rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C5C1/9/RNBAKABNR w - - 0 1",
		SideToMove: "red",
		TimeMS:     10,
		NextMove:   &Move{From: Coordinate{File: 1, Rank: 0}, To: Coordinate{File: 2, Rank: 2}},
	})
	if err != nil {
		t.Fatalf("Fairy Analyze: %v", err)
	}
	if response.Source != SourceFairyStockfish {
		t.Fatalf("source = %q, want fairy-stockfish", response.Source)
	}
	if response.BestMove == nil || response.BestMove.Notation != "b2e2" || response.Score.CP != 20 || response.Depth != 3 {
		t.Fatalf("fairy response = %+v", response)
	}
}

func TestAdaptersSurfaceEngineErrors(t *testing.T) {
	t.Setenv("ENGINE_KIND", "uci")
	t.Setenv("ENGINE_PATH", "")
	t.Setenv("ENGINE_DEFAULT_TIME_MS", "20")
	t.Setenv("ENGINE_MAX_TIME_MS", "20")

	bad := writeFailingEngineScript(t, "none")
	pika := NewPikafishAdapter(Config{Path: bad, TimeoutSlack: 8000})
	if _, err := pika.Analyze(context.Background(), Request{FEN: "fen", SideToMove: "red"}); err == nil || !strings.Contains(err.Error(), "unsupported bestmove") {
		t.Fatalf("pikafish error = %v", err)
	}

	missing := NewPikafishAdapter(Config{Path: filepath.Join(t.TempDir(), "missing")})
	if _, err := missing.Analyze(context.Background(), Request{}); err == nil || !strings.Contains(err.Error(), "not configured") {
		t.Fatalf("missing pikafish error = %v", err)
	}
	missingFairy := NewFairyStockfishAdapter(Config{Path: filepath.Join(t.TempDir(), "missing")})
	if _, err := missingFairy.Analyze(context.Background(), Request{}); err == nil || !strings.Contains(err.Error(), "not configured") {
		t.Fatalf("missing fairy error = %v", err)
	}
}

func TestConvertResponseCopiesFields(t *testing.T) {
	score := 33
	internal := analysis.Response{
		FEN:        "fen",
		SideToMove: "black",
		Score:      analysis.Score{CP: -33, Perspective: "red"},
		BestMove: &analysis.Move{
			From:     analysis.Coordinate{File: 1, Rank: 2},
			To:       analysis.Coordinate{File: 4, Rank: 2},
			Notation: "b2e2",
			Score:    &score,
		},
		PrincipalVariation: []analysis.Move{
			{From: analysis.Coordinate{File: 1, Rank: 2}, To: analysis.Coordinate{File: 4, Rank: 2}, Notation: "b2e2"},
			{From: analysis.Coordinate{File: 0, Rank: 0}, To: analysis.Coordinate{File: 0, Rank: 1}, Notation: "a0a1"},
		},
		Depth:   9,
		Source:  "uci",
		Message: "hello",
	}
	converted := convertResponse(internal)
	if converted.FEN != "fen" || converted.SideToMove != "black" || converted.Score.CP != -33 || converted.Depth != 9 || converted.Message != "hello" {
		t.Fatalf("converted = %+v", converted)
	}
	if converted.BestMove == nil || converted.BestMove.Notation != "b2e2" || converted.BestMove.Score == nil || *converted.BestMove.Score != 33 {
		t.Fatalf("converted best move = %+v", converted.BestMove)
	}
	if converted.BestMove.From != (Coordinate{File: 1, Rank: 2}) || converted.BestMove.To != (Coordinate{File: 4, Rank: 2}) {
		t.Fatalf("converted coordinates = %+v", converted.BestMove)
	}
	if len(converted.PrincipalVariation) != 2 || converted.PrincipalVariation[0].Notation != "b2e2" || converted.PrincipalVariation[1].To != (Coordinate{File: 0, Rank: 1}) {
		t.Fatalf("converted pv = %+v", converted.PrincipalVariation)
	}
	empty := convertResponse(analysis.Response{FEN: "f"})
	if empty.BestMove != nil || len(empty.PrincipalVariation) != 0 {
		t.Fatalf("empty conversion = %+v", empty)
	}
}

func TestAnalyzeWithConfigRejectsWrongKind(t *testing.T) {
	_, err := analysis.AnalyzeWithConfig(context.Background(), analysis.Config{Kind: "other", Path: "x"}, analysis.Request{})
	if err == nil || !errors.Is(err, analysis.ErrEngineUnavailable) {
		t.Fatalf("error = %v, want ErrEngineUnavailable", err)
	}
}
