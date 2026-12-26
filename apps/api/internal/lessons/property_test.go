package lessons

import (
	"encoding/json"
	"fmt"
	"math/rand"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"co-tuong-wiki-api/internal/cacheutil"
)

func writeLessonsFile(t *testing.T, lessons []Lesson) string {
	t.Helper()
	data, err := json.Marshal(lessons)
	if err != nil {
		t.Fatalf("marshal lessons: %v", err)
	}
	path := filepath.Join(t.TempDir(), "lessons.json")
	if err := os.WriteFile(path, data, 0o644); err != nil {
		t.Fatalf("write lessons: %v", err)
	}
	return path
}

func randomLessons(rng *rand.Rand, count int) []Lesson {
	titles := []string{"Pháo đầu", "Bình phong mã", "Cạm bẫy", "Sát cục", "  spaced  "}
	categories := []string{"Khai cuộc", "Trung cuộc", "Tàn cuộc", "Cạm bẫy", "khai cuộc"}
	difficulties := []string{"Nhập môn", "Cơ bản", "Nâng cao", ""}
	lessons := make([]Lesson, 0, count)
	for i := 0; i < count; i++ {
		lessons = append(lessons, Lesson{
			ID:         fmt.Sprintf("lesson-%d", i),
			Title:      titles[rng.Intn(len(titles))],
			Category:   categories[rng.Intn(len(categories))],
			Difficulty: difficulties[rng.Intn(len(difficulties))],
			Lines: []Line{{
				ID:    fmt.Sprintf("line-%d", i),
				Title: "Line",
				Moves: []Move{{
					ID:      fmt.Sprintf("move-%d", i),
					Side:    "red",
					From:    Coordinate{File: 0, Rank: 9},
					To:      Coordinate{File: 0, Rank: 8},
					Comment: "",
				}},
			}},
			Choice: Choice{Prompt: "", Options: []ChoiceOption{}},
		})
	}
	return lessons
}

func referenceList(lessons []Lesson, category, query, difficulty string) []Summary {
	category = strings.TrimSpace(strings.ToLower(category))
	query = strings.TrimSpace(strings.ToLower(query))
	difficulty = strings.TrimSpace(strings.ToLower(difficulty))
	out := make([]Summary, 0, len(lessons))
	for _, lesson := range lessons {
		summary := Summary{ID: lesson.ID, Title: lesson.Title, Category: lesson.Category, Difficulty: lesson.Difficulty}
		if category != "" && strings.ToLower(summary.Category) != category {
			continue
		}
		if difficulty != "" && strings.ToLower(summary.Difficulty) != difficulty {
			continue
		}
		if query != "" {
			haystack := strings.ToLower(strings.Join([]string{summary.Title, summary.Category, summary.Difficulty}, " "))
			if !strings.Contains(haystack, query) {
				continue
			}
		}
		out = append(out, summary)
	}
	return out
}

func TestRepositoryListRandomFiltersAgainstReference(t *testing.T) {
	rng := rand.New(rand.NewSource(31))
	for trial := 0; trial < 20; trial++ {
		lessons := randomLessons(rng, 1+rng.Intn(12))
		repo, err := LoadRepository(writeLessonsFile(t, lessons))
		if err != nil {
			t.Fatalf("load repository: %v", err)
		}
		categories := []string{"", "khai cuộc", " KHai Cuộc ", "Trung cuộc", "Tàn cuộc", "cạm bẫy", "missing"}
		queries := []string{"", "pháo", "PHÁO", " mã ", "sát", "khai", "nhập", "missing", "  "}
		difficulties := []string{"", "nhập môn", "Cơ bản", "NÂNG CAO", "missing", " "}
		for i := 0; i < 80; i++ {
			category := categories[rng.Intn(len(categories))]
			query := queries[rng.Intn(len(queries))]
			difficulty := difficulties[rng.Intn(len(difficulties))]
			got := repo.List(category, query, difficulty)
			want := referenceList(lessons, category, query, difficulty)
			if len(got) != len(want) {
				t.Fatalf("List(%q,%q,%q) len=%d want %d", category, query, difficulty, len(got), len(want))
			}
			for index := range got {
				if got[index] != want[index] {
					t.Fatalf("List(%q,%q,%q)[%d] = %+v want %+v", category, query, difficulty, index, got[index], want[index])
				}
			}
			body, err := repo.ListBytes(category, query, difficulty)
			if err != nil {
				t.Fatalf("ListBytes: %v", err)
			}
			wantBody, _ := json.Marshal(want)
			if string(body) != string(wantBody) {
				t.Fatalf("ListBytes(%q,%q,%q) = %s want %s", category, query, difficulty, body, wantBody)
			}
			// Mutating the returned bytes must not change cached responses.
			if len(body) > 0 {
				body[0] = 'X'
			}
			again, _ := repo.ListBytes(category, query, difficulty)
			if string(again) != string(wantBody) {
				t.Fatalf("cached ListBytes mutated: %s", again)
			}
		}
	}
}

