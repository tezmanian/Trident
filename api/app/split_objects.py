"""Splits the objects of a model into their parts, so that each can be chosen, moved and printed on its own.

An object made of one mesh is split where its triangles do not touch (mesh_parts.py). An object made of several parts,
as a slicer saves one with named parts, is split into those parts, the way OrcaSlicer does it. An object with
modifiers or support blockers stays whole, because it would lose them.

The result is a new 3MF written from the old one: the new meshes go where the old mesh was, each new object gets the
settings of the one it came from, and what is not touched is copied as it is. Meshes are written as they are made, a
piece at a time.
"""

from __future__ import annotations

import copy
import re
import uuid
import xml.etree.ElementTree as ET
import zipfile
from collections.abc import Iterator
from dataclasses import dataclass, field
from itertools import combinations, count
from pathlib import Path
from xml.sax.saxutils import quoteattr

import numpy as np
from defusedxml import ElementTree as DET

from .mesh_parts import MAX_PARTS, TooManyParts, find_parts
from .meshcheck import read_stl
from .schemas import ObjectParts, PartInfo
from .threemf_objects import (
    _MODEL_SETTINGS,
    _ROOT_MODEL,
    _UUID_ATTR,
    _compose,
    _instance_fields,
    _instance_number,
    _Item,
    _item_tags,
    _object_names,
    _Objects,
    _read_items,
    _read_settings,
    _with_transform,
    _write_replaced,
    transformed,
)
from .threemf_stream import CORE, PROD, Box, Component, Edit, Matrix, Mesh, ModelFiles

# A part whose lowest point is no higher than this stands on the plate.
_ON_PLATE_MM = 0.02
# Boxes have to share more than this in every direction to count as overlapping.
_OVERLAP_MM = 0.01
_ROWS = 20_000
_OBJECT_ID_ATTR = re.compile(r'\bobjectid="[^"]*"')
# Files that know an object by its place in the build, counted from 1: lines of text, and XML.
_BY_PLACE_TEXT = ("Metadata/layer_heights_profile.txt", "Metadata/brim_ear_points.txt")
_BY_PLACE_XML = ("Metadata/layer_config_ranges.xml", "Metadata/cut_information.xml")
_LINE_ID = re.compile(rb"^object_id=(\d+)\|")
_KEPT_WHOLE = "It has modifiers or support blockers, which would be lost"
# What a part says about the mesh it had before.
_OF_THE_OLD_MESH = ("matrix", "mesh_shared", "name")


@dataclass
class _Part:
    """One part of an object: a mesh of the file, or some of the triangles of one."""

    name: str
    leaf: Component
    number: int | None = None  # which part of the mesh; None for all of it
    boxes: dict[int, Box] = field(default_factory=dict)  # on the plate, by the index of the build item
    made: Mesh | None = None  # its mesh, when it is not simply some of the old triangles (cut_object.py)
    shift: tuple[float, float, float] = (0.0, 0.0, 0.0)  # how far it is moved on the plate


@dataclass
class _Source:
    """An object of the file and what it splits into."""

    object_id: str
    name: str
    parts: list[_Part]
    labels: np.ndarray | None = None  # the part of each triangle, when one mesh is split
    reason: str | None = None
    strays: int = 0


@dataclass
class _New:
    """A part as an object of the new file."""

    part: _Part
    object_id: str
    mesh_id: str


def _box(points: np.ndarray) -> Box:
    x0, y0, z0 = points.min(axis=0).tolist()
    x1, y1, z1 = points.max(axis=0).tolist()
    return (x0, y0, z0), (x1, y1, z1)


def _part_info(name: str, box: Box, plate: float = 0.0) -> PartInfo:
    width, depth, height = (round(box[1][a] - box[0][a], 2) for a in range(3))
    above = box[0][2] - plate
    return PartInfo(
        name=name,
        width_mm=width,
        depth_mm=depth,
        height_mm=height,
        above_plate_mm=round(above, 2) if above > _ON_PLATE_MM else 0.0,
    )


def _points_of(mesh: Mesh, labels: np.ndarray, number: int) -> np.ndarray:
    return mesh.vertices[np.unique(mesh.triangles[labels == number])]


