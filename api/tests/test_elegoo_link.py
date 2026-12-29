"""The live link to an Elegoo Centauri Carbon, against a simulated printer (tests/elegoo_printer.py) on local ports."""

from __future__ import annotations

import asyncio
import hashlib
import threading
from concurrent.futures import ThreadPoolExecutor

import pytest
from elegoo_printer import SimulatedPrinter, wait_until

from app import elegoo_link
from app.elegoo_link import ElegooError, ElegooLinks, remote_name, split_host


@pytest.fixture()
def printer(monkeypatch):
    with SimulatedPrinter() as simulated:
        monkeypatch.setattr(elegoo_link, "UPLOAD_PORT", simulated.upload_port)
        monkeypatch.setattr(elegoo_link, "PROBE_PORT", simulated.probe_port)
        yield simulated


@pytest.fixture()
def links():
    made = ElegooLinks(reply_wait=0.4)
    yield made
    made.close_all()


@pytest.fixture()
def row(printer, links, monkeypatch):
    monkeypatch.setattr(elegoo_link, "links", links)
    return {"id": "p1", "print_host": printer.address}


def _gcode(tmp_path, size: int = 100):
    path = tmp_path / "plate_1.gcode"
    path.write_bytes(bytes(i * 7 % 251 for i in range(size)))
    return path


def _send(row, path, **options):
    asyncio.run(elegoo_link.send_print(row, path, **{"name": "bracket", "start": False, "level_bed": True, **options}))


# ---- the address ----


@pytest.mark.parametrize(
    ("text", "parts"),
    [
        ("192.168.1.50", ("192.168.1.50", 3030)),
        (" Printer.local:4000 ", ("printer.local", 4000)),
        ("http://192.168.1.50/", ("192.168.1.50", 3030)),
    ],
)
def test_the_address_is_an_ip_address_or_a_name(text, parts):
    assert split_host(text) == parts


@pytest.mark.parametrize("text", [None, "", "  ", "http://", "a b", "host/path", "host:0", "host:99999", "user@host"])
def test_an_address_that_is_none_is_refused(text):
    with pytest.raises(ElegooError, match="address"):
        split_host(text)


# ---- the status ----


def test_the_status_is_what_the_printer_sends(printer, links):
    printer.state = 13
    assert links.get(printer.address).status()["PrintInfo"]["Status"] == 13


def test_a_message_with_its_length_in_front_is_read_too(printer, links):
    printer.length_prefix = True
    assert links.get(printer.address).status()["PrintInfo"]["Status"] == 0


def test_a_printer_that_stops_sending_its_status_is_asked_for_it(printer, links):
    printer.pushes = False
    assert links.get(printer.address).status()["PrintInfo"]["Status"] == 0
    assert 0 in printer.told()


def test_an_old_status_is_not_shown_as_the_current_one(printer):
    printer.pushes = False  # so that each status is the answer to one request
    now = [1000.0]
    links = ElegooLinks(reply_wait=0.4, clock=lambda: now[0])
    link = links.get(printer.address)
    link.status()
    printer.state = 13
    now[0] += 5
    assert link.status()["PrintInfo"]["Status"] == 0  # still recent
    now[0] += 10
    assert link.status()["PrintInfo"]["Status"] == 13
    printer.answers_status = False
    now[0] += 20
    with pytest.raises(ElegooError, match="did not answer"):
        link.status()
    links.close_all()


def test_a_paused_printer_that_does_not_say_who_it_is_is_asked_by_udp(printer, links):
    printer.announces, printer.state = False, 6
    assert links.get(printer.address).status()["PrintInfo"]["Status"] == 6


def test_a_printer_that_never_says_who_it_is_says_so(printer, links):
    printer.announces = printer.answers_probe = False
    with pytest.raises(ElegooError, match="did not answer"):
        links.get(printer.address).status()


def test_a_printer_that_is_off_says_it_could_not_be_reached(links):
    with pytest.raises(ElegooError, match="Couldn't reach the printer"):
        links.get("127.0.0.1:1").status()