func TestVersionedRepositoryBytesAndCategories(t *testing.T) {
	lessons := randomLessons(rand.New(rand.NewSource(5)), 6)
	path := writeLessonsFile(t, lessons)
	repo, err := LoadRepository(path)
	if err != nil {
		t.Fatal(err)
	}
	_, wantVersion, err := cacheutil.ReadFileWithVersion(path)
	if err != nil {
		t.Fatal(err)
	}
	if repo.Version() != wantVersion {
		t.Fatalf("version = %+v, want %+v", repo.Version(), wantVersion)
	}
	categories := repo.Categories()
	seen := map[string]bool{}
	for _, category := range categories {
		if seen[category] {
			t.Fatalf("duplicate category %q", category)
		}
		seen[category] = true
	}
	if len(categories) > 0 {
		categories[0] = "changed"
		if repo.Categories()[0] == "changed" {
			t.Fatal("Categories returned internal storage")
		}
	}
	categoriesBytes := repo.CategoriesBytes()
	if len(categoriesBytes) > 0 {
		categoriesBytes[0] = 'X'
	}
	if string(repo.CategoriesBytes()) == "X" {
		t.Fatal("CategoriesBytes returned internal storage")
	}

	for _, lesson := range lessons {
		body, ok, err := repo.LessonBytes(lesson.ID)
		if err != nil || !ok {
			t.Fatalf("LessonBytes(%s) = ok %v err %v", lesson.ID, ok, err)
		}
		want, _ := json.Marshal(lesson)
		if string(body) != string(want) {
			t.Fatalf("LessonBytes(%s) = %s want %s", lesson.ID, body, want)
		}
		if len(body) > 0 {
			body[0] = 'X'
		}
		again, _, _ := repo.LessonBytes(lesson.ID)
		if string(again) != string(want) {
			t.Fatalf("cached LessonBytes mutated: %s", again)
		}
	}
	if _, ok, err := repo.LessonBytes("missing"); ok || err != nil {
		t.Fatalf("missing lesson = ok %v err %v", ok, err)
	}
	if _, ok := repo.Get("missing"); ok {
		t.Fatal("Get(missing) returned true")
	}
}

func TestRepositoryConcurrentReadsAreConsistent(t *testing.T) {
	lessons := randomLessons(rand.New(rand.NewSource(9)), 25)
	repo, err := LoadRepository(writeLessonsFile(t, lessons))
	if err != nil {
		t.Fatal(err)
	}
	var wg sync.WaitGroup
	for worker := 0; worker < 8; worker++ {
		wg.Add(1)
		go func(worker int) {
			defer wg.Done()
			for step := 0; step < 100; step++ {
				lesson := lessons[(worker+step)%len(lessons)]
				body, ok, err := repo.LessonBytes(lesson.ID)
				if err != nil || !ok {
					t.Errorf("LessonBytes(%s): ok=%v err=%v", lesson.ID, ok, err)
					return
				}
				var decoded Lesson
				if err := json.Unmarshal(body, &decoded); err != nil || decoded.ID != lesson.ID {
					t.Errorf("LessonBytes(%s) returned wrong lesson: %v id=%q", lesson.ID, err, decoded.ID)
					return
				}
				list, err := repo.ListBytes("khai cuộc", "", "")
				if err != nil {
					t.Errorf("ListBytes: %v", err)
					return
				}
				var summaries []Summary
				if err := json.Unmarshal(list, &summaries); err != nil {
					t.Errorf("ListBytes decode: %v", err)
					return
				}
				if len(summaries) != len(referenceList(lessons, "khai cuộc", "", "")) {
					t.Errorf("ListBytes len=%d want %d", len(summaries), len(referenceList(lessons, "khai cuộc", "", "")))
					return
				}
			}
		}(worker)
	}
	wg.Wait()
}

