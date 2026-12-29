"""The slicer has to take what splitting a model writes: every object where it was, painted as it was, printed on its own."""

from __future__ import annotations

import re
import sys
import time
import zipfile
from pathlib import Path

import pytest

from app import cli_runner, profiles
from app.threemf_objects import list_objects

sys.path.insert(0, str(Path(__file__).parent.parent / "tests"))
from mesh_shapes import box, joined, mesh_xml, write_3mf, write_stl

pytestmark = pytest.mark.slicer

PRINTER = "Creality K1 (0.4 nozzle)"
# A hollow box, a small one next to it, and one that floats.
_SET = joined(
    box(0, 0, 0, 20, 20, 20), box(4, 4, 4, 12, 12, 12, inward=True), box(40, 0, 0, 10, 10, 5), box(0, 40, 12, 10, 10, 5)
)


def _upload(client, path: Path) -> str:
    return client.post("/models", files={"file": (path.name, path.read_bytes())}).json()["model_id"]


def _split(client, path: Path, **options) -> tuple[str, list[dict]]:
    made = client.post(f"/models/{_upload(client, path)}/split", json=options)
    assert made.status_code == 200, made.text
    model_id = made.json()["model_id"]
    return model_id, client.get(f"/models/{model_id}/plates").json()["objects"]


def _slice(client, model_id: str, objects: list[dict], **options) -> str:
    """The G-code of the kept objects, which stay where the model has them (as the web app asks for it)."""
    kept = [o for o in objects if o["index"] not in options.get("excluded_objects", [])]
    x = [o["center_x_mm"] + side * o["width_mm"] / 2 for o in kept for side in (-1, 1)]
    y = [o["center_y_mm"] + side * o["depth_mm"] / 2 for o in kept for side in (-1, 1)]
    options["placement"] = {"x": (min(x) + max(x)) / 2, "y": (min(y) + max(y)) / 2}
    process = profiles.catalog.get_by_name("machine", PRINTER, None).data["default_print_profile"]
    chosen = {"printer_profile": PRINTER, "process_profile": process, "filament_profiles": ["CR-PLA @K1C-all"]}
    job = client.post("/jobs", json={"model_id": model_id, **chosen, **options})
    assert job.is_success, job.text
    job_id = job.json()["id"]
    end = time.time() + 100
    while (state := client.get(f"/jobs/{job_id}").json())["status"] not in ("succeeded", "failed"):
        assert time.time() < end
        time.sleep(0.3)
    assert state["status"] == "succeeded", state
    return client.get(f"/jobs/{job_id}/gcode").text


def _extrusions(gcode: str) -> list[tuple[float, float, float]]:
    """(x, y, z) of every extruding move of the walls."""
    at, wall, out = {"X": 0.0, "Y": 0.0, "Z": 0.0}, False, []
    for line in gcode.splitlines():
        if line.startswith(";TYPE:"):
            wall = "wall" in line.lower()
        if line.startswith(("G1 ", "G2 ", "G3 ", "G0 ")):
            words = dict(re.findall(r"([XYZE])(-?[\d.]+)", line))
            at.update({k: float(v) for k, v in words.items() if k in at})
            if wall and float(words.get("E", 0)) > 0:
                out.append((at["X"], at["Y"], at["Z"]))
    return out


def _within(moves, obj) -> list[tuple[float, float, float]]:
    return [
        m
        for m in moves
        if abs(m[0] - obj["center_x_mm"]) <= obj["width_mm"] / 2
        and abs(m[1] - obj["center_y_mm"]) <= obj["depth_mm"] / 2
    ]


def test_every_object_of_a_split_stl_is_printed_where_it_was(client, tmp_path):
    model_id, objects = _split(client, write_stl(tmp_path / "set.stl", _SET))
    assert [o["name"] for o in objects] == ["set_1", "set_2", "set_3"]
    assert objects[1]["center_x_mm"] - objects[0]["center_x_mm"] == pytest.approx(35, abs=0.01)
    moves = _extrusions(_slice(client, model_id, objects))
    tops = [max(z for _, _, z in _within(moves, o)) for o in objects]
    assert tops == pytest.approx([20, 5, 5], abs=0.21)  # the floating one was set down


def test_a_cavity_stays_hollow(client, tmp_path):
    model_id, objects = _split(client, write_stl(tmp_path / "set.stl", _SET))
    big = objects[0]
    middle = [m for m in _within(_extrusions(_slice(client, model_id, objects)), big) if 9 < m[2] < 11]
    inner = [m for m in middle if abs(abs(m[0] - big["center_x_mm"]) - 6.2) < 0.3]
    assert inner, "there is no wall around the cavity"


def test_one_object_can_be_left_out(client, tmp_path):
    model_id, objects = _split(client, write_stl(tmp_path / "set.stl", _SET))
    moves = _extrusions(_slice(client, model_id, objects, excluded_objects=[0]))
    assert not _within(moves, objects[0]) and _within(moves, objects[1]) and _within(moves, objects[2])


@pytest.mark.parametrize("through_slicer", [False, True], ids=["plain 3mf", "slicer's own 3mf"])
def test_the_slicer_reads_objects_and_paint_as_written(client, tmp_path, through_slicer):
    paint = {0: ' paint_color="8"', 40: ' paint_color="4"', 41: ' paint_supports="4"'}
    source = write_3mf(tmp_path / "p.3mf", f'<object id="1">{mesh_xml(_SET, paint)}</object>', '<item objectid="1"/>')
    if through_slicer:
        source = cli_runner.convert_model(source, tmp_path / "own.3mf")
    model_id, objects = _split(client, source, set_down=False)
    stored = tmp_path / "split.3mf"
    stored.write_bytes(client.get(f"/models/{model_id}/file").content)
    again = cli_runner.convert_model(stored, tmp_path / "again.3mf")
    seen = [(o.name, o.width_mm, o.depth_mm, o.height_mm) for o in list_objects(again)]
    # The slicer arranges a file it converts, which can change the order.
    assert sorted(seen) == [(o["name"], o["width_mm"], o["depth_mm"], o["height_mm"]) for o in objects]
    with zipfile.ZipFile(again) as zf:
        text = "".join(zf.read(n).decode() for n in zf.namelist() if n.endswith(".model"))
    assert (text.count('paint_color="'), text.count('paint_supports="')) == (2, 1)
