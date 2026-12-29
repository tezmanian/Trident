"""A simulated Elegoo Centauri Carbon for the tests: SDCP v3 over a real WebSocket, the HTTP upload and the UDP probe, all on local ports.

It keeps the traits of the real printer that matter to Trident: five connections at most (the sixth gets an HTTP 500), status pushes that can stop
while requests still work, a mainboard id that is not announced while a print is paused, and connections that drop.
"""

from __future__ import annotations

import contextlib
import json
import socket
import threading
import time
from email.message import Message
from email.parser import BytesParser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

from websockets.exceptions import ConnectionClosed
from websockets.sync.server import ServerConnection, serve

MAINBOARD = "0123456789abcdef"
MAX_CLIENTS = 5
_NEW_STATE = {128: 13, 129: 6, 130: 8, 131: 13}


def _part(message: Message) -> tuple[str, str | None, bytes]:
    name = message.get_param("name", header="content-disposition")
    body = message.get_payload(decode=True)
    return str(name), message.get_filename(), body if isinstance(body, bytes) else b""


class SimulatedPrinter:
    def __init__(self) -> None:
        self.state = 0
        self.info: dict[str, Any] = {"Filename": "", "Progress": 0, "CurrentLayer": 0, "TotalLayer": 0}
        self.announces = True  # sends its attributes (and so its mainboard id) to a new connection
        self.answers_status = True  # answers a request for its status
        self.answers_commands = True
        self.pushes = True  # sends its status when it is subscribed to
        self.length_prefix = False
        self.ack = 0
        self.commands: list[tuple[int, dict[str, Any]]] = []
        self.clients: set[ServerConnection] = set()
        self.connected = 0  # how many connections there have been
        self.most_at_once = 0
        self.extra_clients = 0  # other programs that hold a connection
        self.files: dict[str, bytes] = {}
        self.chunks: list[dict[str, str]] = []
        self.upload_code = "000000"
        self._lock = threading.Lock()

    # ---- starting and stopping ----

    def __enter__(self) -> SimulatedPrinter:
        self._server = serve(self._talk, "127.0.0.1", 0, process_request=self._admit)
        self.port = self._server.socket.getsockname()[1]
        self._http = ThreadingHTTPServer(("127.0.0.1", 0), self._upload_handler())
        self.upload_port = self._http.server_address[1]
        self._udp = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        self._udp.bind(("127.0.0.1", 0))
        self.probe_port = self._udp.getsockname()[1]
        self.answers_probe = True
        for target in (self._server.serve_forever, lambda: self._http.serve_forever(0.02), self._answer_probes):
            threading.Thread(target=target, daemon=True).start()
        return self

    def __exit__(self, *_: object) -> None:
        self.drop_everyone()
        self._server.shutdown()
        self._http.shutdown()
        self._http.server_close()
        self._udp.close()

    @property
    def address(self) -> str:
        return f"127.0.0.1:{self.port}"

    def drop_everyone(self) -> None:
        for client in list(self.clients):
            with contextlib.suppress(OSError):  # it has just gone by itself
                client.socket.shutdown(socket.SHUT_RDWR)

    # ---- the WebSocket ----

    def _admit(self, connection: ServerConnection, _request: Any) -> Any:
        if len(self.clients) + self.extra_clients >= MAX_CLIENTS:
            return connection.respond(500, "too many client")
        return None

    def _send(self, client: ServerConnection, message: dict[str, Any]) -> None:
        text = json.dumps(message)
        client.send(f"{len(text)}{text}" if self.length_prefix else text)

    def status_message(self) -> dict[str, Any]:
        return {
            "Status": {
                "CurrentStatus": [1 if self.state in (5, 6, 13) else 0],
                "TempOfNozzle": 219.84,
                "TempTargetNozzle": 220,
                "TempOfHotbed": 60.1,
                "TempTargetHotbed": 60,
                "TempOfBox": 34.2,
                "TempTargetBox": 0,
                "PrintInfo": {"Status": self.state, **self.info},
            },
            "MainboardID": MAINBOARD,
            "Topic": f"sdcp/status/{MAINBOARD}",
        }

    def _talk(self, client: ServerConnection) -> None:
        with self._lock:
            self.clients.add(client)
            self.connected += 1
            self.most_at_once = max(self.most_at_once, len(self.clients))
        try:
            if self.announces:
                attributes = {"Name": "Centauri Carbon", "MainboardID": MAINBOARD}
                self._send(client, {"Attributes": attributes, "Topic": f"sdcp/attributes/{MAINBOARD}"})
            for raw in client:
                self._handle(client, json.loads(raw))
        except (ConnectionClosed, OSError):
            pass
        finally:
            with self._lock:
                self.clients.discard(client)

    def _handle(self, client: ServerConnection, message: dict[str, Any]) -> None:
        request = message["Data"]
        command = request["Cmd"]
        assert message["Topic"] == f"sdcp/request/{MAINBOARD}" and request["MainboardID"] == MAINBOARD
        self.commands.append((command, request["Data"]))
        if command in _NEW_STATE:
            if not self.answers_commands:
                return
            if self.ack == 0:
                self.state = _NEW_STATE[command]
        answer = {"Cmd": command, "Data": {"Ack": self.ack}, "RequestID": request["RequestID"]}
        self._send(client, {"Data": answer, "Topic": f"sdcp/response/{MAINBOARD}"})
        if (command == 512 and self.pushes) or (command == 0 and self.answers_status):
            self._send(client, self.status_message())

    def told(self, *wanted: int) -> list[int]:
        """The commands it was sent (only those of `wanted`, if given), in order."""
        return [command for command, _ in self.commands if not wanted or command in wanted]

    # ---- the upload and the probe ----

    def _upload_handler(self) -> type[BaseHTTPRequestHandler]:
        printer = self

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self) -> None:
                body = self.rfile.read(int(self.headers["Content-Length"]))
                head = f"Content-Type: {self.headers['Content-Type']}\r\n\r\n".encode()
                parts = [_part(p) for p in BytesParser().parsebytes(head + body).get_payload()]  # type: ignore[arg-type]
                fields = {name: data.decode() for name, file, data in parts if file is None}
                name, data = next((file, data) for _, file, data in parts if file is not None)
                printer.chunks.append({**fields, "path": self.path, "size": str(len(data))})
                known = printer.files.get(name, b"") if fields["Offset"] != "0" else b""
                printer.files[name] = known + data
                answer = json.dumps({"code": printer.upload_code, "messages": None}).encode()
                self.send_response(200)
                self.send_header("Content-Length", str(len(answer)))
                self.end_headers()
                self.wfile.write(answer)

            def log_message(self, format: str, *args: object) -> None:
                pass

        return Handler

    def _answer_probes(self) -> None:
        while True:
            try:
                data, sender = self._udp.recvfrom(100)
            except OSError:
                return
            if data == b"M99999" and self.answers_probe:
                self._udp.sendto(json.dumps({"Data": {"MainboardID": MAINBOARD}}).encode(), sender)


def wait_until(test: Any, seconds: float = 3.0) -> None:
    end = time.monotonic() + seconds
    while not test():
        assert time.monotonic() < end, "timed out"
        time.sleep(0.01)
