"""Cutting an object through the API."""

import io
import zipfile

import pytest
from mesh_shapes import box, mesh_xml, write_3mf, write_stl

from app import cli_runner, cut_object
from app.routers import models as models_router

_BAR = box(0, 0, 0, 100, 20, 10)


def _bar(tmp_path, mesh=_BAR) -> bytes:
    return write_3mf(
        tmp_path / "b.3mf", f'<object id="1">{mesh_xml(mesh)}</object>', '<item objectid="1"/>'
    ).read_bytes()


def _upload(client, name: str, data: bytes) -> str:
    return client.post("/models", files={"file": (name, io.BytesIO(data))}).json()["model_id"]


def _objects(client, model_id: str) -> list:
    return client.get(f"/models/{model_id}/plates").json()["objects"]


def test_cutting_makes_a_new_model_and_keeps_the_upload(client, tmp_path):
    data = _bar(tmp_path)
    model_id = _upload(client, "bar.3mf", data)
    assert client.get(f"/models/{model_id}/cut-check").json() == [{"index": 0, "name": "Object 1", "reason": None}]
    made = client.post(f"/models/{model_id}/cut", json={"axis": "x", "at_mm": 40}).json()
    assert made["filename"] == "bar.3mf" and made["model_id"] != model_id and made["overlapping"] == []
    assert [(o["name"], o["width_mm"]) for o in _objects(client, made["model_id"])] == [
        ("Object 1_1", 40),
        ("Object 1_2", 60),
    ]
    assert client.get(f"/models/{model_id}/file").content == data


def test_an_stl_is_converted_first_and_the_halves_get_its_name(client, tmp_path, monkeypatch):
    model_id = _upload(client, "shelf.stl", write_stl(tmp_path / "a.stl", _BAR).read_bytes())
    monkeypatch.setattr(cli_runner, "convert_model", lambda *a, **k: pytest.fail("the slicer is not needed to check"))
    assert client.get(f"/models/{model_id}/cut-check").json()[0]["name"] == "shelf"

    def convert(_source, dest, **_options):
        dest.write_bytes(_bar(tmp_path))
        return dest

    monkeypatch.setattr(cli_runner, "convert_model", convert)
    made = client.post(f"/models/{model_id}/cut", json={"at_mm": 5}).json()
    assert [o["name"] for o in _objects(client, made["model_id"])] == ["shelf_1", "shelf_2"]


def test_what_cannot_be_cut_is_a_422_and_leaves_nothing_behind(client, tmp_path, data_dirs):
    model_id = _upload(client, "bar.3mf", _bar(tmp_path))
    broken = _upload(client, "open.3mf", _bar(tmp_path, (_BAR[0], _BAR[1][1:])))
    unreadable = _upload(client, "x.stl", b"x")
    before = set(data_dirs["models"].iterdir())
    answers = [
        client.post(f"/models/{model_id}/cut", json={"axis": "x", "at_mm": 100}),
        client.post(f"/models/{broken}/cut", json={"at_mm": 5}),
        client.get(f"/models/{unreadable}/cut-check"),
    ]
    assert [a.status_code for a in answers] == [422] * 3
    assert "does not go through" in answers[0].json()["detail"] and "open edges" in answers[1].json()["detail"]
    assert "open edges" in client.get(f"/models/{broken}/cut-check").json()[0]["reason"]
    assert set(data_dirs["models"].iterdir()) == before


@pytest.mark.parametrize("wrong", [{}, {"at_mm": 0}, {"at_mm": 5, "tilt_deg": 80}, {"at_mm": 5, "axis": "w"}])
def test_a_cut_that_makes_no_sense_is_refused(client, tmp_path, wrong):
    model_id = _upload(client, "bar.3mf", _bar(tmp_path))
    assert client.post(f"/models/{model_id}/cut", json=wrong).status_code == 422


def test_a_cut_that_fails_halfway_leaves_nothing_behind(client, tmp_path, data_dirs, monkeypatch):
    def fail(_source, dest, *_rest):
        dest.write_bytes(b"half")
        raise zipfile.BadZipFile("broken off")

    model_id = _upload(client, "bar.3mf", _bar(tmp_path))
    before = set(data_dirs["models"].iterdir())
    monkeypatch.setattr(cut_object, "cut_3mf", fail)
    assert client.post(f"/models/{model_id}/cut", json={"at_mm": 5}).status_code == 422
    assert set(data_dirs["models"].iterdir()) == before


def test_someone_elses_model_cannot_be_cut(client, tmp_path, monkeypatch):
    model_id = _upload(client, "bar.3mf", _bar(tmp_path))
    monkeypatch.setattr(models_router, "resolve_model_owner", lambda _id: "somebody-else")
    assert client.get(f"/models/{model_id}/cut-check").status_code == 404
    assert client.post(f"/models/{model_id}/cut", json={"at_mm": 5}).status_code == 404
