"""An Elegoo Centauri Carbon's status message (SDCP v3) made into what the printer page shows.

The fields come out in the same shape as for a Klipper printer (klipper_status.py) and a Bambu one (bambu_status.py), so the one page shows all of
them. The message's fields and state codes are the ones documented by pycentauri (Apache-2.0, https://pypi.org/project/pycentauri/), which took them
from Elegoo's own elegoo-link SDK. A field that is missing or odd is treated as unknown, never as an error.
"""

from __future__ import annotations

import posixpath
from collections.abc import Mapping
from typing import Any

_RUNNING, _PAUSED = 13, 6

# PrintInfo.Status: what state each code is shown as, and what is said about it.
_STATES: dict[int, tuple[str, str]] = {
    0: ("standby", ""),
    1: ("printing", "Homing"),
    5: ("printing", "Pausing"),
    _PAUSED: ("paused", ""),
    7: ("printing", "Stopping"),
    8: ("cancelled", ""),
    9: ("complete", ""),
    10: ("printing", "Checking the file"),
    11: ("printing", "Checking the printer"),
    12: ("printing", "Resuming"),
    _RUNNING: ("printing", ""),
    14: ("error", ""),
    15: ("printing", "Levelling the bed"),
    16: ("printing", "Heating up"),
    17: ("printing", "Testing resonance"),
    18: ("printing", "Starting"),
    19: ("printing", "Starting"),
    20: ("printing", "Starting"),
    21: ("printing", "Starting"),
    22: ("printing", "Starting"),
}
_FREE = frozenset({0, 8, 9})
# On its way from one state to another: nothing is offered until it is there.
_CHANGING = frozenset({5, 7, 12})
_TEMPERATURES = (("Nozzle", "nozzle", "Nozzle"), ("Bed", "bed", "Hotbed"), ("Chamber", "chamber", "Box"))


def _number(value: object) -> float | None:
    return float(value) if isinstance(value, (int, float)) and not isinstance(value, bool) else None


def _print_info(report: Mapping[str, Any]) -> Mapping[str, Any]:
    info = report.get("PrintInfo")
    return info if isinstance(info, Mapping) else {}


def _code(report: Mapping[str, Any]) -> int | None:
    code = _number(_print_info(report).get("Status"))
    return None if code is None else int(code)


def _says_it_prints(report: Mapping[str, Any]) -> bool:
    current = report.get("CurrentStatus", report.get("CurrenStatus"))  # some firmware spells it that way
    return isinstance(current, list) and 1 in current


def _temperature(report: Mapping[str, Any], name: str, kind: str, key: str) -> dict[str, Any] | None:
    """One heater: newer firmware sends the actual and the target value apart, older firmware as a [target, actual] pair."""
    now, goal = report.get(f"TempOf{key}"), report.get(f"TempTarget{key}")
    if isinstance(now, list):
        goal, now = now if len(now) == 2 else (None, None)
    current, target = _number(now), _number(goal)
    if current is None:
        return None
    # A target of 0 is a heater that is off.
    return {"name": name, "kind": kind, "current": round(current, 1), "target": round(target, 1) if target else None}


def _file(report: Mapping[str, Any]) -> str | None:
    name = _print_info(report).get("Filename")
    return posixpath.basename(name) or None if isinstance(name, str) else None


def _progress(info: Mapping[str, Any]) -> float | None:
    percent = _number(info.get("Progress"))
    return None if percent is None else round(min(max(percent, 0), 100) / 100, 4)


def _layer(info: Mapping[str, Any]) -> dict[str, int] | None:
    layer, layers = _number(info.get("CurrentLayer")), _number(info.get("TotalLayer"))
    return {"current": int(layer), "total": int(layers)} if layer is not None and layers and layers > 0 else None


def _times(info: Mapping[str, Any], state: str) -> tuple[int | None, int | None]:
    """The seconds so far and the seconds left (the ticks of this printer are seconds)."""
    elapsed, total = _number(info.get("CurrentTicks")), _number(info.get("TotalTicks"))
    left = max(round(total - elapsed), 0) if state == "printing" and elapsed is not None and total else None
    return None if elapsed is None else round(elapsed), left


def _state(report: Mapping[str, Any]) -> tuple[str, str]:
    code = _code(report)
    if code in _STATES:
        state, message = _STATES[code]
    else:
        state, message = ("printing" if _says_it_prints(report) else "standby"), ""
    error = _number(_print_info(report).get("ErrNum"))
    return state, f"The printer reported error {int(error)}" if error else message


def is_free(report: Mapping[str, Any]) -> bool:
    """Whether a print can be started: only when the printer says so itself (idle, or its last print finished or cancelled)."""
    return _code(report) in _FREE and not _says_it_prints(report)


def active_file(report: Mapping[str, Any]) -> str | None:
    """The stored file the printer is reading from, or None when no print needs one."""
    return _file(report) if _state(report)[0] in ("printing", "paused") else None


def status_from_elegoo(report: Mapping[str, Any]) -> dict[str, Any]:
    """What the printer page shows for a Centauri Carbon's status (see the module's note); an empty one is an idle printer."""
    info, code = _print_info(report), _code(report)
    state, message = _state(report)
    shown = {} if state == "standby" else info
    elapsed, remaining = _times(shown, state)
    temperatures = (_temperature(report, *heater) for heater in _TEMPERATURES)
    return {
        "state": state,
        "state_message": message,
        "file": None if state == "standby" else _file(report),
        "progress": _progress(shown),
        "layer": _layer(shown),
        "elapsed_s": elapsed,
        "remaining_s": remaining,
        "temperatures": [t for t in temperatures if t],
        "can": {
            "pause": code == _RUNNING,
            "resume": code == _PAUSED,
            "cancel": state in ("printing", "paused") and code not in _CHANGING,
        },
    }
