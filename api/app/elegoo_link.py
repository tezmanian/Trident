"""The live link to an Elegoo Centauri Carbon over the local network (SDCP v3), and sending it a print. No cloud is involved.

The printer speaks JSON over a WebSocket on port 3030 and takes files by HTTP on port 80. It allows five connections in all, so everyone who looks at
a printer shares one, whichever saved printer they came through; it is made again when it drops, and let go a minute after the last look.

Its firmware is reported to crash, with the print under way, on a command it does not know: `_COMMANDS` is everything Trident ever sends.

The message formats, the upload and the quirks handled here (no status pushes, no mainboard id while paused) are the ones documented by pycentauri
(Apache-2.0, https://pypi.org/project/pycentauri/); no code is taken from it. The first Centauri Carbon only: the Carbon 2 speaks another protocol.
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import queue
import re
import secrets
import socket
import threading
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

import httpx
from websockets.exceptions import ConnectionClosed, InvalidHandshake, InvalidStatus, InvalidURI
from websockets.sync.client import ClientConnection, connect

from .elegoo_status import active_file, is_free, status_from_elegoo

SDCP_PORT = 3030
UPLOAD_PORT = 80
PROBE_PORT = 3000

_STATUS, _START, _SUBSCRIBE = 0, 128, 512
# What a link is asked to do to the print: the names the page uses, and the printer's own commands for them.
_CONTROLS = {"pause": 129, "resume": 131, "cancel": 130}
_COMMANDS = frozenset({_STATUS, _START, _SUBSCRIBE, *_CONTROLS.values()})
_REFUSALS = {
    1: "it is busy",
    2: "it does not find the file",
    3: "the file arrived damaged",
    4: "it cannot read the file",
}

_PUSH_MS = 5000
_FRESH_SECONDS = 8.0  # a status is current for a push period and a bit
_IDLE_SECONDS = 60.0
_CHUNK = 1024 * 1024  # the most the printer takes at once
_NEVER = float("-inf")


class ElegooError(Exception):
    """Something went wrong talking to the printer; the message says what and is fit to show the user."""


def split_host(address: object) -> tuple[str, int]:
    """A printer's address as saved: an IP address or name (a pasted http:// address will do), with a port if it is not the usual 3030."""
    text = address.strip() if isinstance(address, str) else ""
    try:
        parts = urlsplit(text if "://" in text else f"//{text}")
        host, port, path = parts.hostname, parts.port, parts.path
    except ValueError:
        host, port, path = None, None, ""
    if not host or port == 0 or "@" in text or path not in ("", "/") or not re.fullmatch(r"[\w.\-]+", host):
        raise ElegooError("An Elegoo printer needs its IP address (its screen shows it, under the network settings)")
    return host, port or SDCP_PORT


def _probe(host: str, wait: float) -> str | None:
    """The mainboard id, asked for by UDP: a printer that is paused or in error does not say it by itself on a new connection."""
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
        sock.settimeout(wait)
        try:
            sock.connect((host, PROBE_PORT))  # only this printer's answer is taken
            sock.send(b"M99999")
            answer = json.loads(sock.recv(8192))
        except (OSError, ValueError):
            return None
    return _mainboard_of(answer)


def _mainboard_of(message: object) -> str | None:
    """The mainboard id in a message: on it, or on the part of it that says what is reported."""
    if not isinstance(message, dict):
        return None
    for part in (message, message.get("Data"), message.get("Attributes")):
        found = part.get("MainboardID") if isinstance(part, dict) else None
        if isinstance(found, str) and found:
            return found
    return None


def _parse(raw: str | bytes) -> dict[str, Any]:
    """A message as a dict (an empty one if it is anything else). Some firmware puts the message's length in front of it."""
    text = raw.decode("utf-8", "replace") if isinstance(raw, bytes) else raw
    try:
        message = json.loads(text.lstrip("0123456789 \r\n"))
    except ValueError:
        return {}
    return message if isinstance(message, dict) else {}


