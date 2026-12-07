import hashlib
import io
import chess
import chess.pgn
from jsonschema import Draft202012Validator

LABELS = ["Brilliant", "Great", "Book", "Best", "Excellent", "Good", "Inaccuracy", "Mistake", "Miss", "Blunder"]
PHASES = ["opening", "middlegame", "endgame"]
SUPPORTED_ANALYSIS_VERSIONS = (5, 6, 7)


def obj(properties, optional=()):
    return {
        "type": "object",
        "properties": properties,
        "required": [key for key in properties if key not in optional],
        "additionalProperties": False,
    }


def array(items):
    return {"type": "array", "items": items}


def nullable(schema):
    return {"anyOf": [schema, {"type": "null"}]}


STRING = {"type": "string"}
NUMBER = {"type": "number"}
INTEGER = {"type": "integer"}
NONNEGATIVE_INTEGER = {"type": "integer", "minimum": 0}
LABEL = {"enum": LABELS}
PHASE = {"enum": PHASES}
SIDE_NUMBER = obj({"white": NUMBER, "black": NUMBER})
COUNTS = {"type": "object", "properties": {label: NUMBER for label in LABELS}, "additionalProperties": False}
PHASE_VALUES = obj({phase: nullable(NUMBER) for phase in PHASES})
MOVE = obj({
    "ply": INTEGER, "color": {"enum": ["w", "b"]}, "number": INTEGER,
    "san": STRING, "uci": STRING, "bestSan": STRING, "bestUci": STRING,
    "winBefore": NUMBER, "winAfter": NUMBER, "loss": NUMBER, "cpLoss": NUMBER,
    "accuracy": NUMBER, "label": LABEL, "phase": PHASE,
    "gap": nullable(NUMBER), "clockMs": nullable(NUMBER),
})
REVIEW_COMMON = {
    "schemaVersion": {"enum": SUPPORTED_ANALYSIS_VERSIONS},
    "settings": obj({
        "depth": {"type": "integer", "minimum": 1},
        "nodes": {"type": "integer", "minimum": 1},
        "hashMb": {"type": "integer", "minimum": 1},
        "engine": {"type": "string", "minLength": 1},
    }),
    "opening": STRING, "eco": STRING,
    "evals": array(obj({"cp": NUMBER, "mate": nullable(NUMBER)})),
    "lines": array(array(STRING)),
    "accuracy": SIDE_NUMBER,
    "counts": obj({"white": COUNTS, "black": COUNTS}),
    "phases": obj({"white": PHASE_VALUES, "black": PHASE_VALUES}),
    "acpl": SIDE_NUMBER, "ratingEstimate": SIDE_NUMBER,
}
REVIEW_V1 = obj({
    **REVIEW_COMMON,
    "white": STRING, "black": STRING, "result": STRING,
    "headers": {"type": "object", "additionalProperties": STRING},
    "fens": array(STRING),
    "winSeries": array(NUMBER), "moves": array(MOVE),
})
COMPACT_MOVE = obj({
    "bestUci": STRING,
    "winBefore": NUMBER, "winAfter": NUMBER, "loss": NUMBER, "cpLoss": NUMBER,
    "accuracy": NUMBER, "label": LABEL, "phase": PHASE, "gap": nullable(NUMBER),
})
REVIEW_V2 = obj({**REVIEW_COMMON, "moves": array(COMPACT_MOVE)})


def review_file(version, review):
    return obj({
        "format": {"const": "chessreview-review"},
        "version": {"const": version},
        "id": {"type": "string", "pattern": "^[0-9a-f]{16}$"},
        "pgn": {"type": "string", "minLength": 1},
        "review": review,
    })
PUZZLE = obj({
    "kind": {"const": "miss"}, "moveIndex": NONNEGATIVE_INTEGER, "fen": STRING,
    "context": nullable(obj({"fen": STRING, "uci": STRING, "san": STRING})),
    "color": {"enum": ["w", "b"]}, "solution": STRING, "solutionSan": STRING,
    "line": array(STRING), "playedUci": STRING, "playedSan": STRING,
    "label": LABEL, "loss": NUMBER, "cpLoss": NUMBER, "winBefore": NUMBER,
    "phase": PHASE, "gambit": {"type": "boolean"}, "bestWin": NUMBER, "gap": NUMBER,
}, optional=("context",))
PUZZLE_RECORD = obj({
    "id": {"type": "string", "minLength": 1, "maxLength": 500},
    "player": STRING, "gameId": {"type": "string", "pattern": "^[0-9a-f]{16}$"},
    "opponent": STRING, "date": nullable(STRING), "tactic": nullable(STRING),
    "perspective": {"enum": ["allowed", "missed", None]},
    "kind": {"enum": ["miss", "hit"]},
    "checkedWith": obj({"depth": NUMBER, "nodes": NUMBER}),
    "puzzle": nullable(PUZZLE),
    "progress": obj({
        "box": {"type": "integer", "minimum": 0, "maximum": 5},
        "due": {"type": "number", "minimum": 0},
        "attempts": NONNEGATIVE_INTEGER, "solved": NONNEGATIVE_INTEGER,
        "lastAt": nullable({"type": "integer", "minimum": 0, "maximum": 9_000_000_000_000_000}),
    }),
}, optional=("perspective", "kind"))
REVIEW_VALIDATOR = Draft202012Validator({
    "oneOf": [review_file(1, REVIEW_V1), review_file(2, REVIEW_V2)],
})
REVIEW_V1_VALIDATOR = Draft202012Validator(review_file(1, REVIEW_V1))
PUZZLE_VALIDATOR = Draft202012Validator(PUZZLE_RECORD)


