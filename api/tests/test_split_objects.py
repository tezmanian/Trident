import re
import zipfile

import pytest
from defusedxml import ElementTree as DET
from mesh_shapes import NS, box, joined, mesh_xml, sub_model, write_3mf, write_stl

from app import split_objects, threemf
from app.threemf_objects import _Objects, _read_items, list_objects
from app.threemf_stream import ModelFiles

_ROOT = "3D/3dmodel.model"
_TWO = joined(box(0, 0, 0, 10, 10, 10), box(20, 0, 5, 5, 6, 7))
_AT = "1 0 0 0 1 0 0 0 1"


_PART = '<part id="1" subtype="normal_part"><metadata key="source_file" value="old.stl"/><metadata key="wall_loops" value="4"/></part>'


def _object(object_id, name="Set", parts=_PART, more=""):
    return f'<object id="{object_id}"><metadata key="name" value="{name}"/><metadata key="extruder" value="2"/>{more}{parts}</object>'


def _plate(*instances, number=1):
    listed = "".join(
        f'<model_instance><metadata key="object_id" value="{i}"/><metadata key="instance_id" value="{n}"/>'
        f'<metadata key="identify_id" value="{40 + k}"/></model_instance>'
        for k, (i, n) in enumerate(instances)
    )
    return f'<plate><metadata key="plater_id" value="{number}"/>{listed}</plate>'


@pytest.fixture()
def project(tmp_path):
    """A project as the slicer writes it: the mesh in a file of its own, put in place by a component."""
    paint = {1: ' paint_color="8"', 12: ' paint_supports="4"', 13: ' paint_color="0C" paint_seam="8"'}
    resources = f'<object id="2" type="model"><components><component p:path="/3D/Objects/a.model" objectid="1" transform="{_AT} 1 2 0"/></components></object>'
    build = f'<item objectid="2" transform="{_AT} 100 100 0" printable="1"/>'
    settings = (
        _object(2)
        + _plate((2, 0))
        + f'<assemble><assemble_item object_id="2" instance_id="0" transform="{_AT} 0 0 0"/></assemble>'
    )
    mesh = f'<object id="1" type="model">{mesh_xml(_TWO, paint)}</object>'
    return write_3mf(
        tmp_path / "p.3mf",
        resources,
        build,
        settings,
        {"3D/Objects/a.model": sub_model(mesh), "Metadata/x.txt": "kept"},
    )


def _split(source, tmp_path, **options):
    out = tmp_path / "out.3mf"
    result = split_objects.split_3mf(source, out, **options)
    return out, result


def _boxes(path):
    return [(o.name, o.width_mm, o.depth_mm, o.height_mm, o.center_x_mm, o.center_y_mm) for o in list_objects(path)]


def _bottoms(path):
    with zipfile.ZipFile(path) as zf:
        return [item.box[0][2] for item in _read_items(_Objects(ModelFiles(zf)))]


def _settings(path):
    with zipfile.ZipFile(path) as zf:
        return DET.fromstring(zf.read("Metadata/model_settings.config"))


def _fields(element):
    return {m.get("key"): m.get("value") for m in element.findall("metadata")}


def test_the_parts_are_listed_with_their_sizes_before_anything_changes(project):
    before = project.read_bytes()
    [found] = split_objects.parts_of_3mf(project)
    assert (found.index, found.name, found.reason) == (0, "Set", None)
    assert [(p.width_mm, p.depth_mm, p.height_mm, p.above_plate_mm) for p in found.parts] == [
        (10, 10, 10, 0),
        (5, 6, 7, 5),
    ]
    assert project.read_bytes() == before


def test_each_part_becomes_an_object_where_it_was(project, tmp_path):
    out, _ = _split(project, tmp_path, set_down=False)
    assert _boxes(out) == [("Set_1", 10, 10, 10, 106, 107), ("Set_2", 5, 6, 7, 123.5, 105)]
    assert _bottoms(out) == [0, 5]
    with zipfile.ZipFile(out) as zf:
        assert zf.read("Metadata/x.txt") == b"kept" and zf.testzip() is None