def test_something_that_is_not_an_elegoo_printer_says_so(printer, links):
    with pytest.raises(ElegooError, match="Couldn't reach the printer"):
        links.get(f"127.0.0.1:{printer.upload_port}").status()


# ---- one connection ----


def test_everyone_who_looks_shares_one_connection(printer, links):
    with ThreadPoolExecutor(12) as pool:
        reports = list(pool.map(lambda _: links.get(printer.address).status(), range(24)))
    assert len(reports) == 24
    assert printer.connected == 1


def test_looking_and_telling_at_the_same_time_share_it_too(printer, links):
    link = links.get(printer.address)
    asked = [link.status, lambda: link.request(512, {"TimePeriod": 5000})] * 4
    with ThreadPoolExecutor(8) as pool:
        for done in [pool.submit(ask) for ask in asked]:
            done.result()
    assert printer.connected == 1


def test_a_link_that_was_let_go_can_be_used_again_at_once(printer, links):
    link = links.get(printer.address)
    for _ in range(3):
        assert link.status()["PrintInfo"]["Status"] == 0
        link.close()
        assert not link.connected


def test_the_connection_test_uses_the_shared_connection(row, printer):
    asyncio.run(elegoo_link.read_report(row))
    assert "idle" in asyncio.run(elegoo_link.check_connection(printer.address)).lower()
    assert printer.connected == 1


def test_a_printer_with_no_connection_left_says_what_to_do(printer, links):
    printer.extra_clients = 5
    with pytest.raises(ElegooError, match="too many connections"):
        links.get(printer.address).status()


def test_a_dropped_connection_is_made_again(printer, links):
    link = links.get(printer.address)
    link.status()
    printer.drop_everyone()
    wait_until(lambda: not link.connected)
    printer.state = 13
    assert link.status()["PrintInfo"]["Status"] == 13
    assert printer.connected == 2 and printer.most_at_once == 1


def test_a_connection_nobody_uses_is_let_go(printer):
    now = [1000.0]
    links = ElegooLinks(reply_wait=0.4, clock=lambda: now[0])
    links.get(printer.address).status()
    now[0] += 59
    links.reap()
    assert len(printer.clients) == 1
    now[0] += 2
    links.reap()
    wait_until(lambda: not printer.clients)


# ---- commands ----


@pytest.mark.parametrize(("action", "command", "before"), [("pause", 129, 13), ("resume", 131, 6), ("cancel", 130, 13)])
def test_pause_resume_and_cancel_are_sent_once(row, printer, action, command, before):
    printer.state = before
    asyncio.run(elegoo_link.control(row, action))
    assert printer.told(128, 129, 130, 131) == [command]


def test_after_a_command_the_status_is_asked_for_again(row, printer):
    printer.state = 13
    asyncio.run(elegoo_link.read_report(row))
    asyncio.run(elegoo_link.control(row, "pause"))
    assert asyncio.run(elegoo_link.read_report(row))["PrintInfo"]["Status"] == 6


def test_nothing_else_can_be_asked_of_the_printer(row, printer, links):
    for action in ("start", "gcode", "", "128"):
        with pytest.raises(ElegooError, match="Only pause, resume or cancel"):
            asyncio.run(elegoo_link.control(row, action))
    for command in (2, 255, 324, 403):
        with pytest.raises(ElegooError, match="not one Trident sends"):
            links.get(printer.address).request(command)
    assert set(printer.told()) <= {0, 1, 512}


def test_a_refused_command_is_an_error(row, printer):
    printer.state, printer.ack = 13, 1
    with pytest.raises(ElegooError, match="busy"):
        asyncio.run(elegoo_link.control(row, "pause"))


def test_a_command_with_no_answer_is_not_sent_again(row, printer):
    printer.state, printer.answers_commands = 13, False
    with pytest.raises(ElegooError, match="did not confirm"):
        asyncio.run(elegoo_link.control(row, "pause"))
    assert printer.told(129) == [129]


def test_a_connection_that_drops_ends_the_wait_for_an_answer(printer):
    links = ElegooLinks(reply_wait=20)
    link = links.get(printer.address)
    link.status()
    printer.answers_commands = False
    threading.Thread(target=lambda: (wait_until(lambda: printer.told(129)), printer.drop_everyone())).start()
    with pytest.raises(ElegooError, match="connection"):
        link.request(129)
    links.close_all()


