import io
import zipfile

import pytest
from mesh_shapes import box, joined, mesh_xml, write_3mf, write_stl

from app import cli_runner, split_objects
from app.routers import models as models_router
from app.routers.models import resolve_model_original_name


def test_upload_rejects_unknown_extension(client):
    resp = client.post("/models", files={"file": ("model.txt", io.BytesIO(b"not a model"), "text/plain")})
    assert resp.status_code == 400


def test_upload_accepts_stl(client, data_dirs):
    resp = client.post("/models", files={"file": ("cube.stl", io.BytesIO(b"fake stl bytes"), "model/stl")})
    assert resp.status_code == 200
    body = resp.json()
    assert body["filename"] == "cube.stl"
    model_id = body["model_id"]
    assert (data_dirs["models"] / f"{model_id}.stl").exists()
    assert resolve_model_original_name(model_id) == "cube.stl"


def test_resolve_model_original_name_missing_returns_none():
    assert resolve_model_original_name("no-such-model-id") is None


def test_get_model_file_returns_original_bytes(client):
    model_id = client.post("/models", files={"file": ("cube.stl", io.BytesIO(b"fake stl bytes"), "model/stl")}).json()[
        "model_id"
    ]

    resp = client.get(f"/models/{model_id}/file")
    assert resp.status_code == 200
    assert resp.content == b"fake stl bytes"
    assert 'filename="cube.stl"' in resp.headers["content-disposition"]


def test_get_model_file_404s_for_unknown_model(client):
    assert client.get("/models/does-not-exist/file").status_code == 404


def test_plates_endpoint_synthetic_single_plate_for_non_3mf(client):
    model_id = client.post("/models", files={"file": ("cube.stl", io.BytesIO(b"fake stl bytes"), "model/stl")}).json()[
        "model_id"
    ]

    resp = client.get(f"/models/{model_id}/plates")
    assert resp.status_code == 200
    body = resp.json()
    assert body["plates"] == [{"index": 1, "name": None, "object_count": None, "thumbnail": None}]
    assert body["extruder_indices"] == []


def _build_multiplate_3mf() -> bytes:
    buf = io.BytesIO()
    xml = """
    <config>
      <object id="1"><metadata key="extruder" value="1"/></object>
      <object id="2"><metadata key="extruder" value="2"/></object>
      <plate>
        <metadata key="plater_id" value="1"/>
        <metadata key="plater_name" value="Plate A"/>
        <model_instance><metadata key="object_id" value="1"/></model_instance>
      </plate>
      <plate>
        <metadata key="plater_id" value="2"/>
        <metadata key="plater_name" value="Plate B"/>
        <model_instance><metadata key="object_id" value="2"/></model_instance>
      </plate>
    </config>
    """
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("3D/3dmodel.model", "<model/>")
        zf.writestr("Metadata/model_settings.config", xml)
    return buf.getvalue()


def test_plates_endpoint_parses_multiplate_3mf(client):
    model_id = client.post(
        "/models", files={"file": ("project.3mf", io.BytesIO(_build_multiplate_3mf()), "model/3mf")}
    ).json()["model_id"]

    resp = client.get(f"/models/{model_id}/plates")
    assert resp.status_code == 200
    body = resp.json()
    assert [p["index"] for p in body["plates"]] == [1, 2]
    assert [p["name"] for p in body["plates"]] == ["Plate A", "Plate B"]
    assert body["extruder_indices"] == [1, 2]


def test_plates_endpoint_404s_for_unknown_model(client):
    assert client.get("/models/does-not-exist/plates").status_code == 404


def test_upload_reports_repairable_stl(client, tmp_path):
    from test_meshcheck import _T, _binary

    path = _binary(tmp_path, "dup.stl", [*_T, _T[0]])
    resp = client.post("/models", files={"file": ("dup.stl", path.read_bytes(), "model/stl")})
    assert resp.status_code == 200
    assert resp.json()["mesh_report"]["fixed"] == ["1 duplicate face removed"]


def test_upload_of_clean_stl_has_no_report(client, tmp_path):
    from test_meshcheck import _T, _binary

    path = _binary(tmp_path, "ok.stl", _T)
    resp = client.post("/models", files={"file": ("ok.stl", path.read_bytes(), "model/stl")})
    assert resp.json()["mesh_report"] is None


def _upload(client, name: str, data: bytes) -> str:
    return client.post("/models", files={"file": (name, io.BytesIO(data), "model/stl")}).json()["model_id"]