class _Splitter:
    """Finds the parts of the objects of an open 3MF."""

    def __init__(self, zf: zipfile.ZipFile, called: str | None = None):
        self.zf = zf
        self.files = ModelFiles(zf)
        self.objects = _Objects(self.files)
        self.items = _read_items(self.objects)
        self.settings = self._read_settings_file()
        self._called = called if len(self.items) == 1 else None
        self._names = _object_names(self.settings) if self.settings is not None else {}

    def _read_settings_file(self) -> ET.Element | None:
        try:
            return DET.fromstring(self.zf.read(_MODEL_SETTINGS))
        except (KeyError, ET.ParseError):
            return None

    def _settings_of(self, object_id: str) -> ET.Element | None:
        found = self.settings.findall("object") if self.settings is not None else []
        return next((o for o in found if o.get("id") == object_id), None)

    def _part_settings(self, object_id: str) -> list[ET.Element]:
        settings = self._settings_of(object_id)
        return settings.findall("part") if settings is not None else []

    def name(self, item: _Item) -> str:
        own = self.files.scan(_ROOT_MODEL).objects.get(item.object_id)
        written = own.attributes.get("name") if own is not None else None
        return self._called or self._names.get(item.object_id) or written or f"Object {item.index + 1}"

    def source(self, item: _Item) -> _Source:
        """What an object splits into, with the place of each part for every time the object is in the build."""
        name = self.name(item)
        leaves = self.objects.leaves(_ROOT_MODEL, item.object_id)
        settings = self._part_settings(item.object_id)
        if any(p.get("subtype", "normal_part") != "normal_part" for p in settings):
            return _Source(
                item.object_id, name, [_Part(name, Component(_ROOT_MODEL, item.object_id, []))], reason=_KEPT_WHOLE
            )
        if len(leaves) == 1:
            return self._by_mesh(item.object_id, name, leaves[0])
        names = {p.get("id"): _instance_fields(p).get("name") for p in settings}
        parts = [_Part(names.get(leaf.object_id) or f"{name}_{n}", leaf) for n, leaf in enumerate(leaves, 1)]
        for part in parts:
            self._place(item.object_id, part, self._mesh(part.leaf).vertices)
        return _Source(item.object_id, name, parts)

    def _mesh(self, leaf: Component) -> Mesh:
        mesh = self.files.meshes(leaf.path, {leaf.object_id}).get(leaf.object_id)
        if mesh is None or not len(mesh.triangles):
            raise ValueError("An object of this 3MF has a part without a mesh")
        return mesh

    def _by_mesh(self, object_id: str, name: str, leaf: Component) -> _Source:
        mesh = self._mesh(leaf)
        found = find_parts(mesh.vertices, mesh.triangles)
        if found.count < 2:
            return _Source(object_id, name, [_Part(name, leaf)], strays=found.strays)
        parts = [_Part(f"{name}_{n + 1}", leaf, n) for n in range(found.count)]
        for n, part in enumerate(parts):
            self._place(object_id, part, _points_of(mesh, found.labels, n))
        return _Source(object_id, name, parts, found.labels, strays=found.strays)

    def _place(self, object_id: str, part: _Part, points: np.ndarray) -> None:
        for item in self.items:
            if item.object_id == object_id:
                part.boxes[item.index] = _box(transformed(_compose(item.transform, part.leaf.transform), points))

    def sources(self, only: set[int] | None = None) -> dict[int, _Source]:
        """By the index of the build item. An object that is in the build several times is looked at once."""
        by_object: dict[str, _Source] = {}
        out: dict[int, _Source] = {}
        for item in self.items:
            if only is not None and item.index not in only:
                continue
            if item.object_id not in by_object:
                by_object[item.object_id] = self.source(item)
            out[item.index] = by_object[item.object_id]
        return out


def _whole(item: _Item, name: str) -> PartInfo:
    return _part_info(name, item.box or ((0, 0, 0), (0, 0, 0)))


def parts_of_3mf(path: Path, called: str | None = None) -> list[ObjectParts]:
    """What each object of a 3MF would be split into. `called` names the object of a file with only one. Raises ValueError when it cannot be read or falls into shreds."""
    with zipfile.ZipFile(path) as zf:
        splitter = _Splitter(zf, called)
        sources = splitter.sources()
        return [
            ObjectParts(
                index=item.index,
                name=source.name,
                parts=[_part_info(p.name, p.boxes[item.index]) for p in source.parts if p.boxes]
                or [_whole(item, source.name)],
                reason=source.reason,
                strays=source.strays,
            )
            for item, source in ((i, sources[i.index]) for i in splitter.items)
        ]