class ElegooLink:
    """One printer: the connection to it, what it last reported, and the few things that can be told it."""

    def __init__(self, host: str, port: int, *, reply_wait: float = 5.0, clock: Callable[[], float] = time.monotonic):
        self._host, self._port = host, port
        self._reply_wait = reply_wait
        self._clock = clock
        self._opening = threading.Lock()  # held while a connection is made, so there is never a second one
        self._asking = threading.Lock()  # held while the status is asked for, so it is asked for once
        self._changed = threading.Condition()  # guards everything below
        self._socket: ClientConnection | None = None
        self._mainboard: str | None = None
        self._status: dict[str, Any] = {}
        self._status_at = _NEVER
        self._status_count = 0
        self._waiting: dict[str, queue.SimpleQueue[dict[str, Any] | None]] = {}
        self.last_used = clock()

    @property
    def connected(self) -> bool:
        return self._socket is not None

    # ---- the connection ----

    def _connect(self) -> ClientConnection:
        try:
            # The printer is on the local network: a proxy the server is set up with is never used for it.
            return connect(
                f"ws://{self._host}:{self._port}/websocket",
                proxy=None,
                compression=None,
                open_timeout=self._reply_wait,
                close_timeout=1,
                legacy=True,
            )
        except InvalidStatus as exc:
            if exc.response.status_code == 500:
                raise ElegooError(
                    "The printer has too many connections open (it takes five). Close its web page or the Elegoo slicer somewhere"
                ) from exc
            raise ElegooError("Couldn't reach the printer: what answers there is not a Centauri Carbon") from exc
        except (OSError, InvalidHandshake, InvalidURI) as exc:
            raise ElegooError(f"Couldn't reach the printer: {exc}") from exc

    def _listen(self, connection: ClientConnection) -> None:
        """Takes in what the printer sends until the connection ends (its own thread)."""
        try:
            for raw in connection:
                self._take(_parse(raw))
        except (ConnectionClosed, OSError):
            pass
        finally:
            with self._changed:
                if self._socket is connection:
                    self._forget_connection()

    def _take(self, message: dict[str, Any]) -> None:
        data, status = message.get("Data"), message.get("Status")
        if status is None and isinstance(data, dict):
            status = data.get("Status")
        with self._changed:
            self._mainboard = _mainboard_of(message) or self._mainboard
            if isinstance(status, dict):
                self._status, self._status_at = status, self._clock()
                self._status_count += 1
            if isinstance(data, dict) and (answer := self._waiting.get(str(data.get("RequestID")))):
                answer.put(data)
            self._changed.notify_all()

    def _find_mainboard(self) -> None:
        """Waits for the printer to say its mainboard id (every command must carry it), or asks for it."""
        with self._changed:
            if self._changed.wait_for(lambda: self._mainboard, min(self._reply_wait, 2.0)):
                return
        found = _probe(self._host, min(self._reply_wait, 2.0))
        if found is None:
            raise ElegooError("The printer did not answer. Check that it is on and that it is a Centauri Carbon")
        with self._changed:
            self._mainboard = found

    def _ensure_open(self) -> ClientConnection:
        """The connection, made and subscribed to the printer's status if there was none."""
        self.last_used = self._clock()
        with self._opening:
            if (connection := self._socket) is not None:
                return connection
            connection = self._connect()
            with self._changed:
                self._socket = connection
            threading.Thread(target=self._listen, args=(connection,), name="elegoo-link", daemon=True).start()
            try:
                self._find_mainboard()
                self._send(connection, _SUBSCRIBE, {"TimePeriod": _PUSH_MS})
            except ElegooError:
                self.close()
                raise
            return connection

    def _send(self, connection: ClientConnection, command: int, data: dict[str, Any], request_id: str = "") -> None:
        request = {
            "Cmd": command,
            "Data": data,
            "RequestID": request_id or secrets.token_hex(8),
            "MainboardID": self._mainboard,
            "TimeStamp": int(time.time() * 1000),
            "From": 1,
        }
        message = {"Id": self._mainboard, "Data": request, "Topic": f"sdcp/request/{self._mainboard}"}
        try:
            connection.send(json.dumps(message))
        except (ConnectionClosed, OSError) as exc:
            raise ElegooError("The connection to the printer was lost") from exc

    def _forget_connection(self) -> None:
        """The connection is gone: what was known no longer counts, and nobody waits for an answer on it (called with `_changed` held)."""
        self._socket, self._status_at = None, _NEVER
        for answer in self._waiting.values():
            answer.put(None)
        self._changed.notify_all()

    def close(self) -> None:
        with self._changed:
            connection = self._socket
            self._forget_connection()
        if connection is not None:
            connection.close()

    # ---- what is asked of the printer ----

    def request(self, command: int, data: dict[str, Any] | None = None) -> None:
        """Sends one command and waits for the printer to accept it. It is never sent a second time: it may have been carried out."""
        if command not in _COMMANDS:
            raise ElegooError(f"Command {command} is not one Trident sends to a printer")
        connection = self._ensure_open()
        request_id, answer = secrets.token_hex(8), queue.SimpleQueue()
        with self._changed:
            self._waiting[request_id] = answer
        try:
            self._send(connection, command, data or {}, request_id)
            reply = answer.get(timeout=self._reply_wait)
        except queue.Empty:
            raise ElegooError(
                "The printer did not confirm the command. Look at the printer before trying again"
            ) from None
        finally:
            with self._changed:
                del self._waiting[request_id]
                self._status_at = _NEVER  # a status from before the command took effect does not count
        if reply is None:
            raise ElegooError("The connection to the printer was lost before it confirmed the command")
        ack = reply["Data"].get("Ack") if isinstance(reply.get("Data"), dict) else None
        if ack:
            raise ElegooError(f"The printer refused: {_REFUSALS.get(ack, f'code {ack}')}")

    def status(self, *, max_age: float = _FRESH_SECONDS) -> dict[str, Any]:
        """The printer's status: what it last sent while that is current, else asked for (its pushes can stop while it still answers)."""
        with self._asking:
            before = self._status_count
            connection = self._ensure_open()
            with self._changed:
                if self._clock() - self._status_at <= max_age:
                    return self._status
            self._send(connection, _STATUS, {})
            with self._changed:
                if not self._changed.wait_for(lambda: self._status_count > before, self._reply_wait):
                    raise ElegooError("The printer did not answer when asked for its status")
                return self._status