_APART = joined(box(0, 0, 0, 10, 10, 10), box(20, 0, 5, 5, 6, 7))


def _set_3mf(tmp_path) -> bytes:
    path = tmp_path / "set.3mf"
    write_3mf(path, f'<object id="1">{mesh_xml(_APART)}</object>', '<item objectid="1"/>')
    return path.read_bytes()


def test_the_parts_of_an_stl_are_listed_without_the_slicer(client, tmp_path, monkeypatch):
    monkeypatch.setattr(cli_runner, "convert_model", lambda *a, **k: pytest.fail("the slicer is not needed"))
    model_id = _upload(client, "bracket.stl", write_stl(tmp_path / "a.stl", _APART).read_bytes())
    [found] = client.get(f"/models/{model_id}/parts").json()
    assert [(p["name"], p["height_mm"], p["above_plate_mm"]) for p in found["parts"]] == [
        ("bracket_1", 10, 0),
        ("bracket_2", 7, 5),
    ]


def test_splitting_makes_a_new_model_and_keeps_the_upload(client, tmp_path):
    data = _set_3mf(tmp_path)
    model_id = _upload(client, "set.3mf", data)
    made = client.post(f"/models/{model_id}/split", json={}).json()
    assert made["filename"] == "set.3mf" and made["model_id"] != model_id and made["overlapping"] == []
    listed = client.get(f"/models/{made['model_id']}/plates").json()["objects"]
    assert [o["name"] for o in listed] == ["Object 1_1", "Object 1_2"]
    assert client.get(f"/models/{model_id}/file").content == data


def test_an_stl_is_converted_first_and_its_objects_get_its_name(client, tmp_path, monkeypatch):
    def convert(source, dest, **_options):
        assert source.suffix == ".stl"
        dest.write_bytes(_set_3mf(tmp_path))
        return dest

    monkeypatch.setattr(cli_runner, "convert_model", convert)
    model_id = _upload(client, "bracket.stl", write_stl(tmp_path / "a.stl", _APART).read_bytes())
    made = client.post(f"/models/{model_id}/split", json={"set_down": False}).json()
    with zipfile.ZipFile(io.BytesIO(client.get(f"/models/{made['model_id']}/file").content)) as zf:
        assert 'transform="1 0 0 0 1 0 0 0 1 0 0 -5"' not in zf.read("3D/3dmodel.model").decode()
    listed = client.get(f"/models/{made['model_id']}/plates").json()["objects"]
    assert [o["name"] for o in listed] == ["bracket_1", "bracket_2"] and made["filename"] == "bracket.3mf"


def test_what_cannot_be_split_is_a_422_and_leaves_nothing_behind(client, tmp_path, data_dirs):
    cube = write_3mf(
        tmp_path / "c.3mf", f'<object id="1">{mesh_xml(box(0, 0, 0, 1, 1, 1))}</object>', '<item objectid="1"/>'
    )
    whole = _upload(client, "cube.3mf", cube.read_bytes())
    broken = _upload(client, "broken.3mf", b"not a zip")
    stored = sorted(p.name for p in data_dirs["models"].glob("*.3mf"))
    answers = [client.post(f"/models/{i}/split", json={}) for i in (whole, broken)]
    answers += [client.get(f"/models/{broken}/parts"), client.get(f"/models/{_upload(client, 'x.stl', b'x')}/parts")]
    assert [a.status_code for a in answers] == [422] * 4
    assert "nothing to split" in answers[0].json()["detail"]
    assert sorted(p.name for p in data_dirs["models"].glob("*.3mf")) == stored


def test_a_split_that_fails_halfway_leaves_nothing_behind(client, tmp_path, data_dirs, monkeypatch):
    def fail(_source, dest, **_options):
        dest.write_bytes(b"half")
        raise ValueError("broken off")

    model_id = _upload(client, "set.3mf", _set_3mf(tmp_path))
    before = set(data_dirs["models"].iterdir())
    monkeypatch.setattr(split_objects, "split_3mf", fail)
    assert client.post(f"/models/{model_id}/split", json={}).status_code == 422
    assert set(data_dirs["models"].iterdir()) == before


def test_someone_elses_model_cannot_be_split(client, tmp_path, monkeypatch):
    model_id = _upload(client, "set.3mf", _set_3mf(tmp_path))
    monkeypatch.setattr(models_router, "resolve_model_owner", lambda _id: "somebody-else")
    assert client.get(f"/models/{model_id}/parts").status_code == 404
    assert client.post(f"/models/{model_id}/split", json={}).status_code == 404
