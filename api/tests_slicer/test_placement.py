"""A model has to be printed at the position the user chose, on every bed."""

from __future__ import annotations

import re
import time

import pytest

from app import profiles

pytestmark = pytest.mark.slicer

# One with a blocked corner of the bed, one without.
PRINTERS = {
    "Elegoo Centauri Carbon 0.4 nozzle": "Elegoo PLA @ECC",
    "Creality K1 (0.4 nozzle)": "CR-PLA @K1C-all",
}


def _cube(size: float) -> bytes:
    """An OBJ of a cube."""
    corners = [(x, y, z) for x in (0, size) for y in (0, size) for z in (0, size)]
    faces = [(1, 3, 4, 2), (5, 6, 8, 7), (1, 2, 6, 5), (3, 7, 8, 4), (1, 5, 7, 3), (2, 4, 8, 6)]
    lines = [f"v {x} {y} {z}" for x, y, z in corners] + [f"f {a} {b} {c} {d}" for a, b, c, d in faces]
    return "\n".join(lines).encode()


def _wall_centre(gcode: str) -> tuple[float, float]:
    """The middle of what the outer walls cover."""
    at, outer, xs, ys = {"X": 0.0, "Y": 0.0}, False, [], []
    for line in gcode.splitlines():
        if line.startswith(";TYPE:"):
            outer = line == ";TYPE:Outer wall"
        elif line.startswith(("G0 ", "G1 ")):
            words = {k: float(v) for k, v in re.findall(r"([XYE])(-?[\d.]+)", line)}
            at.update({k: words[k] for k in ("X", "Y") if k in words})
            if outer and words.get("E", 0) > 0:
                xs.append(at["X"])
                ys.append(at["Y"])
    return (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2


@pytest.mark.parametrize("printer", PRINTERS)
@pytest.mark.parametrize("position", [(60, 150), (128, 100)])
def test_a_model_is_printed_where_it_was_put(client, printer, position):
    machine = profiles.catalog.get_by_name("machine", printer, None).data
    model_id = client.post("/models", files={"file": ("cube.obj", _cube(20))}).json()["model_id"]
    job = {
        "model_id": model_id,
        "printer_profile": printer,
        "process_profile": machine["default_print_profile"],
        "filament_profiles": [PRINTERS[printer]],
        "placement": {"x": position[0], "y": position[1]},
    }
    job_id = client.post("/jobs", json=job).json()["id"]
    end = time.time() + 100
    while (state := client.get(f"/jobs/{job_id}").json())["status"] not in ("succeeded", "failed"):
        assert time.time() < end
        time.sleep(0.3)
    assert state["status"] == "succeeded", state["error"]
    assert _wall_centre(client.get(f"/jobs/{job_id}/gcode").text) == pytest.approx(position, abs=0.1)