class ElegooLinks:
    """The links that are up, one for each address, let go once nobody has asked after them for a minute."""

    def __init__(self, *, reply_wait: float = 5.0, clock: Callable[[], float] = time.monotonic):
        self._reply_wait = reply_wait
        self._clock = clock
        self._links: dict[tuple[str, int], ElegooLink] = {}
        self._lock = threading.Lock()
        self._reaper: threading.Thread | None = None

    def get(self, address: object) -> ElegooLink:
        """The one link to the printer at an address, whoever asks."""
        host, port = split_host(address)
        with self._lock:
            link = self._links.get((host, port))
            if link is None:
                link = ElegooLink(host, port, reply_wait=self._reply_wait, clock=self._clock)
                self._links[host, port] = link
            link.last_used = self._clock()
            return link

    def reap(self) -> None:
        """Lets go of the connections nobody has asked after lately. The link itself stays, so that there is only ever one for an address."""
        with self._lock:
            idle = [link for link in self._links.values() if self._clock() - link.last_used > _IDLE_SECONDS]
        for link in idle:
            link.close()

    def close_all(self) -> None:
        for link in list(self._links.values()):
            link.close()

    def start_reaper(self) -> None:
        """Lets go of idle links every so often, for as long as the server runs."""
        with self._lock:
            if self._reaper is not None:
                return
            self._reaper = threading.Thread(target=self._reap_forever, name="elegoo-link-reaper", daemon=True)
            self._reaper.start()

    def _reap_forever(self) -> None:
        while True:
            time.sleep(15)
            self.reap()


links = ElegooLinks()


# ---- sending a print ----


def remote_name(print_name: str) -> str:
    """The name a print is stored under on the printer: its own name made safe, with `.gcode` on it."""
    stem = re.sub(r"[^A-Za-z0-9_()\- ]+", "_", print_name).strip(" _.")[:80]
    return f"{stem or 'print'}.gcode"