def check_schema(validator, value):
    if not validator.is_valid(value):
        raise ValueError("Invalid record structure")


def compact_review_file(value):
    if not REVIEW_V1_VALIDATOR.is_valid(value):
        return value
    review = value["review"]
    derived_review_fields = {"white", "black", "result", "headers", "fens", "winSeries"}
    derived_move_fields = {"ply", "color", "number", "san", "uci", "bestSan", "clockMs"}
    compact = {
        **value,
        "version": 2,
        "review": {
            **{key: item for key, item in review.items() if key not in derived_review_fields},
            "moves": [
                {key: item for key, item in move.items() if key not in derived_move_fields}
                for move in review["moves"]
            ],
        },
    }
    return compact


def validate_review(value, key, source, user):
    check_schema(REVIEW_VALIDATOR, value)
    review = value["review"]
    settings = review["settings"]
    identifier = "|".join([
        value["pgn"].strip(), str(settings["depth"]), str(settings["nodes"]),
        str(settings["hashMb"]), settings["engine"], f"v{review['schemaVersion']}",
    ])
    if value["id"] != key or hashlib.sha256(identifier.encode()).hexdigest()[:16] != key:
        raise ValueError("Review key mismatch")
    game = chess.pgn.read_game(io.StringIO(value["pgn"]))
    compact = value["version"] == 2
    if game is None or game.errors:
        raise ValueError("Invalid PGN")
    headers = game.headers
    site = headers.get("Site", "").lower()
    if (("lichess.org" if source == "lichess" else "chess.com") not in site
            or user not in (headers.get("White", "").lower(), headers.get("Black", "").lower())
            or (not compact and (
                review["white"] != headers.get("White", "?")
                or review["black"] != headers.get("Black", "?")
                or review["result"] != headers.get("Result", "*")
                or review["headers"] != dict(headers)
            ))):
        raise ValueError("Review player or game mismatch")
    board = game.board()
    moves = list(game.mainline_moves())
    required_arrays = ("evals", "lines") if compact else ("fens", "evals", "lines", "winSeries")
    if not moves or any(len(review[field]) != len(moves) + 1 for field in required_arrays):
        raise ValueError("Incomplete analysis")
    if len(review["moves"]) != len(moves):
        raise ValueError("Incomplete analysis")
    for index, move in enumerate(moves):
        actual = review["moves"][index]
        if not compact and (
            review["fens"][index] != board.fen()
            or actual["uci"] != move.uci()
            or actual["san"] != board.san(move)
            or actual["ply"] != index + 1
            or actual["color"] != ("w" if board.turn else "b")
            or actual["number"] != board.fullmove_number
        ):
            raise ValueError("Review moves do not match PGN")
        board.push(move)
    if not compact and review["fens"][-1] != board.fen():
        raise ValueError("Review positions do not match PGN")


def validate_puzzle(value, key, user, review_file):
    check_schema(PUZZLE_VALIDATOR, value)
    if value["id"] != key or value["player"] != user or not key.startswith(f"{user}|"):
        raise ValueError("Puzzle key or player mismatch")
    if value["gameId"] != review_file["id"]:
        raise ValueError("Puzzle review mismatch")
    review = review_file["review"]
    if review_file["version"] == 2:
        game = chess.pgn.read_game(io.StringIO(review_file["pgn"]))
        if game is None or game.errors:
            raise ValueError("Invalid PGN")
        board = game.board()
        positions = []
        fens = []
        colors = []
        for move in game.mainline_moves():
            fens.append(board.fen())
            positions.append(f"{user}|{' '.join(board.fen().split(' ')[:4])}")
            colors.append("w" if board.turn else "b")
            board.push(move)
    else:
        fens = review["fens"][:-1]
        positions = [f"{user}|{' '.join(fen.split(' ')[:4])}" for fen in fens]
        colors = [move["color"] for move in review["moves"]]
    if key not in positions:
        raise ValueError("Puzzle position does not belong to review")
    puzzle = value["puzzle"]
    if puzzle is not None:
        index = puzzle["moveIndex"]
        if (index >= len(review["moves"])
                or puzzle["fen"] != fens[index]
                or puzzle["color"] != colors[index]
                or key != positions[index]):
            raise ValueError("Puzzle position does not match review")
        board = chess.Board(puzzle["fen"])
        try:
            solution = chess.Move.from_uci(puzzle["solution"])
        except ValueError as error:
            raise ValueError("Invalid puzzle solution") from error
        if solution not in board.legal_moves or board.san(solution) != puzzle["solutionSan"]:
            raise ValueError("Invalid puzzle solution")
