"""Cutting an object of a 3MF in two: what the new file says."""

import zipfile

import pytest
from defusedxml import ElementTree as DET
from mesh_shapes import box, joined, mesh_xml, write_3mf, write_stl

from app import cut_object
from app.schemas import CutRequest
from app.threemf_objects import _Objects, _read_items, list_objects
from app.threemf_stream import ModelFiles

_AT = "1 0 0 0 1 0 0 0 1"
_BAR = box(0, 0, 0, 100, 20, 10)


def _plain(tmp_path, mesh=_BAR, paint=None, item=f"{_AT} 50 60 0", **more):
    return write_3mf(
        tmp_path / "bar.3mf",
        f'<object id="1" name="bar">{mesh_xml(mesh, paint)}</object>{more.pop("resources", "")}',
        f'<item objectid="1" transform="{item}"/>{more.pop("build", "")}',
        more.pop("settings", None),
    )


def _cut(source, tmp_path, **options):
    out = tmp_path / "out.3mf"
    options = {"axis": "x", "at_mm": 30, **options}
    overlapping = cut_object.cut_3mf(source, out, CutRequest(**options))
    return out, overlapping


def _sizes(path):
    return [(o.name, o.width_mm, o.depth_mm, o.height_mm) for o in list_objects(path)]


def _boxes(path):
    with zipfile.ZipFile(path) as zf:
        return [i.box for i in _read_items(_Objects(ModelFiles(zf)))]


def _meshes(path):
    """The transform of each object on the plate, with the corners of its mesh."""
    with zipfile.ZipFile(path) as zf:
        files = ModelFiles(zf)
        scan = files.scan("3D/3dmodel.model")
        parts = [(item, (scan.objects[item.object_id].components or [])[0]) for item in scan.items]
        return [(i.transform, files.meshes(p.path, {p.object_id})[p.object_id].vertices) for i, p in parts]


def test_both_halves_are_objects_next_to_each_other(tmp_path):
    out, overlapping = _cut(_plain(tmp_path), tmp_path)
    assert _sizes(out) == [("bar_1", 30, 20, 10), ("bar_2", 70, 20, 10)]
    first, second = _boxes(out)
    gap = max(second[0][a] - first[1][a] for a in (0, 1))
    assert gap == pytest.approx(cut_object.GAP_MM)
    # together they are where the object was
    low, high = [min(first[0][a], second[0][a]) for a in (0, 1)], [max(first[1][a], second[1][a]) for a in (0, 1)]
    assert [(a + b) / 2 for a, b in zip(low, high, strict=True)] == pytest.approx([100, 70])
    assert overlapping == []


def test_the_halves_are_put_where_they_take_the_least_room(tmp_path):
    out, _ = _cut(_plain(tmp_path), tmp_path, at_mm=50)
    first, second = _boxes(out)
    assert second[0][1] > first[1][1], "a long bar's halves belong side by side, not in a row"


@pytest.mark.parametrize(("keep", "expected"), [("first", ("bar_1", 30, 20, 10)), ("second", ("bar_2", 70, 20, 10))])
def test_only_one_half_can_be_kept(tmp_path, keep, expected):
    out, _ = _cut(_plain(tmp_path), tmp_path, keep=keep)
    assert _sizes(out) == [expected]
    assert (_boxes(out)[0][0][0] + _boxes(out)[0][1][0]) / 2 == pytest.approx(100)


def test_a_level_cut_puts_the_upper_half_down(tmp_path):
    out, _ = _cut(_plain(tmp_path), tmp_path, axis="z", at_mm=4)
    assert _sizes(out) == [("bar_1", 100, 20, 4), ("bar_2", 100, 20, 6)]
    assert [b[0][2] for b in _boxes(out)] == pytest.approx([0, 0])


def test_the_halves_can_lie_on_their_cut_faces(tmp_path):
    out, _ = _cut(_plain(tmp_path), tmp_path, lay_flat=True)
    assert _sizes(out) == [("bar_1", 10, 20, 30), ("bar_2", 10, 20, 70)]


