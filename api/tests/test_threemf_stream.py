import io
import xml.etree.ElementTree as ET
import zipfile

import pytest
from mesh_shapes import box, mesh_xml, sub_model, write_3mf

from app import threemf_stream
from app.threemf_stream import Edit, ModelFiles, copy_edited

_ROOT = "3D/3dmodel.model"


def _files(path):
    return ModelFiles(zipfile.ZipFile(path))


def _model(tmp_path, resources, build='<item objectid="1"/>', **more):
    return write_3mf(tmp_path / "m.3mf", resources, build, **more)


def test_a_scan_says_how_objects_are_built_and_how_big_they_are(tmp_path):
    cube = f'<object id="1">{mesh_xml(box(1, 2, 3, 10, 20, 30))}</object>'
    both = '<object id="2"><components><component objectid="1" transform="1 0 0 0 1 0 0 0 1 5 0 0"/><component p:path="/3D/a.model" objectid="7"/></components></object>'
    scan = _files(_model(tmp_path, cube + both)).scan(_ROOT)
    assert scan.objects["1"].box == ((1, 2, 3), (11, 22, 33)) and scan.objects["1"].components is None
    parts = scan.objects["2"].components
    assert [(c.path, c.object_id, c.transform[9]) for c in parts] == [(_ROOT, "1", 5), ("3D/a.model", "7", 0)]


def test_the_box_of_a_long_mesh_covers_all_of_it(tmp_path, monkeypatch):
    monkeypatch.setattr(threemf_stream, "_POINTS_AT_ONCE", 2)
    path = _model(tmp_path, f'<object id="1">{mesh_xml(box(1, 2, 3, 10, 20, 30))}</object>')
    assert _files(path).scan(_ROOT).objects["1"].box == ((1, 2, 3), (11, 22, 33))


def test_an_empty_element_at_the_end_of_an_object_is_not_taken_for_its_end(tmp_path):
    path = _model(tmp_path, '<object id="1"><mesh/></object><object id="2"/>')
    raw = zipfile.ZipFile(path).read(_ROOT)
    objects = _files(path).scan(_ROOT).objects
    assert [raw[o.start : o.end] for o in objects.values()] == [b'<object id="1"><mesh/></object>', b'<object id="2"/>']


def test_what_a_triangle_says_in_another_namespace_is_left_out(tmp_path):
    paint = {0: ' p:note="x" paint_color="4"', 1: ' p:note="x"'}
    path = _model(tmp_path, f'<object id="1">{mesh_xml(box(0, 0, 0, 1, 1, 1), paint)}</object>')
    mesh = _files(path).meshes(_ROOT, {"1"})["1"]
    assert mesh.extras == [(("paint_color", "4"),)] and mesh.extra.tolist()[:3] == [1, 0, 0]


@pytest.mark.parametrize("chunk", [1, 7, 64, 1 << 20])
def test_a_scan_knows_where_each_element_is(tmp_path, monkeypatch, chunk):
    # The window kept for looking back is two chunks, and a closing tag has to fit into it.
    monkeypatch.setattr(threemf_stream, "_CHUNK", max(chunk, 16))
    resources = f'<object id="1">{mesh_xml(box(0, 0, 0, 1, 1, 1))}</object >\n<object id="2"/><object id="3"><components><component objectid="1"/></components></object>'
    build = '<item objectid="1"/><item objectid="3" ></item> <item objectid="2"/>'
    path = _model(tmp_path, resources, build)
    raw = zipfile.ZipFile(path).read(_ROOT)
    scan = _files(path).scan(_ROOT)
    texts = {k: raw[o.start : o.end].decode() for k, o in scan.objects.items()}
    assert texts["1"].startswith('<object id="1">') and texts["1"].endswith("</object >")
    assert texts["2"] == '<object id="2"/>'
    assert texts["3"].startswith('<object id="3">') and texts["3"].endswith("</components></object>")
    items = [raw[i.start : i.end].decode() for i in scan.items]
    assert items == ['<item objectid="1"/>', '<item objectid="3" ></item>', '<item objectid="2"/>']
    assert raw[scan.resources_end :].startswith(b"</resources>")


def test_a_mesh_keeps_what_its_triangles_say(tmp_path):
    paint = {3: ' paint_color="4"', 5: ' paint_color="4"', 7: ' pid="9" p1="1"'}
    path = _model(tmp_path, f'<object id="1">{mesh_xml(box(0, 0, 0, 1, 1, 1), paint)}</object>')
    mesh = _files(path).meshes(_ROOT, {"1"})["1"]
    assert mesh.vertices.shape == (8, 3) and mesh.triangles.shape == (12, 3)
    said = [mesh.extras[n - 1] if n else () for n in mesh.extra.tolist()]
    assert said[3] == said[5] == (("paint_color", "4"),) and said[7] == (("pid", "9"), ("p1", "1"))
    assert sum(1 for s in said if s) == 3


@pytest.mark.parametrize(
    "triangle", ['<triangle v1="0" v2="1" v3="9"/>', '<triangle v1="0" v2="1" v3="-1"/>', '<triangle v1="0" v2="1"/>']
)
def test_a_triangle_with_a_wrong_corner_is_an_error(tmp_path, triangle):
    mesh = f'<mesh><vertices>{'<vertex x="0" y="0" z="0"/>' * 3}</vertices><triangles>{triangle}</triangles></mesh>'
    with pytest.raises(ValueError, match="corner"):
        _files(_model(tmp_path, f'<object id="1">{mesh}</object>')).meshes(_ROOT, {"1"})


def test_entities_are_refused(tmp_path):
    path = tmp_path / "bomb.3mf"
    with zipfile.ZipFile(path, "w") as zf:
        zf.writestr(_ROOT, '<?xml version="1.0"?><!DOCTYPE m [<!ENTITY a "aaaa">]><model>&a;</model>')
    with pytest.raises(ValueError):
        _files(path).scan(_ROOT)


def test_a_broken_file_is_a_parse_error_and_left_out_of_the_readable_ones(tmp_path):
    path = _model(tmp_path, '<object id="1"/>', files={"3D/b.model": "<model><", "3D/c.model": sub_model("")})
    files = _files(path)
    with pytest.raises(ET.ParseError):
        files.scan("3D/b.model")
    assert len(files.readable()) == 2


def test_copying_with_edits_replaces_only_those_bytes(monkeypatch):
    monkeypatch.setattr(threemf_stream, "_CHUNK", 3)
    out = io.BytesIO()
    copy_edited(io.BytesIO(b"0123456789"), out, [Edit(7, 7, [b"in"]), Edit(2, 5, [b"A", b"B"]), Edit(9, 10)])
    assert out.getvalue() == b"01AB56in78"