func TestLoadRepositoryRejectsInvalidCatalogs(t *testing.T) {
	dir := t.TempDir()
	cases := map[string]string{
		"bad-json":   `{`,
		"not-array":  `{"id":"x"}`,
		"empty-id":   `[{"id":"","title":"x","category":"c","difficulty":"d","lines":[]}]`,
		"duplicate":  `[{"id":"a","title":"x","category":"c","difficulty":"d"},{"id":"a","title":"y","category":"c","difficulty":"d"}]`,
	}
	for name, content := range cases {
		path := filepath.Join(dir, name+".json")
		if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
			t.Fatal(err)
		}
		if _, err := LoadRepository(path); err == nil {
			t.Fatalf("%s: expected error", name)
		}
	}
	if _, err := LoadRepository(filepath.Join(dir, "missing.json")); err == nil {
		t.Fatal("missing file should fail")
	}

	empty := writeLessonsFile(t, []Lesson{})
	repo, err := LoadRepository(empty)
	if err != nil || len(repo.List("", "", "")) != 0 || len(repo.Categories()) != 0 {
		t.Fatalf("empty catalog: repo=%+v err=%v", repo, err)
	}
	if string(repo.CategoriesBytes()) != "[]" {
		t.Fatalf("empty categories JSON = %q", repo.CategoriesBytes())
	}
}

func TestLoadLessonEdgeCases(t *testing.T) {
	dir := t.TempDir()
	write := func(name, content string) string {
		path := filepath.Join(dir, name)
		if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
			t.Fatal(err)
		}
		return path
	}
	valid := write("valid.json", `{"id":"l1","title":"T","category":"C","difficulty":"D","lines":[]}`)
	lesson, version, err := LoadLessonWithVersion(valid)
	if err != nil || lesson.ID != "l1" || version.Value == "" {
		t.Fatalf("LoadLessonWithVersion = %+v %+v %v", lesson, version, err)
	}
	if loaded, err := LoadLesson(valid); err != nil || loaded.ID != "l1" {
		t.Fatalf("LoadLesson = %+v %v", loaded, err)
	}
	for name, content := range map[string]string{
		"missing-id.json": `{"title":"T","lines":[]}`,
		"bad.json":        `{`,
	} {
		path := write(name, content)
		if _, err := LoadLesson(path); err == nil {
			t.Fatalf("%s: expected error", name)
		}
	}
	if _, _, err := LoadLessonWithVersion(filepath.Join(dir, "nope.json")); err == nil {
		t.Fatal("missing lesson file should fail")
	}
}

func TestDefaultDataPathsRespectEnvironment(t *testing.T) {
	t.Setenv("LESSONS_FILE", "/tmp/custom-lessons.json")
	t.Setenv("COMBINED_LESSON_FILE", "/tmp/custom-combined.json")
	if got := DefaultDataPath(); got != "/tmp/custom-lessons.json" {
		t.Fatalf("DefaultDataPath = %q", got)
	}
	if got := DefaultCombinedDataPath(); got != "/tmp/custom-combined.json" {
		t.Fatalf("DefaultCombinedDataPath = %q", got)
	}
	t.Setenv("LESSONS_FILE", "")
	t.Setenv("COMBINED_LESSON_FILE", "")
	if got := DefaultDataPath(); !strings.HasSuffix(got, filepath.Join("lessons", "lessons.json")) {
		t.Fatalf("fallback DefaultDataPath = %q", got)
	}
	if got := DefaultCombinedDataPath(); !strings.HasSuffix(got, filepath.Join("lessons", "combined-lesson.json")) {
		t.Fatalf("fallback DefaultCombinedDataPath = %q", got)
	}
}
