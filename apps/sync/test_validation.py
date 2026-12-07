import copy
import hashlib
import json
import os
from pathlib import Path
import re
import threading
import unittest
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
from unittest.mock import MagicMock, patch

import chess

os.environ.setdefault("ALLOWED_ORIGINS", "http://localhost:5173")

from server import Handler
from validation import compact_review_file, validate_puzzle, validate_review


def review_fixture():
    pgn = '[Site "https://lichess.org/example"]\n[White "Alice"]\n[Black "Bob"]\n[Result "*"]\n\n1. e4 e5 *'
    settings = {"depth": 14, "nodes": 400000, "hashMb": 16, "engine": "test-engine"}
    key = hashlib.sha256(f"{pgn}|14|400000|16|test-engine|v5".encode()).hexdigest()[:16]
    board = chess.Board()
    fens = [board.fen()]
    moves = []
    for san in ("e4", "e5"):
        move = board.parse_san(san)
        moves.append({
            "ply": len(moves) + 1, "color": "w" if board.turn else "b",
            "number": board.fullmove_number, "san": san, "uci": move.uci(),
            "bestSan": san, "bestUci": move.uci(), "winBefore": 50, "winAfter": 50,
            "loss": 0, "cpLoss": 0, "accuracy": 100, "label": "Best",
            "phase": "opening", "gap": None, "clockMs": None,
        })
        board.push(move)
        fens.append(board.fen())
    return {
        "format": "chessreview-review", "version": 1, "id": key, "pgn": pgn,
        "review": {
            "schemaVersion": 5, "settings": settings, "white": "Alice", "black": "Bob", "result": "*",
            "headers": {
                "Event": "?", "Site": "https://lichess.org/example", "Date": "????.??.??", "Round": "?",
                "White": "Alice", "Black": "Bob", "Result": "*",
            },
            "opening": "", "eco": "", "fens": fens,
            "evals": [{"cp": 0, "mate": None} for _ in fens],
            "lines": [[], [], []], "winSeries": [50, 50, 50], "moves": moves,
            "accuracy": {"white": 100, "black": 100}, "counts": {"white": {"Best": 1}, "black": {"Best": 1}},
            "phases": {
                "white": {"opening": 100, "middlegame": None, "endgame": None},
                "black": {"opening": 100, "middlegame": None, "endgame": None},
            },
            "acpl": {"white": 0, "black": 0}, "ratingEstimate": {"white": 1000, "black": 1000},
        },
    }


def puzzle_fixture(review):
    fen = review["review"]["fens"][0]
    return {
        "id": "alice|" + " ".join(fen.split(" ")[:4]),
        "player": "alice", "gameId": review["id"], "opponent": "Bob",
        "date": None, "tactic": None, "checkedWith": {"depth": 18, "nodes": 3000000},
        "puzzle": {
            "kind": "miss", "moveIndex": 0, "fen": fen, "context": None, "color": "w",
            "solution": "e2e4", "solutionSan": "e4", "line": ["e2e4"], "playedUci": "d2d4",
            "playedSan": "d4", "label": "Blunder", "loss": 25, "cpLoss": 150,
            "winBefore": 50, "phase": "opening", "gambit": False, "bestWin": 60, "gap": 20,
        },
        "progress": {"box": 0, "due": 0, "attempts": 0, "solved": 0, "lastAt": None},
    }