def test_floating_parts_are_set_down_when_asked(project, tmp_path):
    out, _ = _split(project, tmp_path, set_down=True)
    assert _bottoms(out) == [0, 0]
    assert _boxes(out)[1][4:] == (123.5, 105)


def test_paint_stays_on_its_triangles(project, tmp_path):
    out, _ = _split(project, tmp_path)
    said = []
    with zipfile.ZipFile(out) as zf:
        files = ModelFiles(zf)
        for item in files.scan(_ROOT).items:
            [part] = files.scan(_ROOT).objects[item.object_id].components or []
            mesh = files.meshes(part.path, {part.object_id})[part.object_id]
            said.append({n: dict(mesh.extras[e - 1]) for n, e in enumerate(mesh.extra.tolist()) if e})
    assert said == [
        {1: {"paint_color": "8"}},
        {0: {"paint_supports": "4"}, 1: {"paint_color": "0C", "paint_seam": "8"}},
    ]


def test_the_settings_of_an_object_go_to_each_of_its_parts(project, tmp_path):
    out, _ = _split(project, tmp_path)
    root = _settings(out)
    objects = root.findall("object")
    assert [_fields(o)["extruder"] for o in objects] == ["2", "2"]
    # A part keeps its settings, but not where its old mesh came from.
    said = [[_fields(p) for p in o.findall("part")] for o in objects]
    assert said == [[{"name": "Set_1", "wall_loops": "4"}], [{"name": "Set_2", "wall_loops": "4"}]]
    listed = [_fields(i) for i in root.findall("plate/model_instance")]
    assert [f["object_id"] for f in listed] == [o.get("id") for o in objects]
    assert len({f["identify_id"] for f in listed}) == 2
    assert root.findall("assemble/assemble_item") == []


def test_a_mesh_is_found_by_the_name_the_relationships_give_it(project, tmp_path):
    out, _ = _split(project, tmp_path)
    with zipfile.ZipFile(out) as zf:
        assert re.findall(r'p:path="([^"]*)"', zf.read(_ROOT).decode()) == ["/3D/Objects/a.model"] * 2


def test_new_numbers_are_free_in_every_file(project, tmp_path):
    mesh = f'<object id="1" type="model">{mesh_xml(_TWO)}</object><object id="9" type="model">{mesh_xml(_TWO)}</object>'
    with zipfile.ZipFile(project) as zf:
        root = zf.read(_ROOT).decode()
    resources, build = root.split("<resources>")[1].split("</resources><build>")
    files = {"3D/Objects/a.model": sub_model(mesh)}
    source = write_3mf(tmp_path / "b.3mf", resources, build.split("</build>")[0], None, files)
    out, _ = _split(source, tmp_path)
    with zipfile.ZipFile(out) as zf:
        numbers = [i for name in (_ROOT, "3D/Objects/a.model") for i in ModelFiles(zf).scan(name).objects]
    assert len(numbers) == len(set(numbers)) and "9" in numbers


def test_a_mesh_keeps_its_material(tmp_path):
    material = '<basematerials id="5"><base name="Red" displaycolor="#FF0000"/></basematerials>'
    resources = f'{material}<object id="1" pid="5" pindex="0">{mesh_xml(_TWO)}</object>'
    out, _ = _split(write_3mf(tmp_path / "a.3mf", resources, '<item objectid="1"/>'), tmp_path)
    with zipfile.ZipFile(out) as zf:
        objects = ModelFiles(zf).scan(_ROOT).objects.values()
    assert [o.attributes.get("pid") for o in objects if o.components is None] == ["5", "5"]


def test_a_long_list_of_triangles_is_written_in_order(project, tmp_path, monkeypatch):
    monkeypatch.setattr(split_objects, "_ROWS", 5)
    test_paint_stays_on_its_triangles(project, tmp_path)


