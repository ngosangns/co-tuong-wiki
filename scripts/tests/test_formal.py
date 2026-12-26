import copy
import json
import random
import sys
import tempfile
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
SCRIPTS = REPO_ROOT / "scripts"
EXTRACT = SCRIPTS / "extract-lessons"
for entry in (SCRIPTS, EXTRACT):
    if str(entry) not in sys.path:
        sys.path.insert(0, str(entry))

import build_combined_lesson  # noqa: E402
import build_opening_book  # noqa: E402
import merge_staging  # noqa: E402


class CombinedLessonTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.lessons = json.loads((REPO_ROOT / "apps/api/data/lessons/lessons.json").read_text(encoding="utf-8"))

    def test_real_catalog_counts_and_stable_ids(self):
        combined_a, report_a = build_combined_lesson.build_combined_lesson(
            self.lessons, "lesson-id", "Combined title"
        )
        combined_b, report_b = build_combined_lesson.build_combined_lesson(
            self.lessons, "lesson-id", "Combined title"
        )
        self.assertEqual(report_a, report_b)
        self.assertEqual(combined_a, combined_b)
        playable = [
            line
            for lesson in self.lessons
            for line in lesson.get("lines", [])
            if line.get("moves")
        ]
        total_lines = sum(len(lesson.get("lines", [])) for lesson in self.lessons)
        total_moves = sum(len(line.get("moves", [])) for lesson in self.lessons for line in lesson.get("lines", []))
        self.assertEqual(report_a["source_lessons"], len(self.lessons))
        self.assertEqual(report_a["source_lines"], total_lines)
        self.assertEqual(report_a["playable_source_lines"], len(playable))
        self.assertEqual(report_a["source_moves"], total_moves)
        self.assertEqual(report_a["combined_lines"], len(combined_a["lines"]))
        self.assertEqual(report_a["combined_moves"], total_moves)
        self.assertEqual(len(combined_a["lines"]), len(playable))
        self.assertEqual(report_a["skipped_empty_lines"], total_lines - len(playable))
        self.assertEqual(report_a["source_lessons"], 6261)
        self.assertEqual(report_a["combined_lines"], 831)
        self.assertEqual(report_a["combined_moves"], 35183)
        self.assertEqual(report_a["skipped_empty_lines"], 5450)

        line_ids = [line["id"] for line in combined_a["lines"]]
        self.assertEqual(len(set(line_ids)), len(line_ids))
        move_ids = [move["id"] for line in combined_a["lines"] for move in line["moves"]]
        self.assertEqual(len(set(move_ids)), len(move_ids))
        self.assertEqual(len(move_ids), total_moves)

        line_level_fen = sum(1 for line in combined_a["lines"] if "initialFen" in line)
        self.assertEqual(report_a["line_level_initial_fen"], line_level_fen)

        source_by_key = {}
        for lesson in self.lessons:
            initial = lesson.get("initialFen")
            stem = initial.strip() if isinstance(initial, str) and initial.strip() else ""
            for index, line in enumerate(lesson.get("lines", []), start=1):
                if not line.get("moves"):
                    continue
                source_by_key[
                    build_combined_lesson.stable_uuid("line", lesson["id"], line["id"], index)
                ] = (lesson, line, stem)
        for combined_line in combined_a["lines"]:
            lesson, source_line, stem = source_by_key[combined_line["id"]]
            self.assertIn(lesson["title"], combined_line["title"])
            self.assertEqual(combined_line.get("initialFen", ""), stem)
            self.assertEqual(len(combined_line["moves"]), len(source_line["moves"]))
            for idx, (move, source_move) in enumerate(zip(combined_line["moves"], source_line["moves"]), start=1):
                self.assertEqual(move["side"], source_move["side"])
                self.assertEqual(move["from"], source_move["from"])
                self.assertEqual(move["to"], source_move["to"])
                self.assertEqual(
                    move["id"],
                    build_combined_lesson.stable_uuid(
                        "move", lesson["id"], source_line["id"], source_move["id"], idx
                    ),
                )

    def test_synthetic_properties_and_validation(self):
        rng = random.Random(17)
        for trial in range(60):
            lessons = []
            for lesson_index in range(rng.randint(1, 5)):
                lines = []
                for line_index in range(rng.randint(1, 4)):
                    moves = []
                    for move_index in range(rng.randint(0, 4)):
                        moves.append({
                            "id": f"m-{move_index}",
                            "side": "red" if move_index % 2 == 0 else "black",
                            "from": {"file": rng.randint(0, 8), "rank": rng.randint(0, 9)},
                            "to": {"file": rng.randint(0, 8), "rank": rng.randint(0, 9)},
                            "comment": f"c{trial}-{lesson_index}-{line_index}-{move_index}",
                        })
                    line = {"id": f"line-{line_index}", "title": f"Line {line_index}", "moves": moves}
                    if rng.random() < 0.4:
                        line["title"] = ""
                    lines.append(line)
                lesson = {
                    "id": f"lesson-{trial}-{lesson_index}",
                    "title": f"Lesson {trial}-{lesson_index}",
                    "category": "Test",
                    "difficulty": "Test",
                    "lines": lines,
                }
                if rng.random() < 0.5:
                    lesson["initialFen"] = f"  fen-{trial}-{lesson_index}  "
                lessons.append(lesson)
            combined, report = build_combined_lesson.build_combined_lesson(lessons, "id", "Title")
            playable = [line for lesson in lessons for line in lesson["lines"] if line["moves"]]
            self.assertEqual(len(combined["lines"]), len(playable))
            self.assertEqual(
                report["combined_moves"],
                sum(len(line["moves"]) for line in playable),
            )
            self.assertEqual(report["source_moves"], report["combined_moves"])
            ids = [line["id"] for line in combined["lines"]]
            self.assertEqual(len(ids), len(set(ids)))
            moves = [move["id"] for line in combined["lines"] for move in line["moves"]]
            self.assertEqual(len(moves), len(set(moves)))
            for line in combined["lines"]:
                if "initialFen" in line:
                    self.assertEqual(line["initialFen"], line["initialFen"].strip())

        with self.assertRaises(SystemExit):
            build_combined_lesson.build_combined_lesson(
                [{"id": "x", "title": "X", "lines": []}], "id", "t"
            )
        with self.assertRaises(SystemExit):
            build_combined_lesson.build_combined_lesson(
                [{"id": "x", "title": "X", "lines": [{"id": "l", "moves": "bad"}]}], "id", "t"
            )
        with self.assertRaises(SystemExit):
            build_combined_lesson.build_combined_lesson(
                [{"id": "x", "title": "X", "lines": [{"id": "l", "moves": [{}]}]}], "id", "t"
            )


class OpeningBookTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.lessons = json.loads((REPO_ROOT / "apps/api/data/lessons/lessons.json").read_text(encoding="utf-8"))
        cls.book = json.loads((REPO_ROOT / "apps/api/data/book/opening-book.json").read_text(encoding="utf-8"))

    def test_board_state_fen_roundtrip_and_validation(self):
        default = build_opening_book.DEFAULT_XIANGQI_FEN
        board = build_opening_book.BoardState.from_fen(default)
        self.assertEqual(len(board.pieces), 32)
        self.assertEqual(board.to_fen("red", 1), default)
        self.assertEqual(board.piece(4, 0).kind, "general")
        self.assertEqual(board.piece(4, 0).side, "black")
        self.assertEqual(board.piece(4, 9).side, "red")
        self.assertEqual(board.piece(0, 4), None)
        for bad in ("8/9/9/9/9/9/9/9/9/9 w", "x/9/9/9/9/9/9/9/9/9 w", "9/9/9/9/9/9/9/9/9 w"):
            with self.assertRaises(ValueError):
                build_opening_book.BoardState.from_fen(bad)

        rng = random.Random(29)
        for trial in range(80):
            pieces = []
            seen = set()
            for _ in range(rng.randint(0, 32)):
                file = rng.randint(0, 8)
                rank = rng.randint(0, 9)
                if (file, rank) in seen:
                    continue
                seen.add((file, rank))
                side = rng.choice(["red", "black"])
                kind = rng.choice(sorted(build_opening_book.PIECE_KIND_TO_FEN_LETTER))
                pieces.append((file, rank, side, kind))
            state = build_opening_book.BoardState(pieces=list(pieces))
            fen = state.to_fen(rng.choice(["red", "black"]), rng.randint(1, 999))
            parsed = build_opening_book.BoardState.from_fen(fen)
            self.assertEqual(
                sorted(parsed.pieces),
                sorted(pieces),
            )
            self.assertEqual(len(parsed.pieces), len(pieces))

    def test_board_apply_matches_reference(self):
        start = build_opening_book.BoardState.from_fen(build_opening_book.DEFAULT_XIANGQI_FEN)
        rng = random.Random(3)
        state = start
        for step in range(40):
            source = rng.choice(state.pieces)
            to_file = rng.randint(0, 8)
            to_rank = rng.randint(0, 9)
            move = {
                "side": source[2],
                "from": {"file": source[0], "rank": source[1]},
                "to": {"file": to_file, "rank": to_rank},
            }
            captured = state.piece(to_file, to_rank)
            before = list(state.pieces)
            next_state = state.apply(move)
            self.assertEqual(list(state.pieces), before)
            captured_tuple = (captured.file, captured.rank, captured.side, captured.kind) if captured is not None else None
            expected_count = len(state.pieces) - (1 if captured_tuple is not None and captured_tuple != source else 0)
            self.assertEqual(len(next_state.pieces), expected_count)
            moved = next_state.piece(to_file, to_rank)
            self.assertEqual((moved.side, moved.kind), (source[2], source[3]))
            state = next_state
            if len(state.pieces) < 2:
                break
        with self.assertRaises(ValueError):
            start.apply({"side": "red", "from": {"file": 4, "rank": 4}, "to": {"file": 4, "rank": 3}})

    def test_format_notation_matches_frontend_rules(self):
        cases = [
            ("red", "cannon", (7, 7), (4, 7), "Pháo 2 bình 5"),
            ("red", "cannon", (7, 7), (7, 5), "Pháo 2 tiến 2"),
            ("red", "horse", (1, 9), (2, 7), "Mã 8 tiến 7"),
            ("red", "horse", (7, 9), (6, 7), "Mã 2 tiến 3"),
            ("black", "horse", (7, 0), (6, 2), "Mã 8 tiến 7"),
            ("black", "horse", (1, 0), (2, 2), "Mã 2 tiến 3"),
            ("black", "chariot", (0, 0), (0, 2), "Xe 1 tiến 2"),
            ("red", "chariot", (0, 9), (0, 7), "Xe 9 tiến 2"),
            ("red", "soldier", (4, 6), (4, 5), "Tốt 5 tiến 1"),
            ("black", "soldier", (4, 3), (4, 4), "Tốt 5 tiến 1"),
            ("red", "advisor", (3, 9), (4, 8), "Sĩ 6 tiến 5"),
            ("black", "elephant", (2, 0), (4, 2), "Tượng 3 tiến 5"),
            ("red", "general", (4, 9), (4, 8), "Tướng 5 tiến 1"),
        ]
        for side, kind, from_sq, to_sq, expected in cases:
            board = build_opening_book.BoardState(pieces=[(from_sq[0], from_sq[1], side, kind)])
            move = {
                "side": side,
                "from": {"file": from_sq[0], "rank": from_sq[1]},
                "to": {"file": to_sq[0], "rank": to_sq[1]},
            }
            self.assertEqual(build_opening_book.format_notation(board, move), expected)
        missing = build_opening_book.BoardState(pieces=[])
        self.assertEqual(
            build_opening_book.format_notation(
                missing, {"side": "red", "from": {"file": 0, "rank": 1}, "to": {"file": 0, "rank": 0}}
            ),
            "(0,1)→(0,0)",
        )

    def test_committed_book_is_reproduced_by_the_script(self):
        positions = build_opening_book.build_book(self.lessons, self.book["depth"])
        self.assertEqual(set(positions), set(self.book["positions"]))
        for fen, entry in positions.items():
            stored = self.book["positions"][fen]
            self.assertEqual(entry["visits"], stored["visits"])
            self.assertEqual(len(entry["moves"]), len(stored["moves"]))
            for move, stored_move in zip(entry["moves"], stored["moves"]):
                self.assertEqual(move, stored_move)
        total_edges = sum(len(entry["moves"]) for entry in positions.values())
        self.assertEqual(total_edges, self.book["stats"]["edges"])
        self.assertEqual(len(positions), self.book["stats"]["positions"])

    def test_horizontal_and_vertical_notation_invariants_in_committed_book(self):
        for fen, entry in self.book["positions"].items():
            self.assertEqual(sum(move["frequency"] for move in entry["moves"]), entry["visits"])
            for move in entry["moves"]:
                from_sq, to_sq = move["move"].split("->")
                ff, fr = (int(value) for value in from_sq.split(","))
                tf, tr = (int(value) for value in to_sq.split(","))
                if ff == tf and fr != tr:
                    self.assertNotIn(" bình ", move["notation"])
                if fr == tr and ff != tf:
                    self.assertIn(" bình ", move["notation"])

    def test_synthetic_book_depth_and_broken_lines(self):
        lessons = [
            {
                "initialFen": "",
                "lines": [
                    {
                        "moves": [
                            {"side": "red", "from": {"file": 7, "rank": 7}, "to": {"file": 4, "rank": 7}},
                            {"side": "black", "from": {"file": 7, "rank": 0}, "to": {"file": 6, "rank": 2}},
                        ]
                    },
                    {
                        "moves": [
                            {"side": "red", "from": {"file": 7, "rank": 7}, "to": {"file": 4, "rank": 7}},
                        ]
                    },
                    {
                        "moves": [
                            {"side": "red", "from": {"file": 0, "rank": 0}, "to": {"file": 0, "rank": 1}},
                        ]
                    },
                    {"moves": [{"from": {"file": 7, "rank": 7}, "to": {"file": 4, "rank": 7}}]},
                    {"moves": []},
                ],
            }
        ]
        book = build_opening_book.build_book(lessons, 1)
        self.assertEqual(len(book), 1)
        root = next(iter(book.values()))
        self.assertEqual(root["visits"], 2)
        self.assertEqual(root["moves"][0]["frequency"], 2)
        self.assertEqual(root["moves"][0]["popularity"], 1.0)
        self.assertEqual(root["moves"][0]["notation"], "Pháo 2 bình 5")
        self.assertTrue(root["moves"][0]["name"])