class ValidationTests(unittest.TestCase):
    def test_current_and_older_analysis_versions_use_their_own_keys(self):
        rules = (Path(__file__).resolve().parents[2] / "packages" / "core" / "src" / "rules.ts").read_text()
        current = int(re.search(r"export const ANALYSIS_VERSION = (\d+)", rules).group(1))
        for version in (5, current):
            review = review_fixture()
            review["review"]["schemaVersion"] = version
            review["id"] = hashlib.sha256(
                f'{review["pgn"]}|14|400000|16|test-engine|v{version}'.encode()
            ).hexdigest()[:16]
            with self.subTest(version=version):
                validate_review(review, review["id"], "lichess", "alice")
                validate_review(compact_review_file(review), review["id"], "lichess", "alice")
                wrong_key = copy.deepcopy(review)
                wrong_key["review"]["schemaVersion"] = 6 if version != 6 else 5
                with self.assertRaises(ValueError):
                    validate_review(wrong_key, wrong_key["id"], "lichess", "alice")

        review["review"]["schemaVersion"] = current + 1
        with self.assertRaises(ValueError):
            validate_review(review, review["id"], "lichess", "alice")

    def test_complete_review_and_puzzle_are_accepted(self):
        review = review_fixture()
        puzzle = puzzle_fixture(review)
        validate_review(review, review["id"], "lichess", "alice")
        validate_puzzle(puzzle, puzzle["id"], "alice", review)
        compact = compact_review_file(review)
        validate_review(compact, compact["id"], "lichess", "alice")
        validate_puzzle(puzzle, puzzle["id"], "alice", compact)
        self.assertLess(len(json.dumps(compact)), len(json.dumps(review)))
        self.assertEqual(compact_review_file(compact), compact)
        puzzle["puzzle"] = None
        validate_puzzle(puzzle, puzzle["id"], "alice", review)
        validate_puzzle(puzzle, puzzle["id"], "alice", compact)

    def test_incomplete_or_wrong_review_is_rejected(self):
        original = review_fixture()
        cases = []
        missing_evals = copy.deepcopy(original)
        missing_evals["review"]["evals"].pop()
        cases.append(missing_evals)
        missing_field = copy.deepcopy(original)
        del missing_field["review"]["lines"]
        cases.append(missing_field)
        wrong_position = copy.deepcopy(original)
        wrong_position["review"]["fens"][1] = wrong_position["review"]["fens"][0]
        cases.append(wrong_position)
        wrong_move = copy.deepcopy(original)
        wrong_move["review"]["moves"][0]["uci"] = "d2d4"
        cases.append(wrong_move)
        wrong_id = copy.deepcopy(original)
        wrong_id["id"] = "0000000000000000"
        cases.append(wrong_id)
        extra_data = copy.deepcopy(original)
        extra_data["review"]["unrelated"] = "not a review"
        cases.append(extra_data)
        for value in cases:
            with self.subTest(value=value), self.assertRaises(ValueError):
                validate_review(value, value["id"], "lichess", "alice")
        with self.assertRaises(ValueError):
            validate_review(original, original["id"], "lichess", "mallory")

    def test_puzzle_must_match_review_and_have_legal_solution(self):
        review = review_fixture()
        for field, value in (("moveIndex", 1), ("color", "b"), ("solution", "e2e5")):
            puzzle = puzzle_fixture(review)
            puzzle["puzzle"][field] = value
            with self.subTest(field=field), self.assertRaises(ValueError):
                validate_puzzle(puzzle, puzzle["id"], "alice", review)
        puzzle = puzzle_fixture(review)
        puzzle["id"] = "alice|not-a-position"
        with self.assertRaises(ValueError):
            validate_puzzle(puzzle, puzzle["id"], "alice", review)


class HandlerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.http = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        cls.thread = threading.Thread(target=cls.http.serve_forever)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.http.shutdown()
        cls.http.server_close()
        cls.thread.join()

    def put(self, data, db, raw=False):
        body = data if raw else json.dumps(data)
        with patch("server.connect", return_value=db):
            connection = HTTPConnection("127.0.0.1", self.http.server_port, timeout=5)
            try:
                connection.request("PUT", "/v1/records", body, {"Content-Type": "application/json"})
                response = connection.getresponse()
                response.read()
                return response.status
            finally:
                connection.close()

    def get(self, query, db, path="/v1/records"):
        with patch("server.connect", return_value=db):
            connection = HTTPConnection("127.0.0.1", self.http.server_port, timeout=5)
            try:
                connection.request("GET", f"{path}?{query}")
                response = connection.getresponse()
                body = json.loads(response.read())
                return response.status, body
            finally:
                connection.close()

    def options(self, origin):
        connection = HTTPConnection("127.0.0.1", self.http.server_port, timeout=5)
        try:
            connection.request("OPTIONS", "/v1/records", headers={"Origin": origin})
            response = connection.getresponse()
            return response.status, response.getheader("Access-Control-Allow-Origin")
        finally:
            connection.close()

    def test_only_canonical_web_origin_is_allowed_for_public_sync(self):
        allowed_origins = {
            "https://chess-review.xyz",
            "https://chess-review-cjo.pages.dev",
        }
        with patch("server.ORIGINS", allowed_origins):
            self.assertEqual(self.options("https://chess-review.xyz"), (200, "https://chess-review.xyz"))
            self.assertEqual(self.options("https://chess-review-cjo.pages.dev"), (403, None))

    def test_compact_responses_are_opt_in_for_old_client_compatibility(self):
        review = review_fixture()
        db = MagicMock()
        db.__enter__.return_value = db
        db.execute.return_value.fetchall.return_value = [("review", review["id"], review)]

        status, compact = self.get("source=lichess&user=alice&after=&format=2", db)
        self.assertEqual(status, 200)
        self.assertEqual(compact["items"][0]["value"]["version"], 2)

        status, legacy = self.get("source=lichess&user=alice&after=", db)
        self.assertEqual(status, 200)
        self.assertEqual(legacy["items"][0]["value"]["version"], 1)

    def test_review_index_returns_only_game_identity_and_version(self):
        review = review_fixture()
        db = MagicMock()
        db.__enter__.return_value = db
        db.execute.return_value.fetchall.return_value = [(review["pgn"], 5)]
        status, body = self.get("source=lichess&user=alice", db, "/v1/review-index")
        self.assertEqual(status, 200)
        self.assertEqual(body, {"items": [{"pgn": review["pgn"], "schemaVersion": 5}]})
        self.assertEqual(db.execute.call_args.args[1], ("lichess", "alice"))

    def test_only_complete_reviews_and_puzzles_with_existing_review_are_inserted(self):
        review = review_fixture()
        puzzle = puzzle_fixture(review)
        db = MagicMock()
        db.__enter__.return_value = db
        db.execute.return_value.fetchone.return_value = None
        def record(kind, value):
            return {"source": "lichess", "user": "alice", "kind": kind, "key": value["id"], "value": value}

        self.assertEqual(self.put(record("puzzle", puzzle), db), 400)
        self.assertFalse(any("INSERT INTO" in call.args[0] for call in db.execute.call_args_list))
        db.reset_mock()
        self.assertEqual(self.put(record("review", review), db), 200)
        self.assertTrue(any("INSERT INTO" in call.args[0] for call in db.execute.call_args_list))
        db.reset_mock()
        db.execute.return_value.fetchone.return_value = (review,)
        self.assertEqual(self.put(record("puzzle", puzzle), db), 200)
        self.assertTrue(any("INSERT INTO" in call.args[0] for call in db.execute.call_args_list))
        db.reset_mock()
        invalid = copy.deepcopy(review)
        del invalid["review"]["evals"]
        self.assertEqual(self.put(record("review", invalid), db), 400)
        self.assertFalse(any("INSERT INTO" in call.args[0] for call in db.execute.call_args_list))
        self.assertEqual(self.put('{"value": NaN}', db, raw=True), 400)
        self.assertEqual(self.put('{"value": 1e999}', db, raw=True), 400)
        self.assertEqual(self.put('{"value": "\\u0000"}', db, raw=True), 400)

    def test_lower_or_equal_review_does_not_replace_deeper_review(self):
        review = review_fixture()
        db = MagicMock()
        db.__enter__.return_value = db
        existing = copy.deepcopy(review)
        existing["review"]["settings"]["depth"] = 20
        existing["review"]["settings"]["nodes"] = 6000000
        db.execute.return_value.fetchone.return_value = (existing,)
        record = {"source": "lichess", "user": "alice", "kind": "review", "key": review["id"], "value": review}
        self.assertEqual(self.put(record, db), 200)
        self.assertTrue(any("pg_advisory_xact_lock" in call.args[0] for call in db.execute.call_args_list))
        self.assertFalse(any("INSERT INTO" in call.args[0] for call in db.execute.call_args_list))
        db.reset_mock()
        db.execute.return_value.fetchone.return_value = (review,)
        self.assertEqual(self.put(record, db), 200)
        self.assertFalse(any("INSERT INTO" in call.args[0] for call in db.execute.call_args_list))
        db.reset_mock()
        deeper = copy.deepcopy(review)
        deeper["review"]["settings"]["depth"] = 20
        deeper["review"]["settings"]["nodes"] = 6000000
        deeper["id"] = hashlib.sha256(
            f'{deeper["pgn"]}|20|6000000|16|test-engine|v5'.encode()
        ).hexdigest()[:16]
        db.execute.return_value.fetchone.return_value = (review,)
        self.assertEqual(self.put({**record, "key": deeper["id"], "value": deeper}, db), 200)
        self.assertTrue(any("INSERT INTO" in call.args[0] for call in db.execute.call_args_list))


if __name__ == "__main__":
    unittest.main()
