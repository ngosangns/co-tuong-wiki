package analysis

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func writeScript(t *testing.T, name, script string) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), name+".sh")
	if err := os.WriteFile(path, []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	return path
}

func fastConfig(path string, slack time.Duration) Config {
	return Config{
		Kind:          "uci",
		Path:          path,
		DefaultTimeMS: 20,
		MaxTimeMS:     20,
		DefaultDepth:  4,
		MaxDepth:      6,
		TimeoutSlack:  slack,
	}
}

func goodScript() string {
	return `#!/bin/sh
while IFS= read -r line; do
  case "$line" in
    uci) echo "uciok" ;;
    isready) echo "readyok" ;;
    go*) echo "info depth 4 score cp 12 pv h2e2"; echo "bestmove h2e2" ;;
    quit) exit 0 ;;
  esac
done
`
}

func waitForFile(t *testing.T, path string) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for {
		if _, err := os.Stat(path); err == nil {
			return
		}
		if time.Now().After(deadline) {
			t.Fatal("fake engine never reached the search phase")
		}
		time.Sleep(5 * time.Millisecond)
	}
}

func TestAnalyzeWithConfigExplicitAndConfigSwitchClosesOldAnalyzer(t *testing.T) {
	t.Cleanup(func() { sharedEngines.close() })
	first := writeScript(t, "first", goodScript())
	second := writeScript(t, "second", goodScript())
	request := Request{FEN: "9/9/9/9/9/9/9/9/9/9 w - - 0 1", SideToMove: "red"}

	response, err := AnalyzeWithConfig(context.Background(), fastConfig(first, 8*time.Second), request)
	if err != nil || response.Source != "uci" || response.BestMove == nil || response.BestMove.Notation != "h2e2" {
		t.Fatalf("first AnalyzeWithConfig = %+v %v", response, err)
	}
	// Switching config closes the previous persistent process and clears the cache.
	response, err = AnalyzeWithConfig(context.Background(), fastConfig(second, 8*time.Second), request)
	if err != nil || response.BestMove == nil || response.BestMove.Notation != "h2e2" {
		t.Fatalf("second AnalyzeWithConfig = %+v %v", response, err)
	}
	// Close is idempotent.
	if err := sharedEngines.activeAnalyzer.Close(); err != nil {
		t.Fatalf("Close: %v", err)
	}
	sharedEngines.close()
	if sharedEngines.activeAnalyzer != nil {
		t.Fatal("close should clear the active analyzer")
	}
}

func TestAnalyzeWithConfigValidation(t *testing.T) {
	if _, err := AnalyzeWithConfig(context.Background(), Config{Kind: "uci", Path: "  "}, Request{}); !errors.Is(err, ErrEngineUnavailable) {
		t.Fatalf("blank path error = %v", err)
	}
	if _, err := AnalyzeWithConfig(context.Background(), Config{Kind: "other", Path: "x"}, Request{}); !errors.Is(err, ErrEngineUnavailable) {
		t.Fatalf("wrong kind error = %v", err)
	}
}

func TestPersistentAnalyzerTimeoutKillsProcess(t *testing.T) {
	marker := filepath.Join(t.TempDir(), "search-started")
	slow := writeScript(t, "slow", `#!/bin/sh
while IFS= read -r line; do
  case "$line" in
    uci) echo "uciok" ;;
    isready) echo "readyok" ;;
    go*) echo "info depth 1 score cp 1"; touch "`+marker+`"; read _ || true ;;
    quit) exit 0 ;;
  esac
done
`)
	analyzer := NewPersistentUCIAnalyzer(fastConfig(slow, 8*time.Second))
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	request := Request{FEN: "9/9/9/9/9/9/9/9/9/9 w - - 0 1", SideToMove: "red"}
	done := make(chan error, 1)
	go func() {
		_, err := analyzer.Analyze(ctx, request)
		done <- err
	}()
	waitForFile(t, marker)
	cancel()
	select {
	case err := <-done:
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("timeout error = %v", err)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("Analyze did not return after cancellation")
	}
	if analyzer.engine != nil {
		t.Fatal("canceled engine should have been killed and cleared")
	}
}