class MergeStagingTests(unittest.TestCase):
    def test_normalizers_and_dedup_helpers(self):
        self.assertEqual(merge_staging.normalize_title("  Khai   Cuộc  "), "khai cuộc")
        self.assertEqual(merge_staging.normalize_title(""), "")
        self.assertEqual(merge_staging.translate_title("中局 杀法"), "Trung cuộc Sát pháp")
        lesson = {
            "id": "l1",
            "title": "T",
            "slug": "old",
            "summary": "drop",
            "lines": [
                {"moves": [
                    {"id": "m1", "side": "red", "from": {"file": 1, "rank": 1}, "to": {"file": 1, "rank": 1}, "notation": "x"},
                    {"id": "m2", "side": "red", "from": {"file": 1, "rank": 1}, "to": {"file": 1, "rank": 2}, "evaluation": "y"},
                ]},
                {"moves": [{"id": "m3", "side": "black", "from": {"file": 2, "rank": 2}, "to": {"file": 2, "rank": 3}}]},
            ],
            "choice": {
                "prompt": "",
                "options": [
                    {"moveId": "m2", "label": "ok"},
                    {"moveId": "missing", "label": "bad"},
                ],
            },
        }
        cleaned = merge_staging.strip_deprecated_fields(copy.deepcopy(lesson))
        self.assertNotIn("slug", cleaned)
        self.assertNotIn("summary", cleaned)
        self.assertNotIn("notation", cleaned["lines"][0]["moves"][0])
        normalized = merge_staging.normalize_lesson_for_target(cleaned)
        self.assertEqual([move["id"] for move in normalized["lines"][0]["moves"]], ["m2"])
        self.assertEqual(len(normalized["lines"]), 1)
        self.assertEqual([option["moveId"] for option in normalized["choice"]["options"]], ["m2"])

        only_bad_options = {
            "id": "l2",
            "title": "T2",
            "lines": [{"moves": [{"id": "m1", "side": "red", "from": {"file": 0, "rank": 0}, "to": {"file": 0, "rank": 1}}]}],
            "choice": {"prompt": "", "options": [{"moveId": "nope"}]},
        }
        merge_staging.normalize_choice_options(only_bad_options)
        self.assertNotIn("choice", only_bad_options)

        md_book = {
            "id": "l3",
            "title": "T3",
            "source": {"type": "md-book"},
            "lines": [{"moves": [{"id": "m1", "side": "red", "from": {"file": 0, "rank": 0}, "to": {"file": 0, "rank": 1}}]}],
        }
        merge_staging.normalize_moves(md_book)
        self.assertEqual(md_book["lines"][0]["moves"], [])

        fp_a = merge_staging.lesson_fingerprint(lesson)
        fp_b = merge_staging.lesson_fingerprint(copy.deepcopy(lesson))
        self.assertEqual(fp_a, fp_b)
        self.assertEqual(merge_staging.lesson_fingerprint({"lines": []}), "")

    def test_merge_dry_run_and_write(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            target = tmp_path / "lessons.json"
            target.write_text(json.dumps([
                {"id": "existing", "title": "Existing", "category": "C", "difficulty": "D", "lines": []}
            ]), encoding="utf-8")
            staging = tmp_path / "staging.json"
            staging.write_text(json.dumps([
                {"id": "dup-id", "title": "Existing", "category": "C", "difficulty": "D", "lines": []},
                {"id": "new", "title": "New Lesson", "category": "K", "difficulty": "D",
                 "lines": [{"moves": [{"id": "m1", "side": "red", "from": {"file": 0, "rank": 9}, "to": {"file": 0, "rank": 8}}]}],
                 "choice": {"prompt": "", "options": [{"moveId": "m1", "label": "good"}]}},
                {"title": "Missing id", "category": "C", "difficulty": "D", "lines": []},
            ]), encoding="utf-8")
            report = merge_staging.merge_staging_files([staging], target, dry_run=True)
            self.assertEqual(report["added_count"], 1)
            self.assertEqual(report["skipped_duplicate_count"], 1)
            self.assertEqual(report["skipped_invalid_count"], 1)
            self.assertEqual(report["before_count"], 1)
            self.assertEqual(report["after_count"], 2)
            self.assertEqual(len(json.loads(target.read_text(encoding="utf-8"))), 1)

            report = merge_staging.merge_staging_files([staging], target, dry_run=False, translate_titles=True)
            self.assertEqual(report["added_count"], 1)
            written = json.loads(target.read_text(encoding="utf-8"))
            self.assertEqual(len(written), 2)
            self.assertTrue(any(item.get("id") == "new" for item in written))
            backups = list(tmp_path.glob("lessons.json.bak-*"))
            self.assertEqual(len(backups), 1)

            bad = tmp_path / "bad.json"
            bad.write_text("{}", encoding="utf-8")
            report = merge_staging.merge_staging_files([bad, tmp_path / "missing.json"], target, dry_run=True)
            self.assertEqual(report["skipped_invalid_count"], 2)


if __name__ == "__main__":
    unittest.main()
