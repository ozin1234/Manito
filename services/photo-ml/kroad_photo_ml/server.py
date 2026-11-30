import hmac
import json
import socket
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from .data import decode_data_url
from .taxonomy import PROTOCOL, ISSUES


def make_server(model, token, host="127.0.0.1", port=8791):
    if not isinstance(token, str) or len(token) < 32 or not token.isascii():
        raise ValueError("KROAD_PHOTO_ML_TOKEN must have at least 32 ASCII characters")
    gate = threading.BoundedSemaphore(1)

    class Handler(BaseHTTPRequestHandler):
        def setup(self):
            super().setup()
            self.connection.settimeout(5)

        def log_message(self, *args):
            pass  # Never log bearer headers, request bodies, photo data or source filenames.

        def reply(self, status, value):
            payload = json.dumps(value, allow_nan=False).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(payload)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Connection", "close")
            self.end_headers()
            self.wfile.write(payload)

        def authorized(self):
            value = self.headers.get("Authorization", "")
            if not value.isascii() or not hmac.compare_digest(value, "Bearer " + token):
                self.reply(401, {"error": {"code": "UNAUTHORIZED"}})
                return False
            return True

        def do_GET(self):
            if not self.authorized():
                return
            if self.path != "/healthz":
                self.reply(404, {"error": {"code": "NOT_FOUND"}})
                return
            coverage = model.metadata.get("coverage") or {issue: {"trained": issue in model.metadata.get("classes", [])} for issue, (category, _) in ISSUES.items() if category and not issue.startswith("other_")}
            self.reply(200, {"protocol": PROTOCOL, "modelId": model.metadata["modelId"], "datasetKind": model.metadata["datasetKind"], "assistEligible": model.metadata["assistEligible"],
                             "trainedIssues": sorted(issue for issue, details in coverage.items() if details.get("trained") is True),
                             "pendingIssues": sorted(issue for issue, details in coverage.items() if details.get("trained") is False)})

        def do_POST(self):
            if not self.authorized():
                return
            if self.path != "/v1/classify":
                self.reply(404, {"error": {"code": "NOT_FOUND"}})
                return
            if self.headers.get_content_type() != "application/json":
                self.reply(415, {"error": {"code": "JSON_REQUIRED"}})
                return
            try:
                length = int(self.headers.get("Content-Length", "0"))
            except ValueError:
                length = 0
            if not 0 < length <= 4_300_000:
                self.reply(413, {"error": {"code": "INVALID_BODY_SIZE"}})
                return
            if not gate.acquire(blocking=False):
                self.reply(503, {"error": {"code": "MODEL_BUSY"}})
                return
            try:
                try:
                    body = json.loads(self.rfile.read(length))
                    if not isinstance(body, dict) or set(body) != {"photoDataUrl"}:
                        raise ValueError("Invalid request fields")
                    image = decode_data_url(body["photoDataUrl"])
                except (ValueError, OSError, socket.timeout):
                    self.reply(400, {"error": {"code": "INVALID_IMAGE"}})
                    return
                self.reply(200, model.predict(image))
            except (BrokenPipeError, ConnectionResetError):
                pass
            except Exception:
                self.reply(503, {"error": {"code": "MODEL_UNAVAILABLE"}})
            finally:
                gate.release()

    class Server(ThreadingHTTPServer):
        daemon_threads = True
        request_queue_size = 8

    return Server((host, port), Handler)