func TestPersistentAnalyzerContextCanceled(t *testing.T) {
	marker := filepath.Join(t.TempDir(), "cancel-started")
	slow := writeScript(t, "slow-cancel", `#!/bin/sh
while IFS= read -r line; do
  case "$line" in
    uci) echo "uciok" ;;
    isready) echo "readyok" ;;
    go*) touch "`+marker+`"; read _ || true ;;
    quit) exit 0 ;;
  esac
done
`)
	analyzer := NewPersistentUCIAnalyzer(fastConfig(slow, 8*time.Second))
	defer analyzer.Close()
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() {
		_, err := analyzer.Analyze(ctx, Request{FEN: "fen", SideToMove: "red"})
		done <- err
	}()
	waitForFile(t, marker)
	cancel()
	select {
	case err := <-done:
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("cancel error = %v", err)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("Analyze did not return after cancellation")
	}
	if analyzer.engine != nil {
		t.Fatal("canceled search should kill the engine process")
	}
}

func TestPersistentAnalyzerProtocolErrorRestarts(t *testing.T) {
	t.Cleanup(func() { sharedEngines.close() })
	exits := writeScript(t, "exits", `#!/bin/sh
while IFS= read -r line; do
  case "$line" in
    uci) echo "uciok" ;;
    isready) echo "readyok" ;;
    ucinewgame) ;;
    position*) ;;
    go*) exit 1 ;;
    quit) exit 0 ;;
  esac
done
`)
	analyzer := NewPersistentUCIAnalyzer(fastConfig(exits, 8*time.Second))
	defer analyzer.Close()
	_, err := analyzer.Analyze(context.Background(), Request{FEN: "fen", SideToMove: "red"})
	if err == nil || !strings.Contains(err.Error(), "engine exited before bestmove") {
		t.Fatalf("error = %v", err)
	}
	if analyzer.engine != nil {
		t.Fatal("protocol failure should stop the engine process")
	}
	// A second call restarts a fresh process and fails the same way.
	if _, err := analyzer.Analyze(context.Background(), Request{FEN: "fen", SideToMove: "red"}); err == nil {
		t.Fatal("second call should also fail")
	}
}

func TestPersistentAnalyzerUnsupportedBestMove(t *testing.T) {
	script := writeScript(t, "bad-move", `#!/bin/sh
while IFS= read -r line; do
  case "$line" in
    uci) echo "uciok" ;;
    isready) echo "readyok" ;;
    go*) echo "bestmove zz" ;;
    quit) exit 0 ;;
  esac
done
`)
	analyzer := NewPersistentUCIAnalyzer(fastConfig(script, 8*time.Second))
	defer analyzer.Close()
	_, err := analyzer.Analyze(context.Background(), Request{FEN: "fen", SideToMove: "red"})
	if err == nil || !strings.Contains(err.Error(), "unsupported bestmove") {
		t.Fatalf("error = %v", err)
	}
}

func TestUCIAnalyzerProcessErrors(t *testing.T) {
	request := Request{FEN: "fen", SideToMove: "red"}
	if _, err := (UCIAnalyzer{config: fastConfig(filepath.Join(t.TempDir(), "missing"), time.Second)}).Analyze(context.Background(), request); err == nil || !strings.Contains(err.Error(), "start UCI engine") {
		t.Fatalf("missing engine error = %v", err)
	}
	closes := writeScript(t, "closes", "#!/bin/sh\nexit 0\n")
	if _, err := (UCIAnalyzer{config: fastConfig(closes, time.Second)}).Analyze(context.Background(), request); err == nil || !strings.Contains(err.Error(), "initialize UCI engine") {
		t.Fatalf("closed engine error = %v", err)
	}
	exits := writeScript(t, "exits-after-init", `#!/bin/sh
while IFS= read -r line; do
  case "$line" in
    uci) echo "uciok" ;;
    isready) echo "readyok" ;;
    go*) exit 1 ;;
    quit) exit 0 ;;
  esac
done
`)
	if _, err := (UCIAnalyzer{config: fastConfig(exits, time.Second)}).Analyze(context.Background(), request); err == nil || !strings.Contains(err.Error(), "engine exited before bestmove") {
		t.Fatalf("exited engine error = %v", err)
	}
	slow := writeScript(t, "no-ready", `#!/bin/sh
while IFS= read -r line; do
  case "$line" in
    uci) echo "uciok" ;;
    isready) read _ || true ;;
    quit) exit 0 ;;
  esac
done
`)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Millisecond)
	defer cancel()
	if _, err := (UCIAnalyzer{config: fastConfig(slow, 0)}).Analyze(ctx, request); !errors.Is(err, ErrEngineTimeout) {
		t.Fatalf("no-ready timeout error = %v", err)
	}
	canceled, stop := context.WithCancel(context.Background())
	stop()
	if _, err := (UCIAnalyzer{config: fastConfig(slow, 0)}).Analyze(canceled, request); !errors.Is(err, context.Canceled) {
		t.Fatalf("canceled engine error = %v", err)
	}
}

