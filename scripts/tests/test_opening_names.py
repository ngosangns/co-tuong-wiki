import json
import sys
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
SCRIPTS = REPO_ROOT / "scripts"
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))

import build_opening_book as bob  # noqa: E402

STANDARD_FEN = bob.DEFAULT_XIANGQI_FEN
FILES = "abcdefghi"


def square_to_board(square):
    return FILES.index(square[0]), 9 - int(square[1])


def uci_to_board_move(uci, side):
    from_file, from_rank = square_to_board(uci[:2])
    to_file, to_rank = square_to_board(uci[2:4])
    return {
        "side": side,
        "from": {"file": from_file, "rank": from_rank},
        "to": {"file": to_file, "rank": to_rank},
    }


def between_squares(from_file, from_rank, to_file, to_rank):
    squares = []
    if from_file == to_file:
        step = 1 if to_rank > from_rank else -1
        for rank in range(from_rank + step, to_rank, step):
            squares.append((from_file, rank))
    elif from_rank == to_rank:
        step = 1 if to_file > from_file else -1
        for file in range(from_file + step, to_file, step):
            squares.append((file, from_rank))
    return squares


def is_legal_move(board, side, uci):
    if len(uci) != 4:
        return False
    from_file, from_rank = square_to_board(uci[:2])
    to_file, to_rank = square_to_board(uci[2:4])
    source = board.piece(from_file, from_rank)
    target = board.piece(to_file, to_rank)
    if source is None or source.side != side:
        return False
    if target is not None and target.side == side:
        return False
    if from_file == to_file and from_rank == to_rank:
        return False
    df = to_file - from_file
    dr = to_rank - from_rank
    kind = source.kind
    if kind == "cannon":
        if from_file != to_file and from_rank != to_rank:
            return False
        between = between_squares(from_file, from_rank, to_file, to_rank)
        pieces_between = sum(1 for square in between if board.piece(*square) is not None)
        return pieces_between == (1 if target is not None else 0)
    if kind == "horse":
        if (abs(df), abs(dr)) not in ((1, 2), (2, 1)):
            return False
        if abs(df) == 2:
            leg = (from_file + df // 2, from_rank)
        else:
            leg = (from_file, from_rank + dr // 2)
        return board.piece(*leg) is None
    if kind == "elephant":
        if abs(df) != 2 or abs(dr) != 2:
            return False
        if board.piece(from_file + df // 2, from_rank + dr // 2) is not None:
            return False
        if side == "red" and to_rank < 5:
            return False
        if side == "black" and to_rank > 4:
            return False
        return True
    if kind == "soldier":
        forward = -1 if side == "red" else 1
        if from_file == to_file and dr == forward:
            return True
        crossed = from_rank <= 4 if side == "red" else from_rank >= 5
        return crossed and from_rank == to_rank and abs(df) == 1
    return False


def horse_attacks(board, from_square, target_square):
    from_file, from_rank = square_to_board(from_square)
    to_file, to_rank = square_to_board(target_square)
    df = to_file - from_file
    dr = to_rank - from_rank
    if (abs(df), abs(dr)) not in ((1, 2), (2, 1)):
        return False
    if abs(df) == 2:
        leg = (from_file + df // 2, from_rank)
    else:
        leg = (from_file, from_rank + dr // 2)
    return board.piece(*leg) is None


EXPECTED_NAMES = {
    ("h2e2",): "Pháo đầu",
    ("b2e2",): "Pháo đầu",
    ("h0g2",): "Khởi mã",
    ("b0c2",): "Khởi mã",
    ("g0e2",): "Phi tượng",
    ("c0e2",): "Phi tượng",
    ("c3c4",): "Tiên nhân chỉ lộ",
    ("g3g4",): "Tiên nhân chỉ lộ",
    ("h2e2", "b9c7"): "Bình phong mã",
    ("h2e2", "h9g7"): "Bình phong mã",
    ("b2e2", "b9c7"): "Bình phong mã",
    ("b2e2", "h9g7"): "Bình phong mã",
    ("h2e2", "h7e7"): "Thuận pháo",
    ("h2e2", "b7e7"): "Nghịch pháo",
    ("b2e2", "b7e7"): "Thuận pháo",
    ("b2e2", "h7e7"): "Nghịch pháo",
}


class OpeningNamesTableTests(unittest.TestCase):
    def test_table_has_only_the_certain_names_and_exact_sequences(self):
        self.assertEqual(dict(bob.OPENING_NAMES), EXPECTED_NAMES)

    def test_every_key_is_a_legal_move_sequence_from_the_standard_start(self):
        for sequence in bob.OPENING_NAMES:
            board = bob.BoardState.from_fen(STANDARD_FEN)
            for index, uci in enumerate(sequence):
                side = "red" if index % 2 == 0 else "black"
                self.assertTrue(
                    is_legal_move(board, side, uci),
                    f"{sequence}: {uci} is not a legal {side} move",
                )
                board = board.apply(uci_to_board_move(uci, side))

    def test_each_name_belongs_to_its_moves(self):
        for sequence, name in bob.OPENING_NAMES.items():
            board = bob.BoardState.from_fen(STANDARD_FEN)
            sides = ("red", "black")
            for index, uci in enumerate(sequence):
                side = sides[index % 2]
                last_piece = board.piece(*square_to_board(uci[:2]))
                last_move = uci_to_board_move(uci, side)
                board = board.apply(last_move)
            self.assertIsNotNone(last_piece)
            last_uci = sequence[-1]
            from_square = last_uci[:2]
            to_square = last_uci[2:4]
            if name == "Pháo đầu":
                self.assertEqual(len(sequence), 1)
                self.assertEqual(last_piece.kind, "cannon")
                self.assertIn(from_square, {"h2", "b2"})
                self.assertEqual(to_square, "e2")
            elif name == "Khởi mã":
                self.assertEqual(len(sequence), 1)
                self.assertEqual(last_piece.kind, "horse")
                self.assertIn(from_square, {"h0", "b0"})
                self.assertIn(to_square, {"g2", "c2"})
            elif name == "Phi tượng":
                self.assertEqual(len(sequence), 1)
                self.assertEqual(last_piece.kind, "elephant")
                self.assertIn(from_square, {"g0", "c0"})
                self.assertEqual(to_square, "e2")
            elif name == "Tiên nhân chỉ lộ":
                self.assertEqual(len(sequence), 1)
                self.assertEqual(last_piece.kind, "soldier")
                self.assertIn(from_square, {"c3", "g3"})
                self.assertIn(to_square, {"c4", "g4"})
            elif name == "Bình phong mã":
                self.assertIn(sequence[0], {"h2e2", "b2e2"})
                self.assertEqual(last_piece.side, "black")
                self.assertEqual(last_piece.kind, "horse")
                self.assertIn(from_square, {"b9", "h9"})
                self.assertIn(to_square, {"c7", "g7"})
                # The moved horse protects Black's centre pawn on e6.
                self.assertTrue(horse_attacks(board, to_square, "e6"))
            elif name in {"Thuận pháo", "Nghịch pháo"}:
                self.assertIn(sequence[0], {"h2e2", "b2e2"})
                self.assertEqual(last_piece.side, "black")
                self.assertEqual(last_piece.kind, "cannon")
                self.assertIn(from_square, {"b7", "h7"})
                self.assertEqual(to_square, "e7")
                same_side = from_square[0] == sequence[0][0]
                self.assertEqual(same_side, name == "Thuận pháo")
            else:
                self.fail(f"unexpected name {name!r}")

    def test_both_black_horse_moves_protect_the_centre_pawn(self):
        for first_move in ("h2e2", "b2e2"):
            for horse_move in ("b9c7", "h9g7"):
                board = bob.BoardState.from_fen(STANDARD_FEN)
                board = board.apply(uci_to_board_move(first_move, "red"))
                board = board.apply(uci_to_board_move(horse_move, "black"))
                self.assertTrue(horse_attacks(board, horse_move[2:4], "e6"))


def make_move(uci, side):
    return uci_to_board_move(uci, side)


class OpeningNamesBookTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.lessons = json.loads((REPO_ROOT / "apps/api/data/lessons/lessons.json").read_text(encoding="utf-8"))
        cls.book = json.loads((REPO_ROOT / "apps/api/data/book/opening-book.json").read_text(encoding="utf-8"))

    def test_standard_lines_get_names_and_custom_positions_never_do(self):
        standard_moves = [
            make_move("h2e2", "red"),
            make_move("h9g7", "black"),
            make_move("h0g2", "red"),
        ]
        custom_clock_fen = STANDARD_FEN.rsplit(" ", 1)[0] + " 9"
        lesson = {
            "id": "standard",
            "title": "Standard",
            "lines": [{"id": "std", "title": "Std", "moves": standard_moves}],
        }
        custom_clock = {
            "id": "custom-clock",
            "title": "Custom clock",
            "initialFen": custom_clock_fen,
            "lines": [{"id": "c1", "title": "C1", "moves": standard_moves[:2]}],
        }
        book_standard = bob.build_book([lesson], 8)
        root = book_standard[STANDARD_FEN]
        first = next(move for move in root["moves"] if move["move"] == "7,7->4,7")
        self.assertEqual(first["name"], "Pháo đầu")
        after_cannon_fen = bob.BoardState.from_fen(STANDARD_FEN).apply(make_move("h2e2", "red")).to_fen("black", 1)
        reply = next(position for position in book_standard.values() if position is not root)
        second = next(move for move in reply["moves"] if move["move"] == "7,0->6,2")
        self.assertEqual(second["name"], "Bình phong mã")
        self.assertIn(after_cannon_fen, book_standard)

        book_custom = bob.build_book([custom_clock], 8)
        self.assertTrue(all(move["name"] == "" for position in book_custom.values() for move in position["moves"]))

        # A custom position after red's central cannon must not get the standard reply name.
        custom_position = {
            "id": "custom-position",
            "title": "Custom position",
            "initialFen": after_cannon_fen,
            "lines": [
                {
                    "id": "c2",
                    "title": "C2",
                    "moves": [make_move("h9g7", "black")],
                }
            ],
        }
        book_custom_position = bob.build_book([custom_position], 8)
        for position in book_custom_position.values():
            for move in position["moves"]:
                self.assertEqual(move["name"], "")

    def test_names_require_the_exact_prefix_from_the_standard_start(self):
        moves = [
            make_move("a0a1", "red"),
            make_move("h9g7", "black"),
            make_move("h0g2", "red"),
        ]
        lesson = {"id": "odd", "title": "Odd", "lines": [{"id": "l", "title": "L", "moves": moves}]}
        book = bob.build_book([lesson], 8)
        for position in book.values():
            for move in position["moves"]:
                self.assertEqual(move["name"], "")

    def test_committed_book_uses_only_allowed_names_on_allowed_edges(self):
        allowed_names = set(EXPECTED_NAMES.values())
        # Compute the exact expected named edges by replaying the table.
        expected_edges = {}
        for sequence, name in EXPECTED_NAMES.items():
            board = bob.BoardState.from_fen(STANDARD_FEN)
            for index, uci in enumerate(sequence):
                side = "red" if index % 2 == 0 else "black"
                parent_fen = board.to_fen(side, (index // 2) + 1)
                move = uci_to_board_move(uci, side)
                from_file = move["from"]["file"]
                from_rank = move["from"]["rank"]
                to_file = move["to"]["file"]
                to_rank = move["to"]["rank"]
                move_key = f"{from_file},{from_rank}->{to_file},{to_rank}"
                expected_edges[(parent_fen, move_key)] = EXPECTED_NAMES[sequence[: index + 1]]
                board = board.apply(move)
        named_edges = {}
        for position_fen, entry in self.book["positions"].items():
            for move in entry["moves"]:
                if not move["name"]:
                    continue
                self.assertIn(move["name"], allowed_names)
                key = (position_fen, move["move"])
                named_edges[key] = move["name"]
                self.assertIn(key, expected_edges)
                self.assertEqual(move["name"], expected_edges[key])
        # Every named edge in the catalog book is one of the certain table edges;
        # not every table move has to occur in the curated lesson catalog.
        self.assertGreater(len(named_edges), 0)
        self.assertLessEqual(set(named_edges), set(expected_edges))

    def test_committed_book_non_name_fields_stay_consistent_with_lessons(self):
        positions = bob.build_book(self.lessons, self.book["depth"])
        self.assertEqual(set(positions), set(self.book["positions"]))
        for fen, entry in positions.items():
            self.assertEqual(entry["visits"], self.book["positions"][fen]["visits"])
            self.assertEqual(
                [{key: value for key, value in move.items() if key != "name"} for move in entry["moves"]],
                [
                    {key: value for key, value in move.items() if key != "name"}
                    for move in self.book["positions"][fen]["moves"]
                ],
            )


if __name__ == "__main__":
    unittest.main()