def test_the_old_mesh_is_gone_from_the_file(project, tmp_path):
    out, _ = _split(project, tmp_path)
    with zipfile.ZipFile(out) as zf:
        files = ModelFiles(zf)
        assert "2" not in files.scan(_ROOT).objects and "1" not in files.scan("3D/Objects/a.model").objects


def test_one_of_two_copies_can_be_split_on_its_own(tmp_path):
    build = f'<item objectid="1"/><item objectid="1" transform="{_AT} 0 90 0"/>'
    source = write_3mf(
        tmp_path / "a.3mf", f'<object id="1">{mesh_xml(_TWO)}</object>', build, _object(1) + _plate((1, 0), (1, 1))
    )
    out, _ = _split(source, tmp_path, only={0})
    assert [b[0] for b in _boxes(out)] == ["Set_1", "Set_2", "Set"]
    listed = [_fields(i) for i in _settings(out).findall("plate/model_instance")]
    assert (listed[2]["object_id"], listed[2]["instance_id"], listed[2]["identify_id"]) == ("1", "0", "41")


def test_a_part_that_reaches_below_the_plate_stays_there(tmp_path):
    low = joined(box(0, 0, -3, 10, 10, 10), box(20, 0, 5, 5, 5, 5))
    source = write_3mf(tmp_path / "a.3mf", f'<object id="1">{mesh_xml(low)}</object>', '<item objectid="1"/>')
    assert _bottoms(_split(source, tmp_path)[0]) == [-3, 0]


def test_only_a_file_with_one_object_takes_the_name_it_is_given(tmp_path):
    cubes = "".join(f'<object id="{i}" name="Cube {i}">{mesh_xml(_TWO)}</object>' for i in (1, 2))
    one = write_3mf(tmp_path / "a.3mf", cubes, '<item objectid="1"/>')
    two = write_3mf(tmp_path / "b.3mf", cubes, '<item objectid="1"/><item objectid="2"/>')
    assert [o.name for o in split_objects.parts_of_3mf(one, "bracket")] == ["bracket"]
    assert [o.name for o in split_objects.parts_of_3mf(two, "bracket")] == ["Cube 1", "Cube 2"]


def test_an_object_printed_twice_is_split_in_both_places(tmp_path):
    cube = f'<object id="1">{mesh_xml(_TWO)}</object>'
    build = '<item objectid="1"/><item objectid="1" transform="0 1 0 -1 0 0 0 0 1 100 0 0"/>'
    settings = _object(1) + _plate((1, 0)) + _plate((1, 1), number=2)
    out, _ = _split(write_3mf(tmp_path / "a.3mf", cube, build, settings), tmp_path)
    listed = list_objects(out)
    assert [(o.name, o.plate) for o in listed] == [("Set_1", 1), ("Set_2", 1), ("Set_1", 2), ("Set_2", 2)]
    assert (listed[3].width_mm, listed[3].depth_mm) == (6, 5)  # turned a quarter


def test_a_plain_3mf_without_settings_can_be_split(tmp_path):
    source = write_3mf(
        tmp_path / "a.3mf", f'<object id="1" name="Two &amp; more">{mesh_xml(_TWO)}</object>', '<item objectid="1"/>'
    )
    assert split_objects.parts_of_3mf(source)[0].name == "Two & more"
    out, _ = _split(source, tmp_path)
    assert [o.name for o in list_objects(out)] == ["Two & more_1", "Two & more_2"]