func TestScanLinesPropagatesScannerError(t *testing.T) {
	lines := make(chan string, 1)
	errs := make(chan error, 1)
	go scanLines(strings.NewReader(strings.Repeat("x", 70*1024)+"\n"), lines, errs)
	for range lines {
	}
	if err := <-errs; err == nil {
		t.Fatal("expected scanner error for oversized line")
	}
}

type failingWriter struct{}

func (failingWriter) Write([]byte) (int, error) { return 0, errors.New("write failed") }

func TestWriteEngineCommandError(t *testing.T) {
	if err := writeEngineCommand(failingWriter{}, "uci"); err == nil || !strings.Contains(err.Error(), `write UCI command "uci"`) {
		t.Fatalf("error = %v", err)
	}
}

func TestAnalysisCallWaitBranches(t *testing.T) {
	done := make(chan struct{})
	call := &analysisCall{done: done, response: Response{Depth: 3}, err: nil}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := call.wait(ctx); !errors.Is(err, context.Canceled) {
		t.Fatalf("canceled wait error = %v", err)
	}
	close(done)
	response, err := call.wait(context.Background())
	if err != nil || response.Depth != 3 {
		t.Fatalf("completed wait = %+v %v", response, err)
	}
	failed := &analysisCall{done: make(chan struct{}), err: ErrEngineTimeout}
	close(failed.done)
	if _, err := failed.wait(context.Background()); !errors.Is(err, ErrEngineTimeout) {
		t.Fatalf("failed wait error = %v", err)
	}
}

func TestConfigFromEnvRejectsBadNumbers(t *testing.T) {
	t.Setenv("ENGINE_DEFAULT_TIME_MS", "-5")
	t.Setenv("ENGINE_MAX_TIME_MS", "not-a-number")
	t.Setenv("ENGINE_DEFAULT_DEPTH", "0")
	t.Setenv("ENGINE_MAX_DEPTH", "  ")
	config := ConfigFromEnv()
	if config.DefaultTimeMS != defaultEngineTimeMS || config.MaxTimeMS != maxEngineTimeMS || config.DefaultDepth != 8 || config.MaxDepth != 12 {
		t.Fatalf("config = %+v", config)
	}
}

func TestStopEngineProcessNilAndQuit(t *testing.T) {
	if err := stopEngineProcess(nil); err != nil {
		t.Fatalf("nil process stop = %v", err)
	}
	if err := killEngineProcess(nil); err != nil {
		t.Fatalf("nil process kill = %v", err)
	}
	analyzer := NewPersistentUCIAnalyzer(fastConfig(writeScript(t, "close", goodScript()), 8*time.Second))
	request := Request{FEN: "fen", SideToMove: "red"}
	if _, err := analyzer.Analyze(context.Background(), request); err != nil {
		t.Fatal(err)
	}
	if err := analyzer.Close(); err != nil {
		t.Fatalf("Close = %v", err)
	}
	if err := analyzer.Close(); err != nil {
		t.Fatalf("second Close = %v", err)
	}
}

func TestFailedAnalysisIsNotCachedAndEngineRestarts(t *testing.T) {
	t.Cleanup(func() { sharedEngines.close() })
	marker := filepath.Join(t.TempDir(), "failed-once")
	script := writeScript(t, "fail-once", `#!/bin/sh
while IFS= read -r line; do
  case "$line" in
    uci) echo "uciok" ;;
    isready) echo "readyok" ;;
    go*)
      if [ -f "`+marker+`" ]; then
        echo "info depth 3 score cp 7 pv h2e2"
        echo "bestmove h2e2"
      else
        touch "`+marker+`"
        exit 1
      fi
      ;;
    quit) exit 0 ;;
  esac
done
`)
	config := fastConfig(script, 8*time.Second)
	request := Request{FEN: "9/9/9/9/9/9/9/9/9/9 w - - 0 1", SideToMove: "red"}
	if _, err := AnalyzeWithConfig(context.Background(), config, request); err == nil {
		t.Fatal("first analysis should fail")
	}
	response, err := AnalyzeWithConfig(context.Background(), config, request)
	if err != nil {
		t.Fatalf("second analysis should retry instead of using a cached failure: %v", err)
	}
	if response.BestMove == nil || response.BestMove.Notation != "h2e2" {
		t.Fatalf("second response = %+v", response)
	}
}