@pytest.mark.parametrize(
    "item", [f"{_AT} 50 60 0", "0 2 0 -2 0 0 0 0 2 100 0 0"], ids=["as it is", "turned and larger"]
)
def test_a_half_on_a_tilted_cut_face_has_its_real_size(tmp_path, item):
    """The size of an object that is turned in the file is only an estimate, so the mesh itself has to be turned."""
    larger = 1 if item.startswith(_AT) else 2
    axis = "x" if larger == 1 else "y"
    options = {"axis": axis, "at_mm": 50 * larger, "tilt_deg": 45, "lay_flat": True}
    out, _ = _cut(_plain(tmp_path, item=item), tmp_path, **options)
    across, height = 65 / 2**0.5 * larger, 55 / 2**0.5 * larger
    expected = sorted([across, 20 * larger, height])
    for _name, *size in _sizes(out):
        assert sorted(size) == pytest.approx(expected, abs=0.02) and size[2] == pytest.approx(height, abs=0.02)
    for transform, points in _meshes(out):
        assert (abs(cut_object.transformed(transform, points)[:, 2]) < 1e-4).sum() >= 4


@pytest.mark.parametrize(
    ("options", "wedge"),
    [
        ({"axis": "x", "at_mm": 96, "tilt_deg": 45}, [9, 20, 9]),
        ({"axis": "z", "at_mm": 9, "tilt_deg": 5.710593}, [60, 20, 6]),  # 1 in 10
    ],
)
def test_which_way_a_tilted_cut_leans(tmp_path, options, wedge):
    """Either cut leaves a wedge along the upper right edge of the bar as the second half."""
    out, _ = _cut(_plain(tmp_path), tmp_path, **options)
    assert _sizes(out)[1][1:] == pytest.approx(wedge, abs=0.01)
    _, (_, points) = _meshes(out)
    assert points[:, 0].max() == 100 and points[:, 2].max() == 10
    assert points[points[:, 0] == points[:, 0].min()][:, 2].min() == pytest.approx(10)


def test_the_place_is_measured_on_the_object_as_it_stands(tmp_path):
    """Turned a quarter on the plate, twice as big: the object's length is along Y."""
    source = _plain(tmp_path, item="0 2 0 -2 0 0 0 0 2 100 0 0")
    out, _ = _cut(source, tmp_path, axis="y", at_mm=50)
    assert _sizes(out) == [("bar_1", 40, 50, 20), ("bar_2", 40, 150, 20)]


def test_paint_stays_but_not_a_pattern_inside_a_cut_triangle(tmp_path):
    # 0 is a whole triangle of the end at x=0 after the cut; 4 and 5 are cut
    paint = {10: ' paint_color="8"', 4: ' paint_color="4"', 5: ' paint_color="843" paint_supports="4"'}
    out, _ = _cut(_plain(tmp_path, paint=paint), tmp_path, keep="first")
    with zipfile.ZipFile(out) as zf:
        text = zf.read("3D/3dmodel.model").decode()
    assert text.count('paint_color="8"') == 1
    assert text.count('paint_color="4"') >= 1 and "843" not in text
    assert text.count('paint_supports="4"') >= 1


def test_the_cut_face_has_no_paint(tmp_path):
    source = _plain(tmp_path, paint={10: ' paint_color="8"', 11: ' paint_color="8"'})
    counts = []
    for keep in ("first", "second"):
        with zipfile.ZipFile(_cut(source, tmp_path, keep=keep)[0]) as zf:
            counts.append(zf.read("3D/3dmodel.model").count(b"paint_color"))
    assert sorted(counts) == [0, 2]  # one end of the bar is painted


