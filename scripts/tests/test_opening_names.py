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


# Real standard-start sequences in the curated catalog that complete both Black
# horses on c7 and g7 after Red's central cannon while Black made only horse and
# pawn moves (no cannon), in the first 8 plies.
BOTH_HORSE_SEQUENCES = [
    ("h2e2", "h9g7", "h0g2", "b9c7"),
    ("b2e2", "b9c7", "b0c2", "h9g7"),
    ("h2e2", "b9c7", "h0g2", "h9g7"),
    ("h2e2", "b9c7", "c3c4", "g6g5", "h0g2", "h9g7"),
    ("h2e2", "b9c7", "c3c4", "g6g5", "b2c2", "h9g7"),
    ("h2e2", "b9c7", "h0g2", "g6g5", "c3c4", "h9g7"),
]

EXPECTED_NAMES = {
    ("h2e2",): "Pháo đầu",
    ("b2e2",): "Pháo đầu",
    ("h0g2",): "Khởi mã",
    ("b0c2",): "Khởi mã",
    ("g0e2",): "Phi tượng",
    ("c0e2",): "Phi tượng",
    ("c3c4",): "Tiên nhân chỉ lộ",
    ("g3g4",): "Tiên nhân chỉ lộ",
    ("h2e2", "h7e7"): "Thuận pháo",
    ("h2e2", "b7e7"): "Nghịch pháo",
    ("b2e2", "b7e7"): "Thuận pháo",
    ("b2e2", "h7e7"): "Nghịch pháo",
    **{sequence: "Bình phong mã" for sequence in BOTH_HORSE_SEQUENCES},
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
            boards_before = []
            pieces_before = []
            for index, uci in enumerate(sequence):
                side = sides[index % 2]
                boards_before.append(board)
                last_piece = board.piece(*square_to_board(uci[:2]))
                last_move = uci_to_board_move(uci, side)
                pieces_before.append(last_piece)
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
                self.assertNotIn((sequence[0], sequence[1]), bob.OPENING_NAMES)
                # Through this move Black only moved horses and soldiers (no cannon).
                for index in range(0, len(sequence), 2):
                    self.assertIsNotNone(pieces_before[index + 1])
                    self.assertIn(pieces_before[index + 1].kind, {"horse", "soldier"})
                # One horse was already on c7/g7 before the move; this move completes both.
                before_board = boards_before[-1]
                def black_horse_at(sq):
                    piece = before_board.piece(*square_to_board(sq))
                    return piece is not None and piece.side == "black" and piece.kind == "horse"
                before_set = {sq for sq in ("c7", "g7") if black_horse_at(sq)}
                self.assertEqual(len(before_set), 1, sequence)
                self.assertNotIn(to_square, before_set)
                after_pieces = {
                    sq: board.piece(*square_to_board(sq))
                    for sq in ("c7", "g7")
                }
                for piece in after_pieces.values():
                    self.assertIsNotNone(piece)
                    self.assertEqual((piece.side, piece.kind), ("black", "horse"))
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

    def test_four_one_horse_entries_are_removed(self):
        for first_move in ("h2e2", "b2e2"):
            for horse_move in ("b9c7", "h9g7"):
                self.assertNotIn((first_move, horse_move), bob.OPENING_NAMES)

    def test_both_black_horse_moves_protect_the_centre_pawn(self):
        for first_move in ("h2e2", "b2e2"):
            for horse_move in ("b9c7", "h9g7"):
                board = bob.BoardState.from_fen(STANDARD_FEN)
                board = board.apply(uci_to_board_move(first_move, "red"))
                board = board.apply(uci_to_board_move(horse_move, "black"))
                self.assertTrue(horse_attacks(board, horse_move[2:4], "e6"))

    def test_every_both_horse_sequence_is_a_real_qualified_sequence(self):
        # Every table entry for Bình phong mã has a first-move central cannon,
        # an even length ending with Black, and completes both horses on c7/g7.
        bpm = [sequence for sequence, name in EXPECTED_NAMES.items() if name == "Bình phong mã"]
        self.assertEqual(sorted(bpm), sorted(BOTH_HORSE_SEQUENCES))
        for sequence in bpm:
            self.assertIn(sequence[0], {"h2e2", "b2e2"})
            self.assertEqual(len(sequence) % 2, 0)
            board = bob.BoardState.from_fen(STANDARD_FEN)
            for index, uci in enumerate(sequence):
                side = "red" if index % 2 == 0 else "black"
                if side == "black":
                    source = board.piece(*square_to_board(uci[:2]))
                    self.assertIsNotNone(source)
                    self.assertIn(source.kind, {"horse", "soldier"})
                board = board.apply(uci_to_board_move(uci, side))
            for sq in ("c7", "g7"):
                piece = board.piece(*square_to_board(sq))
                self.assertIsNotNone(piece)
                self.assertEqual((piece.side, piece.kind), ("black", "horse"))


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
        # One horse alone is not certain enough to be called Bình phong mã.
        self.assertEqual(second["name"], "")
        self.assertIn(after_cannon_fen, book_standard)

        # The black move that completes both horses on c7 and g7 gets the name.
        long_lesson = {
            "id": "standard-long",
            "title": "Standard long",
            "lines": [
                {
                    "id": "std-long",
                    "title": "Std long",
                    "moves": [
                        make_move("h2e2", "red"),
                        make_move("h9g7", "black"),
                        make_move("h0g2", "red"),
                        make_move("b9c7", "black"),
                    ],
                }
            ],
        }
        book_long = bob.build_book([long_lesson], 8)
        named = [
            (fen, move)
            for fen, entry in book_long.items()
            for move in entry["moves"]
            if move["name"] == "Bình phong mã"
        ]
        self.assertEqual(len(named), 1)
        self.assertEqual(named[0][1]["move"], "1,0->2,2")

        # A line where Red did not start with a central cannon never gets the name.
        other_opening = {
            "id": "other-opening",
            "title": "Other opening",
            "lines": [
                {
                    "id": "other",
                    "title": "Other",
                    "moves": [
                        make_move("a0a1", "red"),
                        make_move("b9c7", "black"),
                        make_move("h0g2", "red"),
                        make_move("h9g7", "black"),
                    ],
                }
            ],
        }
        book_other = bob.build_book([other_opening], 8)
        for position in book_other.values():
            for move in position["moves"]:
                self.assertEqual(move["name"], "")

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
        for sequence in EXPECTED_NAMES:
            board = bob.BoardState.from_fen(STANDARD_FEN)
            for index, uci in enumerate(sequence):
                side = "red" if index % 2 == 0 else "black"
                prefix = sequence[: index + 1]
                parent_fen = board.to_fen(side, (index // 2) + 1)
                move = uci_to_board_move(uci, side)
                from_file = move["from"]["file"]
                from_rank = move["from"]["rank"]
                to_file = move["to"]["file"]
                to_rank = move["to"]["rank"]
                move_key = f"{from_file},{from_rank}->{to_file},{to_rank}"
                if prefix in EXPECTED_NAMES:
                    expected_edges[(parent_fen, move_key)] = EXPECTED_NAMES[prefix]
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

    def test_committed_book_binh_phong_ma_edges_only_complete_both_horses(self):
        count = 0
        for position_fen, entry in self.book["positions"].items():
            side = "red" if position_fen.split()[1] == "w" else "black"
            board = bob.BoardState.from_fen(position_fen)
            for move in entry["moves"]:
                if move["name"] != "Bình phong mã":
                    continue
                count += 1
                self.assertEqual(side, "black", position_fen)
                from_part, to_part = move["move"].split("->")
                from_file, from_rank = (int(value) for value in from_part.split(","))
                to_file, to_rank = (int(value) for value in to_part.split(","))
                source = board.piece(from_file, from_rank)
                self.assertIsNotNone(source)
                self.assertEqual((source.side, source.kind), ("black", "horse"))
                def black_horse_on(sq):
                    piece = board.piece(*square_to_board(sq))
                    return piece is not None and piece.side == "black" and piece.kind == "horse"
                before = {sq for sq in ("c7", "g7") if black_horse_on(sq)}
                self.assertEqual(len(before), 1, (position_fen, move))
                after = board.apply({
                    "side": "black",
                    "from": {"file": from_file, "rank": from_rank},
                    "to": {"file": to_file, "rank": to_rank},
                })
                for sq in ("c7", "g7"):
                    piece = after.piece(*square_to_board(sq))
                    self.assertIsNotNone(piece, (position_fen, move, sq))
                    self.assertEqual((piece.side, piece.kind), ("black", "horse"))
        # Six qualifying sequences in the catalog transpose to five distinct
        # (position, move) edges (two sequences reach the same final edge).
        self.assertEqual(count, 5)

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