def parts_of_stl(path: Path, name: str) -> list[ObjectParts]:
    """The same for an STL, which is one object and stands on its lowest point."""
    corners = read_stl(path)
    if corners is None:
        raise ValueError("This STL cannot be read, or has too many triangles")
    points = corners.reshape(-1, 3)
    found = find_parts(points, np.arange(len(points), dtype=np.int32).reshape(-1, 3))
    boxes = [_box(corners[found.labels == n].reshape(-1, 3)) for n in range(found.count)]
    plate = min((box[0][2] for box in boxes), default=0.0)
    names = [f"{name}_{n + 1}" if found.count > 1 else name for n in range(found.count)]
    parts = [_part_info(n, box, plate) for n, box in zip(names, boxes, strict=True)]
    return [ObjectParts(index=0, name=name, parts=parts, strays=found.strays)]


# ---- writing ----


def _rows(line: str, rows: np.ndarray) -> Iterator[bytes]:
    for i in range(0, len(rows), _ROWS):
        yield "".join(line % tuple(row) for row in rows[i : i + _ROWS].tolist()).encode()


def _triangle_rows(mesh: Mesh) -> Iterator[bytes]:
    """The triangles, each with what it said besides its corners."""
    said = ["", *("".join(f" {k}={quoteattr(v)}" for k, v in extra) for extra in mesh.extras)]
    if len(said) == 1:
        yield from _rows('<triangle v1="%d" v2="%d" v3="%d"/>', mesh.triangles)
        return
    for i in range(0, len(mesh.triangles), _ROWS):
        rows = zip(mesh.triangles[i : i + _ROWS].tolist(), mesh.extra[i : i + _ROWS].tolist(), strict=True)
        yield "".join(f'<triangle v1="{a}" v2="{b}" v3="{c}"{said[e]}/>' for (a, b, c), e in rows).encode()


def _piece(mesh: Mesh, chosen: np.ndarray) -> Mesh:
    """Some of the triangles of a mesh, as a mesh."""
    used, corners = np.unique(mesh.triangles[chosen], return_inverse=True)
    return Mesh(mesh.vertices[used], corners.reshape(-1, 3), mesh.extra[chosen], mesh.extras)


def _mesh_objects(splitter: _Splitter, source: _Source, news: list[_New]) -> Iterator[bytes]:
    """The parts of a mesh, each as an object with a mesh of its own. The mesh is read when it is needed."""
    leaf = news[0].part.leaf
    whole = news[0].part.made or splitter._mesh(leaf)
    old = splitter.files.scan(leaf.path).objects[leaf.object_id].attributes
    kept = "".join(f" {k}={quoteattr(old[k])}" for k in ("pid", "pindex") if k in old)
    for new in news:
        mesh = new.part.made or _piece(whole, np.flatnonzero(source.labels == new.part.number))
        yield f'<object xmlns="{CORE}" id="{new.mesh_id}" type="model"{kept}><mesh><vertices>'.encode()
        yield from _rows('<vertex x="%.9g" y="%.9g" z="%.9g"/>', mesh.vertices)
        yield b"</vertices><triangles>"
        yield from _triangle_rows(mesh)
        yield b"</triangles></mesh></object>"


def _wrapper(new: _New) -> bytes:
    """The object of the build: one component, which puts the mesh in its place."""
    leaf = new.part.leaf
    matrix = " ".join(f"{v:.9g}" for v in leaf.transform)
    path = f' xmlns:p="{PROD}" p:path={quoteattr(leaf.written_path)}' if leaf.written_path else ""
    return (
        f'<object xmlns="{CORE}" id="{new.object_id}" type="model" name={quoteattr(new.part.name)}><components>'
        f'<component{path} objectid="{new.mesh_id}" transform="{matrix}"/></components></object>'
    ).encode()


