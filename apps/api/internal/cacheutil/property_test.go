package cacheutil

import (
	"context"
	"fmt"
	"math/rand"
	"os"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestByteCacheRandomOpsAgainstReference(t *testing.T) {
	rng := rand.New(rand.NewSource(23))
	keys := []string{"k0", "k1", "k2", "k3", "k4"}
	for trial := 0; trial < 40; trial++ {
		maxEntries := 1 + rng.Intn(4)
		cache := NewByteCache(maxEntries)
		entries := map[string][]byte{}
		var order []string
		hits, misses, evictions := 0, 0, 0
		for step := 0; step < 250; step++ {
			key := keys[rng.Intn(len(keys))]
			switch rng.Intn(10) {
			case 0, 1, 2, 3, 4:
				body := []byte(fmt.Sprintf("%s-%d", key, step))
				cache.Set(key, body)
				body[0] = 'X'
				if _, exists := entries[key]; !exists {
					order = append(order, key)
				}
				entries[key] = []byte(fmt.Sprintf("%s-%d", key, step))
				for len(order) > maxEntries {
					oldest := order[0]
					order = order[1:]
					delete(entries, oldest)
					evictions++
				}
			case 5, 6, 7, 8:
				got, ok := cache.Get(key)
				want, exists := entries[key]
				if ok != exists {
					t.Fatalf("trial %d step %d Get(%s) ok=%v want %v", trial, step, key, ok, exists)
				}
				if ok {
					hits++
					if string(got) != string(want) {
						t.Fatalf("trial %d step %d Get(%s) = %q want %q", trial, step, key, got, want)
					}
					got[0] = 'Y'
					again, _ := cache.Get(key)
					if string(again) != string(want) {
						t.Fatalf("Get returned aliased storage: %q", again)
					}
					hits++
				} else {
					misses++
				}
			case 9:
				if rng.Intn(4) == 0 {
					cache.Clear()
					entries = map[string][]byte{}
					order = nil
					hits, misses, evictions = 0, 0, 0
				}
			}
			stats := cache.Stats()
			if stats.Entries != len(entries) || stats.Hits != hits || stats.Misses != misses || stats.Evictions != evictions {
				t.Fatalf("trial %d step %d stats=%+v want entries=%d hits=%d misses=%d evictions=%d", trial, step, stats, len(entries), hits, misses, evictions)
			}
		}
	}
}

func TestByteCacheEdgeCases(t *testing.T) {
	for _, limit := range []int{-5, 0} {
		cache := NewByteCache(limit)
		for index := 0; index < 3; index++ {
			cache.Set(fmt.Sprintf("k%d", index), []byte{byte(index)})
		}
		if stats := cache.Stats(); stats.Entries != 1 || stats.Evictions != 2 {
			t.Fatalf("limit %d stats = %+v", limit, stats)
		}
		if _, ok := cache.Get("k0"); ok {
			t.Fatal("node beyond limit should have been evicted")
		}
		if body, ok := cache.Get("k2"); !ok || len(body) != 1 || body[0] != 2 {
			t.Fatalf("latest entry = %v %v", body, ok)
		}
		cache.Clear()
		if stats := cache.Stats(); stats != (ByteCacheStats{}) {
			t.Fatalf("stats after Clear = %+v", stats)
		}
	}

	cache := NewByteCache(2)
	cache.Set("a", []byte("1"))
	cache.Get("a")
	cache.Set("a", []byte("2"))
	cache.Set("b", []byte("3"))
	if stats := cache.Stats(); stats.Evictions != 0 || stats.Entries != 2 || stats.Hits != 1 || stats.Misses != 0 {
		t.Fatalf("updating an existing key wrongly evicted: %+v", stats)
	}
	cache.Set("c", []byte("4"))
	if body, ok := cache.Get("a"); ok {
		t.Fatalf("a should be the oldest insertion and evicted, got %q", body)
	}
	if body, ok := cache.Get("b"); !ok || string(body) != "3" {
		t.Fatalf("b = %q %v", body, ok)
	}
}

func TestHashKeyDeterminismAndSeparators(t *testing.T) {
	if HashKey("a", "b") != HashKey("a", "b") {
		t.Fatal("HashKey is not deterministic")
	}
	if HashKey(" a ", "b ") != HashKey("a", "b") {
		t.Fatal("HashKey should trim whitespace in parts")
	}
	if HashKey("a", "b") == HashKey("ab", "") {
		t.Fatal("HashKey must separate parts")
	}
	if HashKey("a,b") == HashKey("a", "b") {
		t.Fatal("HashKey must separate parts with a delimiter")
	}
	if HashKey() != HashKey() || len(HashKey("x")) != 32 {
		t.Fatal("HashKey should produce a 16-byte hex digest")
	}
	seen := map[string]bool{}
	for i := 0; i < 500; i++ {
		key := HashKey("scope", fmt.Sprintf("%d", i))
		if seen[key] {
			t.Fatalf("collision at %d", i)
		}
		seen[key] = true
	}
}

func TestVersionAndETag(t *testing.T) {
	when := time.Date(2026, 12, 27, 10, 20, 30, 999_000_000, time.FixedZone("X", 7*3600))
	first := VersionFromBytes([]byte("same"), when)
	second := VersionFromBytes([]byte("same"), when)
	if first != second {
		t.Fatalf("VersionFromBytes not deterministic: %+v %+v", first, second)
	}
	if first.LastModified.Location() != time.UTC || first.LastModified.Nanosecond() != 0 {
		t.Fatalf("LastModified should be UTC truncated to seconds: %+v", first.LastModified)
	}
	if len(first.Value) != 32 {
		t.Fatalf("hash length = %d, want 32 hex chars", len(first.Value))
	}
	if VersionFromBytes([]byte("other"), when).Value == first.Value {
		t.Fatal("different bytes must change version")
	}
	if VersionFromBytes([]byte("same"), when.Add(time.Second)).Value != first.Value {
		t.Fatal("content hash should not depend on mtime")
	}

	etag := first.ETag("scope")
	if etag != first.ETag("scope") {
		t.Fatal("ETag not deterministic")
	}
	if etag == first.ETag("other") {
		t.Fatal("different scopes must change the ETag")
	}
	if len(etag) < 3 || etag[0] != '"' || etag[len(etag)-1] != '"' {
		t.Fatalf("ETag must be quoted: %q", etag)
	}
	if (DataVersion{}).ETag("scope") != "" {
		t.Fatal("zero version must have empty ETag")
	}
}

func TestReadFileWithVersion(t *testing.T) {
	dir := t.TempDir()
	path := dir + "/data.json"
	if err := os.WriteFile(path, []byte("hello"), 0o644); err != nil {
		t.Fatal(err)
	}
	data, version, err := ReadFileWithVersion(path)
	if err != nil || string(data) != "hello" || version.Value != VersionFromBytes([]byte("hello"), time.Now()).Value {
		t.Fatalf("ReadFileWithVersion = %q %+v %v", data, version, err)
	}
	if _, _, err := ReadFileWithVersion(dir + "/missing"); err == nil {
		t.Fatal("missing file should fail")
	}
}

func TestGroupCoalescesAndPropagatesFailure(t *testing.T) {
	group := NewGroup[int]()
	var calls atomic.Int32
	started := make(chan struct{})
	release := make(chan struct{})
	result := make(chan int, 8)
	errs := make(chan error, 8)

	go func() {
		value, shared, err := group.Do(context.Background(), "k", func() (int, error) {
			calls.Add(1)
			close(started)
			<-release
			return 7, nil
		})
		if err != nil {
			errs <- err
			return
		}
		if shared {
			errs <- fmt.Errorf("builder reported shared=true")
			return
		}
		result <- value
	}()
	<-started

	var waiters sync.WaitGroup
	for i := 0; i < 3; i++ {
		waiters.Add(1)
		go func() {
			defer waiters.Done()
			value, shared, err := group.Do(context.Background(), "k", func() (int, error) {
				calls.Add(1)
				return 99, nil
			})
			if err != nil {
				errs <- err
				return
			}
			if !shared {
				errs <- fmt.Errorf("waiter reported shared=false")
				return
			}
			if value != 7 {
				errs <- fmt.Errorf("waiter value = %d, want 7", value)
				return
			}
			result <- value
		}()
	}
	time.Sleep(50 * time.Millisecond)
	close(release)
	waiters.Wait()
	if got := <-result; got != 7 {
		t.Fatalf("builder result = %d", got)
	}
	for i := 0; i < 3; i++ {
		select {
		case got := <-result:
			if got != 7 {
				t.Fatalf("waiter result = %d", got)
			}
		case err := <-errs:
			t.Fatalf("unexpected error: %v", err)
		}
	}
	select {
	case err := <-errs:
		t.Fatalf("unexpected error: %v", err)
	default:
	}
	if calls.Load() != 1 {
		t.Fatalf("builder calls = %d, want 1", calls.Load())
	}
}

func TestGroupErrorSharedAndNotCached(t *testing.T) {
	group := NewGroup[string]()
	var calls atomic.Int32
	fail := func() (string, error) {
		calls.Add(1)
		return "", context.Canceled
	}
	first, shared, err := group.Do(context.Background(), "key", fail)
	if shared || err != context.Canceled || first != "" {
		t.Fatalf("first Do = %q, %v, %v", first, shared, err)
	}
	second, shared, err := group.Do(context.Background(), "key", func() (string, error) {
		calls.Add(1)
		return "ok", nil
	})
	if shared || err != nil || second != "ok" {
		t.Fatalf("second Do = %q, %v, %v", second, shared, err)
	}
	if calls.Load() != 2 {
		t.Fatalf("calls = %d, want 2 (failure must not be cached)", calls.Load())
	}

	// Failed concurrent calls share the same error with every waiter.
	group2 := NewGroup[int]()
	started := make(chan struct{})
	release := make(chan struct{})
	firstErr := make(chan error, 1)
	go func() {
		_, _, err := group2.Do(context.Background(), "x", func() (int, error) {
			close(started)
			<-release
			return 0, fmt.Errorf("boom")
		})
		firstErr <- err
	}()
	<-started
	secondErr := make(chan error, 1)
	go func() {
		_, _, err := group2.Do(context.Background(), "x", func() (int, error) { return 1, nil })
		secondErr <- err
	}()
	time.Sleep(50 * time.Millisecond)
	close(release)
	if err := <-firstErr; err == nil || err.Error() != "boom" {
		t.Fatalf("builder err = %v", err)
	}
	if err := <-secondErr; err == nil || err.Error() != "boom" {
		t.Fatalf("waiter err = %v", err)
	}
	if value, shared, err := group2.Do(context.Background(), "x", func() (int, error) { return 4, nil }); err != nil || shared || value != 4 {
		t.Fatalf("retry after failure = %d %v %v", value, shared, err)
	}
}

func TestGroupWaiterContextCancellation(t *testing.T) {
	group := NewGroup[int]()
	started := make(chan struct{})
	release := make(chan struct{})
	builderDone := make(chan int, 1)
	go func() {
		value, _, err := group.Do(context.Background(), "k", func() (int, error) {
			close(started)
			<-release
			return 5, nil
		})
		if err == nil {
			builderDone <- value
		}
	}()
	<-started
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, shared, err := group.Do(ctx, "k", func() (int, error) { return 9, nil }); !shared || err != context.Canceled {
		t.Fatalf("cancelled waiter = shared %v err %v", shared, err)
	}
	close(release)
	if got := <-builderDone; got != 5 {
		t.Fatalf("builder result = %d", got)
	}
	if value, shared, err := group.Do(context.Background(), "other", func() (int, error) { return 3, nil }); err != nil || shared || value != 3 {
		t.Fatalf("other key = %d %v %v", value, shared, err)
	}
}

func TestGroupZeroValueWorks(t *testing.T) {
	var group Group[int]
	value, shared, err := group.Do(context.Background(), "zero", func() (int, error) { return 11, nil })
	if err != nil || shared || value != 11 {
		t.Fatalf("zero group = %d %v %v", value, shared, err)
	}
}