def test_an_object_of_several_named_parts_is_split_by_those_parts(tmp_path):
    parts = f'<object id="1">{mesh_xml(box(0, 0, 0, 10, 10, 10))}</object><object id="2">{mesh_xml(_TWO)}</object>'
    whole = f'<object id="3"><components><component objectid="1"/><component objectid="2" transform="{_AT} 0 50 0"/></components></object>'
    named = '<part id="1" subtype="normal_part"><metadata key="name" value="Base"/></part><part id="2" subtype="normal_part"><metadata key="name" value="Lid"/><metadata key="extruder" value="4"/></part>'
    source = write_3mf(
        tmp_path / "a.3mf", parts + whole, '<item objectid="3"/>', _object(3, parts=named) + _plate((3, 0))
    )
    assert [p.name for p in split_objects.parts_of_3mf(source)[0].parts] == ["Base", "Lid"]
    out, _ = _split(source, tmp_path)
    assert _boxes(out) == [("Base", 10, 10, 10, 5, 5), ("Lid", 25, 10, 12, 12.5, 55)]
    lid = _settings(out).findall("object")[1].find("part")
    assert _fields(lid) == {"name": "Lid", "extruder": "4"}


def test_an_object_with_a_modifier_is_kept_whole_and_says_so(tmp_path):
    parts = f'<object id="1">{mesh_xml(_TWO)}</object><object id="2">{mesh_xml(box(0, 0, 0, 1, 1, 1))}</object>'
    whole = '<object id="3"><components><component objectid="1"/><component objectid="2"/></components></object>'
    settings = _object(3, parts='<part id="1" subtype="normal_part"/><part id="2" subtype="support_blocker"/>')
    source = write_3mf(tmp_path / "a.3mf", parts + whole, '<item objectid="3"/>', settings)
    [found] = split_objects.parts_of_3mf(source)
    assert found.reason is not None and len(found.parts) == 1 and "modifier" in found.reason
    with pytest.raises(ValueError, match="nothing to split"):
        _split(source, tmp_path)


def test_only_the_chosen_objects_are_split_and_the_others_keep_everything(tmp_path):
    cubes = "".join(f'<object id="{i}">{mesh_xml(_TWO)}</object>' for i in (1, 2))
    build = f'<item objectid="1"/><item objectid="2" transform="{_AT} 0 90 0"/>'
    settings = _object(1, "One") + _object(2, "Two", '<part id="2" subtype="normal_part"/>') + _plate((1, 0), (2, 0))
    ranges = '<objects><object id="1"><range min_z="0"/></object><object id="2"><range min_z="5"/></object></objects>'
    heights = "object_id=1|0;0.2\nobject_id=2|0;0.3\n"
    files = {"Metadata/layer_config_ranges.xml": ranges, "Metadata/layer_heights_profile.txt": heights}
    source = write_3mf(tmp_path / "a.3mf", cubes, build, settings, files)
    out, _ = _split(source, tmp_path, only={0})
    assert [b[0] for b in _boxes(out)] == ["One_1", "One_2", "Two"]
    with zipfile.ZipFile(out) as zf:
        # These files know an object by its place in the build, which is now the third.
        assert zf.read("Metadata/layer_heights_profile.txt") == b"object_id=3|0;0.3\n"
        kept = DET.fromstring(zf.read("Metadata/layer_config_ranges.xml")).findall("object")
        assert [(o.get("id"), o.find("range").get("min_z")) for o in kept] == [("3", "5")]


def test_a_mesh_still_used_by_another_object_is_kept(tmp_path):
    resources = (
        f'<object id="1">{mesh_xml(_TWO)}</object>'
        '<object id="2"><components><component objectid="1"/></components></object>'
        f'<object id="3"><components><component objectid="1" transform="{_AT} 0 80 0"/></components></object>'
    )
    source = write_3mf(tmp_path / "a.3mf", resources, '<item objectid="2"/><item objectid="3"/>')
    out, _ = _split(source, tmp_path, only={0})
    assert [b[1:4] for b in _boxes(out)] == [(10, 10, 10), (5, 6, 7), (25, 10, 12)]


def test_an_stl_lists_its_parts(tmp_path):
    [found] = split_objects.parts_of_stl(write_stl(tmp_path / "a.stl", _TWO), "bracket")
    assert [(p.name, p.width_mm, p.above_plate_mm) for p in found.parts] == [("bracket_1", 10, 0), ("bracket_2", 5, 5)]