def _new_objects(splitter: _Splitter, sources: list[_Source]) -> dict[str, list[_New]]:
    """Numbers for the new objects and meshes, which nothing in any of the files has."""
    used = [int(i) for scan in splitter.files.readable() for i in scan.objects if i.isdigit()]
    number = max(used, default=0)
    out: dict[str, list[_New]] = {}
    for source in sources:
        news = out[source.object_id] = []
        for part in source.parts:
            mesh_id = part.leaf.object_id
            if part.number is not None:
                number += 1
                mesh_id = str(number)
            number += 1
            news.append(_New(part, str(number), mesh_id))
    return out


def _new_item_tag(tag: str, transform: Matrix, object_id: str, lower_by: float) -> str:
    moved = list(transform)
    moved[11] -= lower_by
    tag, changed = _OBJECT_ID_ATTR.subn(f'objectid="{object_id}"', _with_transform(tag, moved), count=1)
    if not changed:
        raise ValueError("Unsupported 3MF build layout (items could not be rewritten safely)")
    return _UUID_ATTR.sub(lambda m: f"{m.group(1)}{uuid.uuid4()}{m.group(2)}", tag)


def _reach(splitter: _Splitter, roots: list[tuple[str, str]]) -> set[tuple[str, str]]:
    """Every object that these are made of, themselves included, as (file, id)."""
    seen: set[tuple[str, str]] = set()
    waiting = list(roots)
    while waiting:
        key = waiting.pop()
        if key in seen:
            continue
        seen.add(key)
        obj = splitter.files.scan(key[0]).objects.get(key[1])
        waiting += [(c.path, c.object_id) for c in (obj.components or ())] if obj is not None else []
    return seen


@dataclass
class _Placed:
    """An object in the new build."""

    object_id: str
    name: str
    plate: int
    box: Box | None
    is_new: bool


