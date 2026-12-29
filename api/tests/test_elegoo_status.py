"""What the printer page shows for a Centauri Carbon's status report."""

from __future__ import annotations

import pytest

from app.elegoo_status import active_file, is_free, status_from_elegoo


def _report(code: int | None, current: list[int] | None = None, **info):
    print_info = {} if code is None else {"Status": code}
    return {"CurrentStatus": [1] if current is None else current, "PrintInfo": {**print_info, **info}}


def test_a_print_under_way():
    status = status_from_elegoo(
        {
            "CurrentStatus": [1],
            "TempOfNozzle": 219.84,
            "TempTargetNozzle": 220,
            "TempOfHotbed": 60.1,
            "TempTargetHotbed": 60,
            "TempOfBox": 34.2,
            "TempTargetBox": 0,
            "PrintInfo": {
                "Status": 13,
                "Filename": "/local/bracket.gcode",
                "Progress": 42,
                "CurrentLayer": 63,
                "TotalLayer": 150,
                "CurrentTicks": 2280,
                "TotalTicks": 5400.5,
                "ErrNum": 0,
            },
        }
    )
    assert status == {
        "state": "printing",
        "state_message": "",
        "file": "bracket.gcode",
        "progress": 0.42,
        "layer": {"current": 63, "total": 150},
        "elapsed_s": 2280,
        "remaining_s": 3120,
        "temperatures": [
            {"name": "Nozzle", "kind": "nozzle", "current": 219.8, "target": 220},
            {"name": "Bed", "kind": "bed", "current": 60.1, "target": 60},
            {"name": "Chamber", "kind": "chamber", "current": 34.2, "target": None},
        ],
        "can": {"pause": True, "resume": False, "cancel": True},
    }


@pytest.mark.parametrize(
    ("code", "state", "can"),
    [
        (0, "standby", ""),
        (1, "printing", "cancel"),
        (5, "printing", ""),
        (6, "paused", "resume cancel"),
        (7, "printing", ""),
        (8, "cancelled", ""),
        (9, "complete", ""),
        (12, "printing", ""),
        (13, "printing", "pause cancel"),
        (14, "error", ""),
        (15, "printing", "cancel"),
        (16, "printing", "cancel"),
    ],
)
def test_each_state_and_what_can_be_done_in_it(code, state, can):
    status = status_from_elegoo(_report(code, Filename="a.gcode"))
    assert status["state"] == state
    assert {name for name, allowed in status["can"].items() if allowed} == set(can.split())


def test_what_the_printer_does_before_the_first_layer_is_said():
    assert status_from_elegoo(_report(15))["state_message"] == "Levelling the bed"
    assert status_from_elegoo(_report(16))["state_message"] == "Heating up"


def test_an_error_is_shown_with_its_number():
    assert status_from_elegoo(_report(14, ErrNum=3))["state_message"] == "The printer reported error 3"


def test_an_idle_printer_shows_no_print():
    status = status_from_elegoo(
        _report(0, current=[0], Filename="old.gcode", Progress=100, CurrentTicks=9, TotalTicks=9)
    )
    assert (status["file"], status["progress"], status["layer"], status["elapsed_s"]) == (None, None, None, None)
    assert status["remaining_s"] is None


def test_older_firmware_sends_temperatures_as_target_and_actual():
    status = status_from_elegoo({"TempOfNozzle": [220, 199.96], "PrintInfo": {"Status": 0}})
    assert status["temperatures"] == [{"name": "Nozzle", "kind": "nozzle", "current": 200.0, "target": 220}]


def test_missing_and_odd_values_are_unknown_not_errors():
    for report in (
        {},
        {"PrintInfo": None},
        _report(13, Progress="x", TotalLayer=0, TotalTicks=None),
        {"TempOfNozzle": [1]},
    ):
        status = status_from_elegoo(report)
        assert status["progress"] is None and status["layer"] is None and status["remaining_s"] is None


def test_a_state_trident_does_not_know_is_busy_if_the_printer_says_it_prints():
    assert status_from_elegoo(_report(99, current=[1]))["state"] == "printing"
    assert status_from_elegoo(_report(99, current=[0]))["state"] == "standby"


@pytest.mark.parametrize(
    ("report", "free"),
    [
        (_report(0, current=[0]), True),
        (_report(8, current=[0]), True),
        (_report(9, current=[0]), True),
        (_report(0, current=[1]), False),  # it says it prints, whatever the print says
        (_report(13), False),
        (_report(6), False),
        (_report(14, current=[0]), False),
        (_report(24, current=[0]), False),
        (_report(99, current=[0]), False),
        ({}, False),  # nothing known: not taken for free
    ],
)
def test_a_print_is_only_started_on_a_printer_that_says_it_is_free(report, free):
    assert is_free(report) is free


def test_the_file_a_print_reads_from_is_known_while_it_is_needed():
    assert active_file(_report(13, Filename="/local/a.gcode")) == "a.gcode"
    assert active_file(_report(6, Filename="a.gcode")) == "a.gcode"
    assert active_file(_report(9, current=[0], Filename="a.gcode")) is None
