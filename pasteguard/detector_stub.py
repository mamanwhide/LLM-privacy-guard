#!/usr/bin/env python3
import json
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


class Handler(BaseHTTPRequestHandler):
    def _json(self, status, body):
        payload = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def do_GET(self):
        if self.path == "/health":
            self._json(200, {"status": "ok"})
        else:
            self._json(404, {"error": "not found"})

    def do_POST(self):
        if self.path == "/analyze":
            length = int(self.headers.get("Content-Length", "0"))
            if length:
                self.rfile.read(length)
            self._json(200, [])
        else:
            self._json(404, {"error": "not found"})

    def log_message(self, fmt, *args):
        print(f"detector-stub: {fmt % args}", flush=True)


if __name__ == "__main__":
    port = int(os.environ.get("DETECTOR_STUB_PORT", "5002"))
    ThreadingHTTPServer(("127.0.0.1", port), Handler).serve_forever()