class _Rewrite:
    """The new build and everything in the file that has to follow it."""

    def __init__(self, splitter: _Splitter, sources: dict[int, _Source], *, set_down: bool):
        self._splitter = splitter
        self._sources = sources
        self._news = _new_objects(splitter, list({s.object_id: s for s in sources.values()}.values()))
        _, self._plates = _read_settings(splitter.zf)
        self.placed: list[_Placed] = []
        self._tags: list[str] = []
        # (old object, instance) -> what is in its place, as (object, instance)
        self._instances: dict[tuple[str, int], list[tuple[str, int]]] = {}
        self._counts: dict[str, int] = {}
        for item, tag in zip(splitter.items, _item_tags(splitter.zf, splitter.files), strict=True):
            self._instances[(item.object_id, item.instance)] = self._replace(item, tag, set_down)

    def _replace(self, item: _Item, tag: str, set_down: bool) -> list[tuple[str, int]]:
        plate = self._plates.get((item.object_id, item.instance), 1)
        source = self._sources.get(item.index)
        if source is None:
            self._tags.append(tag)
            name = self._splitter.name(item)
            return [self._place(_Placed(item.object_id, name, plate, item.box, is_new=False))]
        out = []
        for new in self._news[source.object_id]:
            low, high = new.part.boxes[item.index]
            lower_by = low[2] if set_down and low[2] > _ON_PLATE_MM else 0.0
            transform = _compose([1, 0, 0, 0, 1, 0, 0, 0, 1, *new.part.shift], item.transform)
            self._tags.append(_new_item_tag(tag, transform, new.object_id, lower_by))
            box = ((low[0], low[1], low[2] - lower_by), (high[0], high[1], high[2] - lower_by))
            out.append(self._place(_Placed(new.object_id, new.part.name, plate, box, is_new=True)))
        return out

    def _place(self, placed: _Placed) -> tuple[str, int]:
        self.placed.append(placed)
        instance = self._counts.get(placed.object_id, 0)
        self._counts[placed.object_id] = instance + 1
        return placed.object_id, instance

    def model_edits(self) -> dict[str, list[Edit]]:
        """What changes in the .model files."""
        files, items = self._splitter.files, self._splitter.items
        root = files.scan(_ROOT_MODEL)
        edits: dict[str, list[Edit]] = {_ROOT_MODEL: []}
        for source in {s.object_id: s for s in self._sources.values()}.values():
            news = self._news[source.object_id]
            path = news[0].part.leaf.path
            if news[0].part.number is not None:
                at = files.scan(path).resources_end
                edits.setdefault(path, []).append(Edit(at, at, _mesh_objects(self._splitter, source, news)))
        wrappers = [_wrapper(new) for news in self._news.values() for new in news]
        edits[_ROOT_MODEL].append(Edit(root.resources_end, root.resources_end, wrappers))
        edits[_ROOT_MODEL].append(Edit(root.items[0].start, root.items[-1].end, [t.encode() for t in self._tags]))
        whole_meshes = [n.part.leaf for news in self._news.values() for n in news if n.part.number is None]
        still_used = _reach(
            self._splitter,
            [(_ROOT_MODEL, i.object_id) for i in items if i.index not in self._sources]
            + [(leaf.path, leaf.object_id) for leaf in whole_meshes],
        )
        for path, object_id in _reach(self._splitter, [(_ROOT_MODEL, i.object_id) for i in items]) - still_used:
            obj = files.scan(path).objects.get(object_id)
            if obj is not None:
                edits.setdefault(path, []).append(Edit(obj.start, obj.end))
        return edits

    # -- Metadata/model_settings.config --

    def settings(self) -> bytes:
        old = self._splitter.settings
        root = copy.deepcopy(old) if old is not None else ET.Element("config")
        remaining = {p.object_id for p in self.placed if not p.is_new}
        for source in {s.object_id: s for s in self._sources.values()}.values():
            self._replace_object(root, source, keep_old=source.object_id in remaining)
        self._replace_instances(root)
        return ET.tostring(root, encoding="utf-8", xml_declaration=True)

    def _replace_object(self, root: ET.Element, source: _Source, *, keep_old: bool) -> None:
        old = next((o for o in root.findall("object") if o.get("id") == source.object_id), None)
        at = list(root).index(old) if old is not None else len(root.findall("object"))
        if old is not None and not keep_old:
            root.remove(old)
        elif old is not None:
            at += 1
        for n, new in enumerate(self._news[source.object_id]):
            root.insert(at + n, _object_settings(old, new))

    def _replace_instances(self, root: ET.Element) -> None:
        said = [m.get("value", "") for m in root.iter("metadata") if m.get("key") == "identify_id"]
        fresh = count(max((int(v) for v in said if v.isdigit()), default=0) + 1)
        for plate in root.findall("plate"):
            self._replace_on_plate(plate, fresh)
        for assembly in root.findall("assemble"):
            self._replace_in_assembly(assembly)

    def _replace_on_plate(self, plate: ET.Element, fresh: Iterator[int]) -> None:
        """Every instance on a plate replaced by what it became; a new object gets a new number to be known by."""
        seen: dict[str, int] = {}
        for old in plate.findall("model_instance"):
            fields = _instance_fields(old)
            object_id = fields.get("object_id") or ""
            key = (object_id, _instance_number(fields, seen.get(object_id, 0)))
            seen[object_id] = seen.get(object_id, 0) + 1
            at = list(plate).index(old)
            plate.remove(old)
            for n, (new_id, instance) in enumerate(self._instances.get(key, [key])):
                changed = {"object_id": new_id, "instance_id": str(instance)}
                if new_id != object_id:
                    changed["identify_id"] = str(next(fresh))
                plate.insert(at + n, _with_fields(old, changed))

    def _replace_in_assembly(self, assembly: ET.Element) -> None:
        """The assembly view keeps the objects that are kept; the slicer refuses a file that names one that is gone."""
        for old in assembly.findall("assemble_item"):
            key = (old.get("object_id", ""), int(old.get("instance_id") or 0))
            now = self._instances.get(key, [])
            if [i for i, _ in now] == [key[0]]:
                old.set("instance_id", str(now[0][1]))
            else:
                assembly.remove(old)

    # -- files that know an object by its place --

    def by_place(self) -> dict[str, bytes]:
        before = list(dict.fromkeys(i.object_id for i in self._splitter.items))
        after = list(dict.fromkeys(p.object_id for p in self.placed))
        places = {str(before.index(i) + 1): str(after.index(i) + 1) for i in before if i in after}
        names = set(self._splitter.zf.namelist())
        out = {n: _lines_moved(self._splitter.zf.read(n), places) for n in _BY_PLACE_TEXT if n in names}
        out |= {n: _objects_moved(self._splitter.zf.read(n), places) for n in _BY_PLACE_XML if n in names}
        return out

    def overlapping(self) -> list[tuple[str, str]]:
        return [
            (a.name, b.name)
            for a, b in combinations(self.placed, 2)
            if (a.is_new or b.is_new) and a.plate == b.plate and _overlap(a.box, b.box)
        ]


