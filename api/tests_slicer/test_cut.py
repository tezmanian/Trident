"""The slicer has to take both halves of a model that was cut, as closed objects that print on their own."""

from __future__ import annotations

import subprocess
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).parent.parent / "tests"))
from mesh_shapes import box, joined, write_stl
from test_split import _extrusions, _slice, _upload, _within

from app.config import settings

pytestmark = pytest.mark.slicer

# A bar with a cavity along most of it.
_BAR = joined(box(0, 0, 0, 80, 20, 20), box(4, 4, 4, 72, 12, 12, inward=True))


def _cut(client, tmp_path, **options) -> tuple[str, list[dict]]:
    made = client.post(f"/models/{_upload(client, write_stl(tmp_path / 'bar.stl', _BAR))}/cut", json=options)
    assert made.status_code == 200, made.text
    model_id = made.json()["model_id"]
    return model_id, client.get(f"/models/{model_id}/plates").json()["objects"]


@pytest.mark.parametrize(
    ("options", "heights"),
    [
        ({"axis": "x", "at_mm": 30}, [20, 20]),
        ({"axis": "x", "at_mm": 30, "lay_flat": True}, [30, 50]),
        ({"axis": "z", "at_mm": 8}, [8, 12]),
        ({"axis": "x", "at_mm": 40, "tilt_deg": 30}, [20, 20]),
    ],
    ids=["across", "on the cut faces", "level", "at an angle"],
)
def test_both_halves_are_printed(client, tmp_path, options, heights):
    model_id, objects = _cut(client, tmp_path, **options)
    assert [o["name"] for o in objects] == ["bar_1", "bar_2"]
    moves = _extrusions(_slice(client, model_id, objects))
    assert [max(z for _, _, z in _within(moves, o)) for o in objects] == pytest.approx(heights, abs=0.21)


@pytest.mark.parametrize("options", [{"at_mm": 30, "keep": "first"}, {"at_mm": 40, "tilt_deg": 30, "keep": "second"}])
def test_the_slicer_finds_nothing_to_repair(client, tmp_path, options):
    model_id, _ = _cut(client, tmp_path, axis="x", **options)
    path = tmp_path / "half.3mf"
    path.write_bytes(client.get(f"/models/{model_id}/file").content)
    said = subprocess.run([settings.orcaslicer_bin, "--info", str(path)], capture_output=True, text=True).stdout
    assert "manifold = yes" in said and "open_edges" not in said and "facets_reversed" not in said, said