def test_other_objects_and_their_settings_stay(tmp_path):
    settings = (
        '<object id="1"><metadata key="name" value="Bar"/><metadata key="wall_loops" value="4"/>'
        '<part id="1" subtype="normal_part"><metadata key="extruder" value="2"/></part></object>'
        '<object id="7"><metadata key="name" value="Other"/></object>'
    )
    other = {"resources": f'<object id="7">{mesh_xml(box(0, 0, 0, 5, 5, 5))}</object>'}
    source = _plain(tmp_path, **other, build=f'<item objectid="7" transform="{_AT} 100 90 0"/>', settings=settings)
    out, overlapping = _cut(source, tmp_path, at_mm=50)
    assert [n for n, *_ in _sizes(out)] == ["Bar_1", "Bar_2", "Other"]
    assert overlapping == [("Bar_2", "Other")]
    with zipfile.ZipFile(out) as zf:
        root = DET.fromstring(zf.read("Metadata/model_settings.config"))
    assert [m.get("value") for m in root.iter("metadata") if m.get("key") == "wall_loops"] == ["4", "4"]
    assert [m.get("value") for m in root.iter("metadata") if m.get("key") == "extruder"] == ["2", "2"]


def test_one_copy_of_an_object_can_be_cut(tmp_path):
    out, _ = _cut(_plain(tmp_path, build=f'<item objectid="1" transform="{_AT} 0 200 0"/>'), tmp_path, object=1)
    assert [n for n, *_ in _sizes(out)] == ["Object 1", "bar_1", "bar_2"]


def _two_parts(tmp_path, subtype="normal_part"):
    parts = "".join(f'<object id="{i}">{mesh_xml(box(i * 10, 0, 0, 5, 5, 5))}</object>' for i in (1, 2))
    whole = '<object id="3"><components><component objectid="1"/><component objectid="2"/></components></object>'
    settings = f'<object id="3"><part id="1" subtype="normal_part"/><part id="2" subtype="{subtype}"/></object>'
    return write_3mf(tmp_path / "two.3mf", parts + whole, '<item objectid="3"/>', settings)


@pytest.mark.parametrize(
    ("make", "reason"),
    [
        (lambda p: _plain(p, mesh=(_BAR[0], _BAR[1][1:])), "3 open edges"),
        (_two_parts, "Split it into objects first"),
        (lambda p: _two_parts(p, "modifier_part"), "modifiers or support blockers"),
        (_plain, None),
    ],
    ids=["open", "several parts", "modifier", "fine"],
)
def test_what_cannot_be_cut_says_why(tmp_path, make, reason):
    source = make(tmp_path)
    [found] = cut_object.check_3mf(source)
    if reason is None:
        assert found.reason is None
        return
    assert reason in (found.reason or "")
    with pytest.raises(ValueError, match=reason):
        _cut(source, tmp_path, at_mm=3)


def test_an_object_that_is_not_there(tmp_path):
    with pytest.raises(ValueError, match="no such object"):
        _cut(_plain(tmp_path), tmp_path, object=1)


def test_an_stl_is_checked_without_the_slicer(tmp_path):
    [fine] = cut_object.check_stl(write_stl(tmp_path / "a.stl", _BAR), "a")
    assert (fine.name, fine.reason) == ("a", None)
    [bad] = cut_object.check_stl(write_stl(tmp_path / "b.stl", (_BAR[0], _BAR[1][1:])), "b")
    assert "3 open edges" in (bad.reason or "")
    # the slicer turns a face that looks the wrong way around itself
    turned = (_BAR[0], [_BAR[1][0][::-1], *_BAR[1][1:]])
    assert cut_object.check_stl(write_stl(tmp_path / "c.stl", turned), "c")[0].reason is None


def test_two_separate_bodies_in_one_mesh_are_both_cut(tmp_path):
    source = _plain(tmp_path, mesh=joined(_BAR, box(0, 40, 0, 100, 10, 10)))
    out, _ = _cut(source, tmp_path)
    assert _sizes(out) == [("bar_1", 30, 50, 10), ("bar_2", 70, 50, 10)]