def _md5_of(path: Path) -> str:
    digest = hashlib.md5(usedforsecurity=False)  # the printer's own check of the file
    with path.open("rb") as f:
        while block := f.read(_CHUNK):
            digest.update(block)
    return digest.hexdigest()


def _accepted(response: httpx.Response) -> bool:
    try:
        return response.status_code == 200 and response.json()["code"] == "000000"
    except (ValueError, KeyError, TypeError):
        return False


def upload(host: str, path: Path, name: str) -> None:
    """Stores a file on the printer under a name, a piece at a time, so a big one is never in memory whole."""
    total = path.stat().st_size
    if total == 0:
        raise ElegooError("The G-code file is empty, so there is nothing to print")
    fields = {"Check": "1", "S-File-MD5": _md5_of(path), "Uuid": secrets.token_hex(16), "TotalSize": str(total)}
    url = f"http://{host}:{UPLOAD_PORT}/uploadFile/upload"
    timeout = httpx.Timeout(10.0, read=120.0, write=120.0)
    # trust_env=False: a proxy the server is set up with is never used for a printer on the local network.
    with httpx.Client(timeout=timeout, trust_env=False) as client, path.open("rb") as f:
        offset = 0
        while block := f.read(_CHUNK):
            piece = {"File": (name, block, "application/octet-stream")}
            try:
                response = client.post(url, data={**fields, "Offset": str(offset)}, files=piece)
            except httpx.HTTPError as exc:
                raise ElegooError(f"Couldn't send the file to the printer: {exc}") from exc
            if not _accepted(response):
                raise ElegooError(
                    f"The printer did not accept the file ({response.status_code}: {response.text[:200]})"
                )
            offset += len(block)


def _send_print(address: object, path: Path, name: str, start: bool, level_bed: bool) -> None:
    link, stored = links.get(address), remote_name(name)
    report = link.status(max_age=0)
    if start and not is_free(report):
        raise ElegooError(
            "The printer is not free, so nothing was sent. Wait for its print, or send the file without starting it"
        )
    if active_file(report) == stored:
        # The printer reads a print from its storage as it goes: writing over that file would ruin it.
        raise ElegooError("The printer is printing a file with the same name. Send this one once that print is done")
    upload(split_host(address)[0], path, stored)
    if not start:
        return
    if not is_free(link.status(max_age=0)):
        raise ElegooError("The file is stored on the printer but was not started: the printer is no longer free")
    link.request(
        _START,
        {
            "Filename": stored,
            "StartLayer": 0,
            "Calibration_switch": int(level_bed),
            "PrintPlatformType": 0,
            "Tlp_Switch": 0,
            "slot_map": [],
            "path_prefix": "/local",
        },
    )


# ---- what the routes use: a saved printer's row in, a report or an action out ----


async def read_report(row: Any) -> dict[str, Any]:
    """The status of a saved printer, as it sends it (the connection is made if need be, and kept while the printer is looked at)."""
    links.start_reaper()
    return await asyncio.to_thread(links.get(row["print_host"]).status)


async def control(row: Any, action: str) -> None:
    """Pause, resume or cancel the print. Nothing else can be asked for through here."""
    if action not in _CONTROLS:
        raise ElegooError("Only pause, resume or cancel can be asked of the printer")
    links.start_reaper()
    await asyncio.to_thread(links.get(row["print_host"]).request, _CONTROLS[action])


async def send_print(row: Any, path: Path, *, name: str, start: bool, level_bed: bool) -> None:
    """Stores a job's G-code on a saved printer, and starts it if asked and the printer is free."""
    links.start_reaper()
    await asyncio.to_thread(_send_print, row["print_host"], path, name, start, level_bed)


async def check_connection(address: object) -> str:
    """Asks a printer that may not be saved yet for its status, to see that the address is right."""
    links.start_reaper()
    state = status_from_elegoo(await asyncio.to_thread(links.get(address).status))["state"]
    return f"Connected (the printer is {'idle' if state == 'standby' else state})"
