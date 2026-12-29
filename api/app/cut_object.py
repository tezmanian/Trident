"""Cuts an object of a model in two with a plane, and writes the halves as objects of a new 3MF.

The cut itself is in mesh_cut.py and the writing in split_objects.py. Here is what lies between: where the plane is in
the object's own coordinates, what the halves keep of the paint, and where they are put on the plate.
"""

from __future__ import annotations

import zipfile
from pathlib import Path

import numpy as np

from .mesh_cut import Half, NotClosed, check_closed, cut_mesh
from .meshcheck import read_stl
from .schemas import CutCheck, CutRequest
from .split_objects import _KEPT_WHOLE, _box, _Part, _Source, _Splitter, _write
from .threemf_objects import _compose, _Item, transformed
from .threemf_stream import Box, Component, Mesh

# Between the two halves on the plate.
GAP_MM = 10.0
_AXES = "xyz"
# What the plane leans towards: a cut across the plate leans up, a level one to the side.
_LEANS = {"x": 2, "y": 2, "z": 0}
_SEVERAL_PARTS = "It is made of several parts. Split it into objects first, then cut the one you want"


def _only_mesh(splitter: _Splitter, item: _Item) -> tuple[Component, Mesh]:
    """The one mesh of an object. Raises ValueError with the reason when it has more."""
    settings = splitter._part_settings(item.object_id)
    if any(p.get("subtype", "normal_part") != "normal_part" for p in settings):
        raise ValueError(_KEPT_WHOLE)
    leaves = splitter.objects.leaves("3D/3dmodel.model", item.object_id)
    if len(leaves) != 1:
        raise ValueError(_SEVERAL_PARTS)
    return leaves[0], splitter._mesh(leaves[0])


def _reason(splitter: _Splitter, item: _Item) -> str | None:
    try:
        _, mesh = _only_mesh(splitter, item)
        check_closed(mesh.vertices, mesh.triangles)
    except ValueError as exc:
        return str(exc)
    return None


def check_3mf(path: Path, called: str | None = None) -> list[CutCheck]:
    """Which objects of a 3MF can be cut. `called` names the object of a file with only one."""
    with zipfile.ZipFile(path) as zf:
        splitter = _Splitter(zf, called)
        seen: dict[str, str | None] = {}
        for item in splitter.items:
            if item.object_id not in seen:
                seen[item.object_id] = _reason(splitter, item)
        return [CutCheck(index=i.index, name=splitter.name(i), reason=seen[i.object_id]) for i in splitter.items]


def check_stl(path: Path, name: str) -> list[CutCheck]:
    """The same for an STL, whose turned faces the slicer puts right when it converts the file."""
    corners = read_stl(path)
    if corners is None:
        raise ValueError("This STL cannot be read, or has too many triangles")
    points = corners.reshape(-1, 3)
    try:
        check_closed(points, np.arange(len(points), dtype=np.int32).reshape(-1, 3), directions=False)
    except NotClosed as exc:
        return [CutCheck(index=0, name=name, reason=str(exc))]
    return [CutCheck(index=0, name=name)]


def _plane(box: Box, cut: CutRequest) -> tuple[np.ndarray, float]:
    """The plane on the plate as (normal, offset); the normal points to the second half."""
    low, high = np.array(box[0]), np.array(box[1])
    axis = _AXES.index(cut.axis)
    through = (low + high) / 2
    through[axis] = low[axis] + cut.at_mm
    normal = np.zeros(3)
    normal[axis] = np.cos(np.radians(cut.tilt_deg))
    normal[_LEANS[cut.axis]] += np.sin(np.radians(cut.tilt_deg))
    return normal, float(normal @ through)


def _is_split(paint: str) -> bool:
    """Whether paint divides its triangle further: the last digit is the triangle itself, and its low bits say so."""
    try:
        return int(paint[-1], 16) & 3 != 0
    except (IndexError, ValueError):
        return True


def _without_patterns(said: tuple[tuple[str, str], ...]) -> tuple[tuple[str, str], ...]:
    return tuple((k, v) for k, v in said if not k.startswith("paint_") or not _is_split(v))


