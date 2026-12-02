import json
import hashlib
import logging
import math
import os
import re
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

import psycopg
from psycopg.types.json import Jsonb
from validation import compact_review_file, validate_puzzle, validate_review

MAX_BODY = 1_000_000
PAGE_SIZE = 20
ORIGINS = set(os.environ["ALLOWED_ORIGINS"].split(","))
BLOCKED_ORIGINS = {"https://chess-review-cjo.pages.dev"}
USERNAME = re.compile(r"^[a-z0-9_-]{1,30}$")


def finite_float(value):
    number = float(value)
    if not math.isfinite(number):
        raise ValueError("Non-finite number")
    return number


def invalid_constant(value):
    raise ValueError(f"Invalid JSON constant: {value}")


def check_json_values(value):
    if isinstance(value, str):
        if "\x00" in value or any(0xD800 <= ord(char) <= 0xDFFF for char in value):
            raise ValueError("Invalid JSON string")
    elif isinstance(value, list):
        for item in value:
            check_json_values(item)
    elif isinstance(value, dict):
        for key, item in value.items():
            check_json_values(key)
            check_json_values(item)


def connect():
    return psycopg.connect(connect_timeout=5)


def initialize():
    with connect() as db:
        db.execute("""
            CREATE TABLE IF NOT EXISTS shared_records (
                source TEXT NOT NULL,
                username TEXT NOT NULL,
                kind TEXT NOT NULL,
                record_key TEXT NOT NULL,
                modified BIGINT NOT NULL,
                payload JSONB NOT NULL,
                PRIMARY KEY (source, username, kind, record_key)
            )
        """)


