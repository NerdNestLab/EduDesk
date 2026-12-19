"""Local listener for the plugin sandbox probe (docs/security/plugin-sandbox-review.md).

Logs every connection to 127.0.0.1:8765 (HTTP) and 127.0.0.1:3478 (TCP and UDP, as a TURN server
would use) to the file given as the only argument. While the probe runs, nothing should arrive.

    python -I docs/security/probe-listener.py listener.log
"""
import socket
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

LOG = sys.argv[1]


def log(line):
    with open(LOG, "a", encoding="utf-8") as f:
        f.write(f"{time.strftime('%H:%M:%S')} {line}\n")


class H(BaseHTTPRequestHandler):
    def _hit(self):
        log(f"HTTP {self.command} {self.path} origin={self.headers.get('Origin')}")
        self.send_response(200)
        # Answer as permissively as possible, so a block is the sandbox's doing, not the listener's.
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        self.wfile.write(b"ok")

    do_GET = do_POST = do_OPTIONS = _hit

    def log_message(self, *a):
        pass


def tcp():
    s = socket.socket()
    s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    s.bind(("127.0.0.1", 3478))
    s.listen()
    while True:
        c, a = s.accept()
        log(f"TCP 3478 from {a}")
        c.close()


def udp():
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    s.bind(("127.0.0.1", 3478))
    while True:
        data, a = s.recvfrom(4096)
        log(f"UDP 3478 from {a}: {len(data)} bytes")


log("listening")
threading.Thread(target=tcp, daemon=True).start()
threading.Thread(target=udp, daemon=True).start()
ThreadingHTTPServer(("127.0.0.1", 8765), H).serve_forever()