def test_an_stl_that_is_below_the_plate_is_measured_from_its_own_bottom(tmp_path):
    low = joined(box(0, 0, -20, 10, 10, 10), box(20, 0, -17, 5, 5, 5))
    [found] = split_objects.parts_of_stl(write_stl(tmp_path / "a.stl", low), "a")
    assert [p.above_plate_mm for p in found.parts] == [0, 3]


def test_parts_that_overlap_afterwards_are_pointed_out(tmp_path):
    stacked = joined(box(0, 0, 0, 10, 10, 10), box(2, 2, 20, 5, 5, 5), box(50, 0, 0, 5, 5, 5))
    source = write_3mf(
        tmp_path / "a.3mf", f'<object id="1">{mesh_xml(stacked)}</object>', '<item objectid="1"/>', _object(1)
    )
    assert _split(source, tmp_path, set_down=False)[1] == []
    assert _split(source, tmp_path, set_down=True)[1] == [("Set_1", "Set_2")]


def test_only_new_objects_on_the_same_plate_are_said_to_overlap(tmp_path):
    cube = f'<object id="2">{mesh_xml(box(0, 0, 0, 10, 10, 10))}</object>'
    resources = f'<object id="1">{mesh_xml(_TWO)}</object>{cube}'
    build = '<item objectid="1"/><item objectid="2"/><item objectid="2"/>'
    names = _object(1) + _object(2, "Old", '<part id="2" subtype="normal_part"/>')
    together = write_3mf(tmp_path / "a.3mf", resources, build, names + _plate((1, 0), (2, 0), (2, 1)))
    assert _split(together, tmp_path)[1] == [("Set_1", "Old"), ("Set_1", "Old")]
    apart = write_3mf(tmp_path / "b.3mf", resources, build, names + _plate((1, 0)) + _plate((2, 0), (2, 1), number=2))
    assert _split(apart, tmp_path)[1] == []


def test_parts_that_only_touch_the_same_box_corner_do_not_overlap(tmp_path):
    side_by_side = joined(box(0, 0, 0, 10, 10, 10), box(10, 0, 20, 5, 5, 5))
    source = write_3mf(tmp_path / "a.3mf", f'<object id="1">{mesh_xml(side_by_side)}</object>', '<item objectid="1"/>')
    assert _split(source, tmp_path, set_down=True)[1] == []


def test_all_objects_of_a_file_together_stay_within_the_limit(tmp_path, monkeypatch):
    monkeypatch.setattr(split_objects, "MAX_PARTS", 3)
    cubes = "".join(f'<object id="{i}">{mesh_xml(_TWO)}</object>' for i in (1, 2))
    source = write_3mf(tmp_path / "a.3mf", cubes, '<item objectid="1"/><item objectid="2"/>')
    with pytest.raises(ValueError, match="4"):
        _split(source, tmp_path)


def test_colours_in_the_preview_follow_the_parts(project, tmp_path):
    with zipfile.ZipFile(project, "a") as zf:
        zf.writestr("Metadata/project_settings.config", '{"filament_colour": ["#FF0000", "#00FF00", "#0000FF"]}')
    out, _ = _split(project, tmp_path)
    tree = threemf.inspect_3mf(out).color_tree
    assert [node.children[0].color for node in tree] == ["#00FF00", "#00FF00"]
    assert [len(node.children[0].triangle_colors or []) for node in tree] == [12, 12]


def test_the_new_items_have_their_own_production_ids(tmp_path):
    build = '<item objectid="1" p:UUID="aaaaaaaa-0000-0000-0000-000000000001"/>'
    out, _ = _split(write_3mf(tmp_path / "a.3mf", f'<object id="1">{mesh_xml(_TWO)}</object>', build), tmp_path)
    with zipfile.ZipFile(out) as zf:
        text = zf.read(_ROOT).decode()
    uuids = re.findall(r'<item[^>]*p:UUID="([^"]*)"', text)
    assert len(uuids) == 2 and len(set(uuids)) == 2
    assert DET.fromstring(text).tag == f"{{{NS}}}model"