def _overlap(a: Box | None, b: Box | None) -> bool:
    if a is None or b is None:
        return False
    return all(min(a[1][k], b[1][k]) - max(a[0][k], b[0][k]) > _OVERLAP_MM for k in range(3))


def _with_fields(element: ET.Element, changed: dict[str, str]) -> ET.Element:
    """A copy of an element with some of its <metadata> set."""
    out = copy.deepcopy(element)
    for key, value in changed.items():
        found = next((m for m in out.findall("metadata") if m.get("key") == key), None)
        if found is None:
            found = ET.SubElement(out, "metadata", {"key": key})
        found.set("value", value)
    return out


def _object_settings(old: ET.Element | None, new: _New) -> ET.Element:
    """The settings of a new object: those of the object and the part it came from, with its own name."""
    out = ET.Element("object", dict(old.attrib) if old is not None else {})
    out.set("id", new.object_id)
    ET.SubElement(out, "metadata", {"key": "name", "value": new.part.name})
    was = [p for p in (old.findall("part") if old is not None else []) if p.get("id") == new.part.leaf.object_id]
    out.extend(copy.deepcopy(m) for m in (old if old is not None else []) if m.tag != "part" and m.get("key") != "name")
    part = ET.SubElement(out, "part", {"id": new.mesh_id, "subtype": "normal_part"})
    ET.SubElement(part, "metadata", {"key": "name", "value": new.part.name})
    if new.part.number is None:
        part.extend(copy.deepcopy(e) for p in was[:1] for e in p if e.get("key") != "name")
    else:
        part.extend(copy.deepcopy(e) for p in was[:1] for e in p.findall("metadata") if _still_true(e.get("key", "")))
    return out


def _still_true(key: str) -> bool:
    return key not in _OF_THE_OLD_MESH and not key.startswith("source_")


def _lines_moved(raw: bytes, places: dict[str, str]) -> bytes:
    out = []
    for line in raw.splitlines(keepends=True):
        found = _LINE_ID.match(line)
        if found is None:
            out.append(line)
        elif found[1].decode() in places:
            out.append(b"object_id=" + places[found[1].decode()].encode() + line[found.end() - 1 :])
    return b"".join(out)


def _objects_moved(raw: bytes, places: dict[str, str]) -> bytes:
    root = DET.fromstring(raw)
    for obj in root.findall("object"):
        place = places.get(obj.get("id", ""))
        if place is None:
            root.remove(obj)
        else:
            obj.set("id", place)
    return ET.tostring(root, encoding="utf-8", xml_declaration=True)


def _write(splitter: _Splitter, dst: Path, sources: dict[int, _Source], *, set_down: bool) -> list[tuple[str, str]]:
    """The file with these objects replaced by their parts. Returns the pairs that may run into each other."""
    rewrite = _Rewrite(splitter, sources, set_down=set_down)
    changes = {**rewrite.model_edits(), **rewrite.by_place(), _MODEL_SETTINGS: rewrite.settings()}
    _write_replaced(splitter.zf, dst, changes, add_missing=_MODEL_SETTINGS)
    return rewrite.overlapping()


def split_3mf(
    src: Path, dst: Path, *, only: set[int] | None = None, set_down: bool = True, called: str | None = None
) -> list[tuple[str, str]]:
    """Copy src to dst with its objects split into their parts: those with an index in `only`, or all that have several.

    Every part stays where it is, except that with `set_down` one that floats is put down on the plate. Returns the pairs
    of objects that may run into each other afterwards. Raises ValueError when there is nothing to split, the parts are
    too many, or the file is not one this understands."""
    with zipfile.ZipFile(src) as zf:
        splitter = _Splitter(zf, called)
        sources = {i: s for i, s in splitter.sources(only).items() if len(s.parts) > 1}
        if not sources:
            raise ValueError("There is nothing to split: no object has parts that are apart")
        total = sum(len(s.parts) for s in sources.values()) + len(splitter.items) - len(sources)
        if total > MAX_PARTS:
            raise TooManyParts(total)
        return _write(splitter, dst, sources, set_down=set_down)