def _mesh(half: Half, old: Mesh) -> Mesh:
    """A half with what the old triangles said. A piece of a triangle keeps its paint when that covers all of it: a
    pattern would be drawn anew inside the piece."""
    extras = old.extras + [_without_patterns(said) for said in old.extras]
    extra = old.extra[half.source]
    extra = np.where(half.whole | (extra == 0), extra, extra + len(old.extras))
    return Mesh(half.vertices, half.triangles, np.where(half.source < 0, 0, extra), extras)


def _turned_down(outward: np.ndarray) -> np.ndarray:
    """The shortest turn that makes a direction point at the plate, to multiply rows of points with."""
    down = np.array([0.0, 0.0, -1.0])
    axis, cos = np.cross(outward, down), float(outward @ down)
    if cos < -1 + 1e-9:
        return np.diag([1.0, -1.0, -1.0])
    x, y, z = axis
    cross = np.array([[0, -z, y], [z, 0, -x], [-y, x, 0]])
    return (np.eye(3) + cross + cross @ cross / (1 + cos)).T


def _side_by_side(sizes: list[np.ndarray]) -> int:
    """The direction (0 or 1) in which the halves take the least room on the plate."""

    def longest(axis: int) -> float:
        along = sum(float(s[axis]) for s in sizes) + GAP_MM
        return max(along, *(float(s[1 - axis]) for s in sizes))

    return 0 if longest(0) <= longest(1) else 1


def _arrange(boxes: list[Box], middle: np.ndarray) -> list[np.ndarray]:
    """How far to move each half so that they stand on the plate next to each other, around the old middle."""
    lows = [np.array(b[0]) for b in boxes]
    sizes = [np.array(b[1]) - low for b, low in zip(boxes, lows, strict=True)]
    axis = _side_by_side(sizes) if len(boxes) > 1 else 0
    at = middle[axis] - (sum(s[axis] for s in sizes) + GAP_MM * (len(boxes) - 1)) / 2
    out = []
    for low, size in zip(lows, sizes, strict=True):
        target = np.array([middle[0] - size[0] / 2, middle[1] - size[1] / 2, 0.0])
        target[axis] = at
        at += size[axis] + GAP_MM
        out.append(target - low)
    return out


def _halves(splitter: _Splitter, item: _Item, cut: CutRequest) -> _Source:
    leaf, mesh = _only_mesh(splitter, item)
    on_plate = _compose(item.transform, leaf.transform)
    box = _box(transformed(on_plate, mesh.vertices))
    normal, offset = _plane(box, cut)
    matrix, moved = np.array(on_plate[:9]).reshape(3, 3), np.array(on_plate[9:])
    both = cut_mesh(mesh.vertices, mesh.triangles, matrix @ normal, offset - float(moved @ normal))

    name = splitter.name(item)
    kept = [n for n, which in enumerate(("first", "second")) if cut.keep in ("both", which)]
    parts, points = [], []
    for n in kept:
        made = _mesh(both[n], mesh)
        if cut.lay_flat:
            # The mesh is turned, not the object: the size of a turned object is only an estimate elsewhere.
            turn = matrix @ _turned_down(normal if n == 0 else -normal) @ np.linalg.inv(matrix)
            made.vertices = (made.vertices.astype(np.float64) @ turn).astype(np.float32)
        points.append(transformed(on_plate, made.vertices))
        parts.append(_Part(f"{name}_{n + 1}", leaf, n, made=made))
    middle = (np.array(box[0]) + np.array(box[1])) / 2
    for part, where, shift in zip(parts, points, _arrange([_box(p) for p in points], middle), strict=True):
        part.boxes[item.index] = _box(where + shift)
        part.shift = (float(shift[0]), float(shift[1]), float(shift[2]))
    return _Source(item.object_id, name, parts)


def cut_3mf(src: Path, dst: Path, cut: CutRequest, called: str | None = None) -> list[tuple[str, str]]:
    """Copy src to dst with one object cut in two. The halves stand on the plate next to each other, around the middle of
    where the object was. Returns the pairs of objects that may run into each other. Raises ValueError with a message for
    the user when the object cannot be cut there."""
    with zipfile.ZipFile(src) as zf:
        splitter = _Splitter(zf, called)
        item = next((i for i in splitter.items if i.index == cut.object), None)
        if item is None:
            raise ValueError("This model has no such object")
        return _write(splitter, dst, {item.index: _halves(splitter, item, cut)}, set_down=False)
