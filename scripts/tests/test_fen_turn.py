import json
import sys
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
SCRIPTS = REPO_ROOT / "scripts"
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))

import build_opening_book as bob  # noqa: E402

DEFAULT_FEN = bob.DEFAULT_XIANGQI_FEN


def effective_fen(lesson, line, fallback=DEFAULT_FEN):
    return (
        (line.get("initialFen") or "").strip()
        or (lesson.get("initialFen") or "").strip()
        or fallback
    )


class FenTurnDataTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.lessons = json.loads((REPO_ROOT / "apps/api/data/lessons/lessons.json").read_text(encoding="utf-8"))
        cls.combined = json.loads((REPO_ROOT / "apps/api/data/lessons/combined-lesson.json").read_text(encoding="utf-8"))

    def assert_line_consistent(self, label, fen, moves):
        fields = fen.split()
        self.assertGreaterEqual(len(fields), 2, f"{label}: FEN missing fields: {fen!r}")
        turn = fields[1]
        self.assertIn(turn, {"w", "b"}, f"{label}: bad FEN turn {turn!r}")
        expected_side = "red" if turn == "w" else "black"
        self.assertEqual(
            moves[0]["side"],
            expected_side,
            f"{label}: first move is {moves[0]['side']} but FEN turn is {turn}",
        )
        board = bob.BoardState.from_fen(fen)
        for index, move in enumerate(moves):
            if index > 0:
                self.assertNotEqual(
                    move["side"],
                    moves[index - 1]["side"],
                    f"{label}: sides do not alternate at move {index + 1}",
                )
            source = board.piece(move["from"]["file"], move["from"]["rank"])
            self.assertIsNotNone(source, f"{label}: move {index + 1} has no source piece")
            self.assertEqual(
                source.side,
                move["side"],
                f"{label}: move {index + 1} side {move['side']} but source piece is {source.side}",
            )
            board = board.apply(move)

    def test_every_non_empty_lesson_line_matches_its_fen_turn_and_alternates(self):
        checked = 0
        black_first = []
        for lesson in self.lessons:
            for line in lesson.get("lines", []):
                moves = line.get("moves") or []
                if not moves:
                    continue
                checked += 1
                label = f"{lesson['id']}/{line['id']}"
                fen = effective_fen(lesson, line)
                self.assert_line_consistent(label, fen, moves)
                if moves[0]["side"] == "black":
                    black_first.append(label)
        self.assertEqual(checked, 6281 - 5450)
        # Black-first lines must also carry a black-to-move FEN now.
        self.assertGreater(len(black_first), 0)
        self.assertEqual(len(black_first), len(set(black_first)))

    def test_every_non_empty_combined_line_matches_its_fen_turn_and_alternates(self):
        for line in self.combined.get("lines", []):
            moves = line.get("moves") or []
            if not moves:
                continue
            fen = effective_fen({}, line)
            self.assert_line_consistent(f"combined/{line['id']}", fen, moves)

    def test_black_first_lines_were_checked_for_black_piece_and_alternation(self):
        # Explicit audit of the lines whose stored FEN used to say w while Black moved first.
        mismatched_before = []
        for lesson in self.lessons:
            for line in lesson.get("lines", []):
                moves = line.get("moves") or []
                if not moves:
                    continue
                fen = effective_fen(lesson, line)
                if moves[0]["side"] == "black":
                    mismatched_before.append((lesson["id"], line["id"], fen))
        for lesson_id, line_id, fen in mismatched_before:
            self.assertEqual(fen.split()[1], "b", f"{lesson_id}/{line_id} must be black to move")
        self.assertEqual(len(mismatched_before), 42)


if __name__ == "__main__":
    unittest.main()
