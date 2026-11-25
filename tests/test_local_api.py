"""Tests for the Pi local API shared-token auth (Fix 3).

Stdlib only. Starts the real Handler on an ephemeral localhost port; no
Pi, scale, or network needed. The scale reader thread never starts (only
main() starts it, and the tests never call main()).
"""
import http.client
import json
import os
import sqlite3
import sys
import tempfile
import threading
import time
import unittest
from http.server import ThreadingHTTPServer

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, REPO_ROOT)
sys.path.insert(0, os.path.join(REPO_ROOT, "pi"))

import local_api  # noqa: E402  (needs the sys.path inserts above)


class LocalApiAuthTests(unittest.TestCase):
    def setUp(self):
        self.db_fd, self.db_path = tempfile.mkstemp(suffix=".db")
        os.close(self.db_fd)
        os.unlink(self.db_path)
        # db() reads the module global at call time, so patching it here
        # points the handler at the temp DB.
        local_api.DB_PATH = self.db_path
        local_api.API_TOKEN = "test-token"
        # Fake a steady scale reading: the handler checks the scale
        # before the tare, so without this every capture answers
        # "Scale didn't answer" instead of reaching the tare check.
        local_api._latest = {"weight_lb": 340.0, "stable": True,
                             "updated_at": time.time()}
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), local_api.Handler)
        self.port = self.server.server_address[1]
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        local_api.API_TOKEN = None
        if os.path.exists(self.db_path):
            os.unlink(self.db_path)

    def _request(self, method, path, body=None, headers=None):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        try:
            conn.request(method, path,
                         body=json.dumps(body) if body is not None else None,
                         headers=headers or {})
            resp = conn.getresponse()
            return resp.status, resp.read()
        finally:
            conn.close()

    def _capture_count(self):
        if not os.path.exists(self.db_path):
            return 0
        conn = sqlite3.connect(self.db_path)
        try:
            return conn.execute("SELECT COUNT(*) FROM captures").fetchone()[0]
        except sqlite3.Error:
            return 0
        finally:
            conn.close()

    def _request_bytes(self, method, path, body, headers=None):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        try:
            conn.request(method, path, body=body, headers=headers or {})
            resp = conn.getresponse()
            return resp.status, resp.read()
        finally:
            conn.close()

    def test_voice_garbage_clip_is_503_in_plain_words(self):
        # Pass 62 (§77.1.3): the /api/voice failure mode named in the
        # task — the endpoint unreachable in effect (ffmpeg chokes on
        # the clip / faster-whisper missing) must answer 503 with plain
        # words, never a dropped connection or a traceback. Garbage
        # bytes make ffmpeg fail before whisper is ever reached, so the
        # 503 holds whether or not faster-whisper is installed.
        boundary = "BOUNDARY"
        body = (
            b"--" + boundary.encode() + b"\r\n"
            b'Content-Disposition: form-data; name="audio"; filename="order.webm"\r\n'
            b"Content-Type: audio/webm\r\n\r\n"
            b"not real audio bytes"
            b"\r\n--" + boundary.encode() + b"--\r\n"
        )
        status, raw = self._request_bytes(
            "POST", "/api/voice", body,
            {"Content-Type": f"multipart/form-data; boundary={boundary}",
             "X-Feedstore-Token": "test-token"})
        self.assertEqual(status, 503)
        err = json.loads(raw).get("error", "")
        self.assertIn("Type the order instead", err)
        self.assertNotIn("Traceback", raw.decode("utf-8", "ignore"))

    def test_voice_non_multipart_is_400(self):
        status, _ = self._request_bytes(
            "POST", "/api/voice", b"{}",
            {"Content-Type": "application/json",
             "X-Feedstore-Token": "test-token"})
        self.assertEqual(status, 400)

    def test_voice_without_token_is_401(self):
        status, _ = self._request_bytes(
            "POST", "/api/voice", b"{}",
            {"Content-Type": "application/json"})
        self.assertEqual(status, 401)

    def test_capture_without_token_is_401_and_writes_nothing(self):
        status, _ = self._request("POST", "/api/capture", {"text": "16 7 capture"})
        self.assertEqual(status, 401)
        self.assertEqual(self._capture_count(), 0)

    def test_capture_with_token_reaches_handler(self):
        # No tare saved yet, so the handler answers 200 with the tare
        # error — proving the request got past auth to the real handler.
        status, body = self._request(
            "POST", "/api/capture", {"text": "16 7 capture"},
            {"X-Feedstore-Token": "test-token"})
        self.assertEqual(status, 200)
        self.assertIn("tare", json.loads(body).get("error", "").lower())

    def test_capture_with_wrong_token_is_401(self):
        status, _ = self._request(
            "POST", "/api/capture", {"text": "16 7 capture"},
            {"X-Feedstore-Token": "wrong-token"})
        self.assertEqual(status, 401)

    def test_ambiguous_before_question_customer(self):
        # Pass 60 (§75): "customer sixteen" is BOTH ambiguous and
        # missing an action. The ambiguity must win — the bot
        # (run_parse_flow step 2) and the front (VoiceEntry) both ask
        # it first. The question used to win here, and the ambiguity
        # could then never be resolved through this stateless API.
        status, body = self._request(
            "POST", "/api/capture", {"text": "customer sixteen"},
            {"X-Feedstore-Token": "test-token"})
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body).get("question"),
                         "Did you say sixteen or sixty?")

    def test_ambiguous_before_question_feed(self):
        status, body = self._request(
            "POST", "/api/capture", {"text": "customer 16 feed sixteen"},
            {"X-Feedstore-Token": "test-token"})
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body).get("question"),
                         "Did you say sixteen or sixty?")

    def test_ambiguous_before_question_missing_customer(self):
        status, body = self._request(
            "POST", "/api/capture", {"text": "feed sixteen capture"},
            {"X-Feedstore-Token": "test-token"})
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body).get("question"),
                         "Did you say sixteen or sixty?")

    def test_plain_question_still_asked_when_nothing_ambiguous(self):
        status, body = self._request(
            "POST", "/api/capture", {"text": "16 7"},
            {"X-Feedstore-Token": "test-token"})
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body).get("question"),
                         "Tare or full weight?")

    def test_weight_without_token_is_open(self):
        status, _ = self._request("GET", "/api/weight")
        self.assertEqual(status, 200)

    def test_capture_for_delivery_stores_flag_and_names_trailer(self):
        # §88.1: the Pi API is the stateless twin of the bot flow — the
        # one-shot command carries "for delivery", the row stores it.
        local_api._latest = {"weight_lb": 210.0, "stable": True,
                             "updated_at": time.time()}
        status, body = self._request(
            "POST", "/api/capture", {"text": "16 7 tare"},
            {"X-Feedstore-Token": "test-token"})
        self.assertEqual(status, 200)
        local_api._latest = {"weight_lb": 340.0, "stable": True,
                             "updated_at": time.time()}
        status, body = self._request(
            "POST", "/api/capture", {"text": "16 7 capture for delivery"},
            {"X-Feedstore-Token": "test-token"})
        self.assertEqual(status, 200)
        payload = json.loads(body)
        self.assertIn("For delivery", payload.get("reply", ""))
        self.assertIn("trailer", payload.get("reply", ""))
        self.assertEqual(payload.get("net_lb"), 130)
        with sqlite3.connect(self.db_path) as conn:
            row = conn.execute("SELECT delivery FROM captures").fetchone()
        self.assertEqual(row[0], 1)

    def test_plain_capture_stores_zero(self):
        local_api._latest = {"weight_lb": 210.0, "stable": True,
                             "updated_at": time.time()}
        status, _ = self._request(
            "POST", "/api/capture", {"text": "16 7 tare"},
            {"X-Feedstore-Token": "test-token"})
        self.assertEqual(status, 200)
        local_api._latest = {"weight_lb": 340.0, "stable": True,
                             "updated_at": time.time()}
        status, body = self._request(
            "POST", "/api/capture", {"text": "16 7 capture"},
            {"X-Feedstore-Token": "test-token"})
        self.assertEqual(status, 200)
        payload = json.loads(body)
        self.assertIn("You can move", payload.get("reply", ""))
        with sqlite3.connect(self.db_path) as conn:
            row = conn.execute("SELECT delivery FROM captures").fetchone()
        self.assertEqual(row[0], 0)

    def test_old_schema_db_without_delivery_column_is_migrated(self):
        # Same migration as the bot: a Pi DB created before the column
        # existed must gain it, or the named-column INSERT fails.
        with sqlite3.connect(self.db_path) as conn:
            conn.execute(
                "CREATE TABLE captures (customer_number INTEGER, feed_number INTEGER, "
                "full_weight REAL, net REAL, tare REAL, created_at TEXT)"
            )
            conn.execute(
                "CREATE TABLE last_weight (customer_number INTEGER PRIMARY KEY, last_weight REAL)"
            )
            conn.commit()
        conn = local_api.db()
        try:
            cols = [r[1] for r in conn.execute("PRAGMA table_info(captures)")]
        finally:
            conn.close()
        self.assertIn("delivery", cols)

    def test_writes_allowed_when_no_token_configured(self):
        local_api.API_TOKEN = None
        status, body = self._request("POST", "/api/capture", {"text": "16 7 capture"})
        self.assertEqual(status, 200)
        self.assertIn("tare", json.loads(body).get("error", "").lower())


if __name__ == "__main__":
    unittest.main()
