"""Cuts a mesh in two with a plane, and closes both halves again.

The triangles are divided here, on numpy arrays, because a model can have millions of them and few are near the plane.
Closing the cut is left to the Manifold library: it fills outlines with holes in them, and always with triangles that
fit the edges it is given, so a closed mesh gives two closed halves.
"""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass

import manifold3d
import numpy as np

from .mesh_parts import weld

# A corner no further from the plane than this lies in it. Cutting off a thinner layer leaves nothing to print.
_IN_PLANE_MM = 1e-4


class NotClosed(ValueError):
    """The surface has holes, or faces that look the wrong way, so the halves would not be solid."""


@dataclass
class Half:
    vertices: np.ndarray  # (n, 3) float32
    triangles: np.ndarray  # (m, 3) int32
    source: np.ndarray  # the triangle each one is, or was cut from; -1 for the cut face
    whole: np.ndarray  # whether it is that triangle as it was


def _edges(corners: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """The three edges of each triangle as (start, end)."""
    return corners.reshape(-1), corners[:, [1, 2, 0]].reshape(-1)


def _edge_balance(start: np.ndarray, end: np.ndarray, count: int) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """For each pair of connected corners: (its key, how often it is an edge, that many forwards minus backwards)."""
    differ = start != end
    start, end = start[differ], end[differ]
    keys = np.minimum(start, end).astype(np.int64) * count + np.maximum(start, end)
    order = np.argsort(keys)
    keys = keys[order]
    forward = np.where(start < end, 1, -1).astype(np.int8)[order]
    first = np.flatnonzero(np.concatenate([[True], keys[1:] != keys[:-1]])) if len(keys) else np.empty(0, np.int64)
    if not len(first):
        return keys, np.empty(0, np.int64), np.empty(0, np.int64)
    return keys[first], np.diff(first, append=len(keys)), np.add.reduceat(forward, first, dtype=np.int64)


def _check(corners: np.ndarray, count: int, *, directions: bool = True) -> None:
    _, uses, balance = _edge_balance(*_edges(corners), count)
    open_edges = int((uses % 2).sum())
    if open_edges:
        raise NotClosed(f"Its surface has holes ({open_edges} open edges), so the halves would not be solid")
    if directions and np.any(balance):
        raise NotClosed("Some of its faces face the wrong way, so the halves would not be solid")


def check_closed(vertices: np.ndarray, triangles: np.ndarray, *, directions: bool = True) -> None:
    """Raises NotClosed. Without `directions`, faces that look the wrong way are fine."""
    places, count = weld(vertices)
    _check(places[triangles], count, directions=directions)


class _Points:
    """The places of a mesh by number, and after them the points where its edges go through the plane."""

    def __init__(self, vertices: np.ndarray, distance: np.ndarray):
        self.at = vertices
        self.known = len(vertices)  # what is numbered from here on lies in the plane
        self._distance = distance

    def crossings(self, start: np.ndarray, end: np.ndarray) -> np.ndarray:
        """The number of the point on each edge; the triangles on both sides of an edge get the same one."""
        keys, numbers = np.unique(
            np.minimum(start, end).astype(np.int64) * self.known + np.maximum(start, end), return_inverse=True
        )
        a, b = keys // self.known, keys % self.known
        part = (self._distance[a] / (self._distance[a] - self._distance[b]))[:, None]
        points = self.at[a] * (1 - part) + self.at[b] * part
        self.at = np.concatenate([self.at, points.astype(np.float32)])
        return (numbers.reshape(-1) + self.known).astype(np.int32)


def _divided(corners: np.ndarray, sides: np.ndarray, points: _Points) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Triangles that go through the plane as (pieces, the row each came from, the side each is on)."""
    rows = np.arange(len(corners))
    through_corner = np.any(sides == 0, axis=1)
    # Start each at the corner in the plane, or else at the one that is alone on its side.
    alone = np.where(through_corner[:, None], sides == 0, sides == -np.sign(sides.sum(axis=1))[:, None])
    turn = (np.argmax(alone, axis=1)[:, None] + np.arange(3)) % 3
    a, b, c = np.take_along_axis(corners, turn, axis=1).T
    side_a, side_b, side_c = np.take_along_axis(sides, turn, axis=1).T
    one, two = through_corner, ~through_corner
    # one edge is crossed (b-c), or two are (a-b and c-a)
    crossed = points.crossings(np.concatenate([b[one], a[two], c[two]]), np.concatenate([c[one], b[two], a[two]]))
    p, q, r = np.split(crossed, [int(one.sum()), int(one.sum() + two.sum())])
    pieces = [
        (a[one], b[one], p, rows[one], side_b[one]),
        (a[one], p, c[one], rows[one], side_c[one]),
        (a[two], q, r, rows[two], side_a[two]),
        (q, b[two], c[two], rows[two], side_b[two]),
        (q, c[two], r, rows[two], side_b[two]),
    ]
    x, y, z, row, side = (np.concatenate(column) for column in zip(*pieces, strict=True))
    return np.stack([x, y, z], axis=1), row, side


def _loops(edges: list[tuple[int, int]]) -> list[list[int]]:
    """Edges that lead from corner to corner, as closed outlines that pass each corner once."""
    onward: dict[int, list[int]] = defaultdict(list)
    for start, end in edges:
        onward[start].append(end)
    loops = []
    for start in list(onward):
        path, place = [start], {start: 0}
        while onward[path[-1]]:
            following = onward[path[-1]].pop()
            if following not in place:
                place[following] = len(path)
                path.append(following)
                continue
            back = place[following]
            loops.append(path[back:])
            for passed in path[back + 1 :]:
                del place[passed]
            del path[back + 1 :]
    return loops


def _across(normal: np.ndarray) -> np.ndarray:
    """Two directions in the plane, as columns, that turn counterclockwise when the normal points at the viewer."""
    aside = np.eye(3)[np.argmin(np.abs(normal))]
    u = np.cross(aside, normal)
    u /= np.linalg.norm(u)
    return np.stack([u, np.cross(normal, u)], axis=1)


def _doubled_area(outline: np.ndarray) -> float:
    """Of an outline in the plane; negative when it turns clockwise."""
    x, y = (outline - outline[0]).T
    return float((x * np.roll(y, -1) - y * np.roll(x, -1)).sum())


def _cut_face(triangles: np.ndarray, in_plane: np.ndarray, points: _Points, outward: np.ndarray) -> np.ndarray:
    """Triangles that close a half where the plane left it open."""
    start, end = _edges(triangles)
    both = in_plane[start] & in_plane[end]
    count = len(points.at)
    keys, _, balance = _edge_balance(start[both], end[both], count)
    edges: list[tuple[int, int]] = []
    for key, times in zip(keys[balance != 0].tolist(), balance[balance != 0].tolist(), strict=True):
        low, high = divmod(key, count)
        edges += [(high, low) if times > 0 else (low, high)] * abs(times)
    loops = _loops(edges)
    if not loops:
        return np.empty((0, 3), np.int32)
    flat = [points.at[loop].astype(np.float64) @ _across(outward) for loop in loops]
    # An outline has to turn counterclockwise and a hole clockwise; a mesh that is inside out has it the other way.
    area = sum(_doubled_area(p) for p in flat)
    if area < 0:
        loops, flat = [loop[::-1] for loop in loops], [p[::-1] for p in flat]
    filled = manifold3d.triangulate(flat)
    numbers = np.array([corner for loop in loops for corner in loop], np.int32)[np.asarray(filled)]
    return numbers[:, ::-1] if area < 0 else numbers


def cut_mesh(vertices: np.ndarray, triangles: np.ndarray, normal: np.ndarray, offset: float) -> tuple[Half, Half]:
    """The half behind the plane (where normal * point < offset) and the one in front of it.

    Raises NotClosed, or ValueError when the plane leaves nothing on one side."""
    places, count = weld(vertices)
    corners = places[triangles]
    first = np.empty(count, np.int32)
    first[places] = np.arange(len(vertices), dtype=np.int32)
    del places
    _check(corners, count)

    length = float(np.linalg.norm(normal))
    normal = normal / length
    distance = vertices[first].astype(np.float64) @ normal - offset / length
    distance[np.abs(distance) <= _IN_PLANE_MM] = 0
    side = np.sign(distance).astype(np.int8)
    if not (np.any(side < 0) and np.any(side > 0)):
        raise ValueError("The cut does not go through the object")

    points = _Points(vertices[first], distance)
    sides = side[corners]
    low, high = sides.min(axis=1), sides.max(axis=1)
    crossing = np.flatnonzero((low < 0) & (high > 0))
    pieces, rows, piece_sides = _divided(corners[crossing], sides[crossing], points)
    in_plane = np.ones(len(points.at), bool)
    in_plane[:count] = side == 0

    def half(which: int, kept: np.ndarray) -> Half:
        mine = piece_sides == which
        body = np.concatenate([corners[kept], pieces[mine]])
        face = _cut_face(body, in_plane, points, -which * normal)
        used, numbers = np.unique(np.concatenate([body, face]), return_inverse=True)
        source = np.concatenate([kept, crossing[rows[mine]], np.full(len(face), -1)]).astype(np.int32)
        whole = np.arange(len(source)) < len(kept)
        return Half(points.at[used], numbers.reshape(-1, 3).astype(np.int32), source, whole)

    # A triangle that lies in the plane is on neither side: the cut face takes its place.
    return half(-1, np.flatnonzero((low < 0) & (high <= 0))), half(1, np.flatnonzero((low >= 0) & (high > 0)))