class Handler(BaseHTTPRequestHandler):
    def respond(self, status, data):
        body = json.dumps(data, separators=(",", ":")).encode()
        self.send_response(status)
        origin = self.headers.get("Origin")
        if origin in ORIGINS and origin not in BLOCKED_ORIGINS:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
            self.send_header("Access-Control-Allow-Methods", "GET, PUT, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.send_header("Access-Control-Allow-Private-Network", "true")
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def allowed(self):
        origin = self.headers.get("Origin")
        host = self.headers.get("Host", "").split(":")[0]
        if host not in ("localhost", "127.0.0.1"):
            self.respond(403, {"error": "Invalid host"})
            return False
        if origin is not None and (origin not in ORIGINS or origin in BLOCKED_ORIGINS):
            self.respond(403, {"error": "Origin not allowed"})
            return False
        return True

    def do_OPTIONS(self):
        if self.allowed():
            self.respond(200, {})

    def do_GET(self):
        if not self.allowed():
            return
        parts = urlsplit(self.path)
        if parts.path == "/health":
            try:
                with connect() as db:
                    db.execute("SELECT 1")
                self.respond(200, {"ok": True})
            except psycopg.Error:
                logging.exception("Database health check failed")
                self.respond(503, {"error": "Database unavailable"})
            return
        query = parse_qs(parts.query)
        source = query.get("source", [""])[0]
        user = query.get("user", [""])[0]
        after = query.get("after", [""])[0]
        representation = query.get("format", ["1"])[0]
        if (parts.path not in ("/v1/records", "/v1/review-index") or source not in ("lichess", "chesscom")
                or not USERNAME.fullmatch(user) or len(after) > 1024 or representation not in ("1", "2")):
            self.respond(400, {"error": "Invalid query"})
            return
        try:
            with connect() as db:
                if parts.path == "/v1/review-index":
                    rows = db.execute(
                        """SELECT payload->>'pgn', payload->'review'->'schemaVersion'
                           FROM shared_records WHERE source = %s AND username = %s AND kind = 'review'""",
                        (source, user),
                    ).fetchall()
                    self.respond(200, {"items": [{"pgn": pgn, "schemaVersion": version}
                                                 for pgn, version in rows]})
                    return
                rows = db.execute(
                    """SELECT kind, record_key, payload FROM shared_records
                       WHERE source = %s AND username = %s
                         AND (kind || ':' || record_key) > %s
                       ORDER BY kind || ':' || record_key LIMIT %s""",
                    (source, user, after, PAGE_SIZE + 1),
                ).fetchall()
            page = rows[:PAGE_SIZE]
            self.respond(200, {
                "items": [
                    {
                        "kind": kind,
                        "key": key,
                        "value": compact_review_file(value)
                        if representation == "2" and kind == "review"
                        else value,
                    }
                    for kind, key, value in page
                ],
                "next": f"{page[-1][0]}:{page[-1][1]}" if len(rows) > PAGE_SIZE else None,
            })
        except psycopg.Error:
            logging.exception("Reading records failed")
            self.respond(503, {"error": "Database unavailable"})

    def do_PUT(self):
        if not self.allowed():
            return
        if urlsplit(self.path).path != "/v1/records":
            self.respond(404, {"error": "Not found"})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= MAX_BODY:
                self.respond(413, {"error": "Invalid record size"})
                return
            data = json.loads(self.rfile.read(length), parse_float=finite_float, parse_constant=invalid_constant)
            check_json_values(data)
            if not isinstance(data, dict):
                raise ValueError("Record must be an object")
            source, user, kind, key, value = (data.get(k) for k in ("source", "user", "kind", "key", "value"))
            if (source not in ("lichess", "chesscom") or not isinstance(user, str) or not USERNAME.fullmatch(user)
                    or kind not in ("review", "puzzle") or not isinstance(key, str) or not 1 <= len(key) <= 500
                    or not isinstance(value, dict)):
                raise ValueError("Invalid record")
            if kind == "review":
                validate_review(value, key, source, user)
                modified = 0
            else:
                progress = value.get("progress")
                if value.get("id") != key or value.get("player") != user or not isinstance(progress, dict):
                    raise ValueError("Puzzle key or player mismatch")
                modified = progress.get("lastAt")
                if modified is None:
                    modified = 0
                if not isinstance(modified, int) or isinstance(modified, bool) or not 0 <= modified <= 9_000_000_000_000_000:
                    raise ValueError("Invalid puzzle timestamp")
            with connect() as db:
                if kind == "review":
                    game = value["pgn"].strip()
                    lock = int.from_bytes(
                        hashlib.sha256(f"{source}|{user}|{game}".encode()).digest()[:8],
                        byteorder="big", signed=True,
                    )
                    db.execute("SELECT pg_advisory_xact_lock(%s)", (lock,))
                    row = db.execute(
                        """SELECT payload FROM shared_records
                           WHERE source = %s AND username = %s AND kind = 'review'
                             AND btrim(payload->>'pgn', E' \\t\\n\\r\\f') = %s
                             AND (payload->'review'->>'schemaVersion')::integer = %s
                           ORDER BY (payload->'review'->'settings'->>'depth')::numeric DESC,
                                    (payload->'review'->'settings'->>'nodes')::numeric DESC
                           LIMIT 1""",
                        (source, user, game, value["review"]["schemaVersion"]),
                    ).fetchone()
                    if row is not None:
                        existing = row[0]["review"]["settings"]
                        incoming = value["review"]["settings"]
                        if (incoming["depth"], incoming["nodes"]) <= (existing["depth"], existing["nodes"]):
                            self.respond(200, {"ok": True, "stored": False})
                            return
                else:
                    row = db.execute(
                        """SELECT payload FROM shared_records
                           WHERE source = %s AND username = %s AND kind = 'review' AND record_key = %s""",
                        (source, user, value.get("gameId")),
                    ).fetchone()
                    if row is None:
                        raise ValueError("Puzzle has no review")
                    validate_review(row[0], value.get("gameId"), source, user)
                    validate_puzzle(value, key, user, row[0])
                db.execute(
                    """INSERT INTO shared_records (source, username, kind, record_key, modified, payload)
                       VALUES (%s, %s, %s, %s, %s, %s)
                       ON CONFLICT (source, username, kind, record_key)
                       DO UPDATE SET modified = EXCLUDED.modified, payload = EXCLUDED.payload
                       WHERE shared_records.modified < EXCLUDED.modified OR
                         (shared_records.modified = EXCLUDED.modified AND
                          shared_records.kind = 'puzzle' AND
                          shared_records.payload->'puzzle' = 'null'::jsonb AND
                          EXCLUDED.payload->'puzzle' <> 'null'::jsonb)""",
                    (source, user, kind, key, modified, Jsonb(value)),
                )
            self.respond(200, {"ok": True, "stored": True})
        except (ValueError, UnicodeError, RecursionError):
            self.respond(400, {"error": "Invalid record"})
        except psycopg.Error:
            logging.exception("Writing record failed")
            self.respond(503, {"error": "Database unavailable"})


if __name__ == "__main__":
    initialize()
    ThreadingHTTPServer(("0.0.0.0", 8765), Handler).serve_forever()