# ---- sending a print ----


def test_a_file_is_stored_in_pieces_with_its_checksum_and_not_started(row, printer, tmp_path):
    path = _gcode(tmp_path, 2 * 1024 * 1024 + 123)
    _send(row, path)
    assert printer.files == {"bracket.gcode": path.read_bytes()}
    assert [(c["Offset"], c["size"]) for c in printer.chunks] == [
        ("0", "1048576"),
        ("1048576", "1048576"),
        ("2097152", "123"),
    ]
    for chunk in printer.chunks:
        assert chunk["path"] == "/uploadFile/upload" and chunk["Check"] == "1"
        assert chunk["S-File-MD5"] == hashlib.md5(path.read_bytes()).hexdigest()  # noqa: S324
        assert chunk["TotalSize"] == str(path.stat().st_size)
    assert len({c["Uuid"] for c in printer.chunks}) == 1
    assert printer.told(128) == []


@pytest.mark.parametrize("level", [True, False])
def test_a_print_is_started_when_asked_with_or_without_levelling(row, printer, tmp_path, level):
    _send(row, _gcode(tmp_path), start=True, level_bed=level)
    [(_, data)] = [c for c in printer.commands if c[0] == 128]
    assert data["Filename"] == "bracket.gcode" and data["path_prefix"] == "/local"
    assert data["Calibration_switch"] == (1 if level else 0)


def test_a_busy_printer_is_not_started_and_not_sent_the_file(row, printer, tmp_path):
    printer.state = 13
    with pytest.raises(ElegooError, match="not free"):
        _send(row, _gcode(tmp_path), start=True)
    assert printer.files == {} and printer.told(128) == []


def test_a_printer_that_got_busy_during_the_upload_is_not_started(row, printer, tmp_path, monkeypatch):
    upload = elegoo_link.upload

    def slow_upload(*args):
        upload(*args)
        printer.state = 13

    monkeypatch.setattr(elegoo_link, "upload", slow_upload)
    with pytest.raises(ElegooError, match="stored on the printer"):
        _send(row, _gcode(tmp_path), start=True)
    assert printer.told(128) == []


def test_a_file_can_be_stored_while_another_one_prints(row, printer, tmp_path):
    printer.state, printer.info["Filename"] = 13, "/local/other.gcode"
    _send(row, _gcode(tmp_path))
    assert list(printer.files) == ["bracket.gcode"]


def test_the_file_being_printed_is_never_written_over(row, printer, tmp_path):
    printer.state, printer.info["Filename"] = 6, "/local/bracket.gcode"
    with pytest.raises(ElegooError, match="same name"):
        _send(row, _gcode(tmp_path))
    assert printer.files == {}


def test_a_refused_upload_is_an_error_and_nothing_is_started(row, printer, tmp_path):
    printer.upload_code = "111111"
    with pytest.raises(ElegooError, match="did not accept the file"):
        _send(row, _gcode(tmp_path), start=True)
    assert len(printer.chunks) == 1 and printer.told(128) == []


def test_an_empty_file_is_not_sent(row, printer, tmp_path):
    with pytest.raises(ElegooError, match="empty"):
        _send(row, _gcode(tmp_path, 0))
    assert printer.chunks == []


def test_an_upload_that_cannot_connect_says_so(row, tmp_path, monkeypatch):
    monkeypatch.setattr(elegoo_link, "UPLOAD_PORT", 1)
    with pytest.raises(ElegooError, match="Couldn't send the file"):
        _send(row, _gcode(tmp_path))


@pytest.mark.parametrize(
    ("name", "stored"),
    [
        ("bracket", "bracket.gcode"),
        ("../../etc/passwd", "etc_passwd.gcode"),
        ("Größe 1", "Gr_e 1.gcode"),
        ("", "print.gcode"),
    ],
)
def test_the_name_on_the_printer_is_made_safe(name, stored):
    assert remote_name(name) == stored
