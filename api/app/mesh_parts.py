"""Which triangles of a mesh belong together: the parts of a model that do not touch each other.

Triangles that share a corner point are one part. Corners are matched by their exact coordinates, not by their number in
the file, because an STL has none and some 3MF writers repeat a point. The inner wall of a hollow part does not touch
the outer one, so it is found by looking what lies inside what, and stays with the part around it.

Everything is done on numpy arrays of the smallest type that fits, because a model can have millions of triangles and
Trident often runs on a small machine.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

# More parts than this and the picker, the slicer and the user are all lost; it is usually a mesh in shreds.
MAX_PARTS = 200
# Pieces that do not touch, before cavities are put back with their parts. Above it the mesh is not looked at further.
_MAX_PIECES = 1000
# The least triangles that can enclose anything.
_MIN_TRIANGLES = 4
_CHUNK = 1 << 18


class TooManyParts(ValueError):
    def __init__(self, count: int):
        self.count = count
        super().__init__(
            f"This model falls into {count} separate pieces, which usually means that its mesh is damaged. "
            f"Up to {MAX_PARTS} objects are supported."
        )


@dataclass
class Parts:
    labels: np.ndarray  # the part of each triangle, numbered in file order; -1 for a stray triangle
    count: int
    strays: int  # pieces of too few triangles to enclose anything, which are left out


def _point_hashes(vertices: np.ndarray) -> np.ndarray:
    """A 64-bit number for each point; points in the same place get the same one."""
    out = np.empty(len(vertices), np.uint64)
    for i in range(0, len(vertices), _CHUNK):
        # + 0.0 turns -0.0 into 0.0, which is the same place
        bits = (vertices[i : i + _CHUNK] + np.float32(0)).astype(np.float32).view(np.uint32).astype(np.uint64)
        mixed = bits[:, 0] * np.uint64(0x9E3779B97F4A7C15)
        mixed = ((mixed ^ (mixed >> np.uint64(29))) + bits[:, 1]) * np.uint64(0xBF58476D1CE4E5B9)
        mixed = ((mixed ^ (mixed >> np.uint64(32))) + bits[:, 2]) * np.uint64(0x94D049BB133111EB)
        out[i : i + _CHUNK] = mixed ^ (mixed >> np.uint64(31))
    return out


def weld(vertices: np.ndarray) -> tuple[np.ndarray, int]:
    """(a number for each vertex, the same for vertices in the same place; how many places there are)."""
    if not len(vertices):
        return np.empty(0, np.int32), 0
    hashes = _point_hashes(vertices)
    order = np.argsort(hashes)
    hashes = hashes[order]
    is_new = np.empty(len(order), bool)
    is_new[0] = False
    np.not_equal(hashes[1:], hashes[:-1], out=is_new[1:])
    del hashes
    numbers = np.cumsum(is_new, dtype=np.int32)
    ids = np.empty(len(order), np.int32)
    ids[order] = numbers
    return ids, int(numbers[-1]) + 1


def _compressed(labels: np.ndarray) -> np.ndarray:
    """Every label replaced by the one at the end of its chain."""
    while True:
        further = labels[labels]
        if np.array_equal(further, labels):
            return labels
        labels = further


def connected(triangles: np.ndarray, vertex_count: int) -> np.ndarray:
    """For each vertex, the lowest vertex it is connected to through triangles."""
    labels = np.arange(vertex_count, dtype=np.int32)
    edges = np.concatenate([triangles[:, [0, 1]], triangles[:, [1, 2]]])
    while len(edges):
        ends = labels[edges]
        apart = ends[:, 0] != ends[:, 1]
        edges, ends = edges[apart], ends[apart]
        np.minimum.at(labels, ends.max(axis=1), ends.min(axis=1))
        labels = _compressed(labels)
    return labels


def _numbered(labels: np.ndarray) -> tuple[np.ndarray, int]:
    """The labels as 0, 1, 2... in the order in which they first appear."""
    _, first, inverse = np.unique(labels, return_index=True, return_inverse=True)
    rank = np.empty(len(first), np.int32)
    rank[np.argsort(first)] = np.arange(len(first), dtype=np.int32)
    return rank[inverse.reshape(-1)], len(first)


class _Pieces:
    """The pieces of a mesh: their boxes, volumes and triangles."""

    def __init__(self, vertices: np.ndarray, triangles: np.ndarray, labels: np.ndarray, count: int):
        self._vertices, self._triangles = vertices, triangles
        self.count = count
        self._order = np.argsort(labels, kind="stable")
        self._starts = np.searchsorted(labels[self._order], np.arange(count + 1))
        self.low = np.empty((count, 3))
        self.high = np.empty((count, 3))
        self.volume = np.empty(count)
        for n in range(count):
            corners = self.corners(n)
            self.low[n], self.high[n] = corners.min(axis=(0, 1)), corners.max(axis=(0, 1))
            a, b, c = np.moveaxis(corners - self.low[n], 1, 0)
            self.volume[n] = float(np.einsum("ij,ij->", a, np.cross(b, c))) / 6

    def corners(self, n: int) -> np.ndarray:
        """The triangles of piece n as (count, 3 corners, xyz)."""
        chosen = self._order[self._starts[n] : self._starts[n + 1]]
        return self._vertices[self._triangles[chosen]].astype(np.float64)

    def around(self, n: int) -> list[int]:
        """The pieces that piece n lies inside of, the smallest first."""
        fits = np.all(self.low < self.low[n], axis=1) & np.all(self.high > self.high[n], axis=1)
        inside = [int(k) for k in np.flatnonzero(fits) if _encloses(self.corners(int(k)), self.corners(n)[0, 0])]
        return sorted(inside, key=lambda k: abs(self.volume[k]))


def _encloses(corners: np.ndarray, point: np.ndarray) -> bool:
    """Whether a line straight up from the point leaves through the surface an odd number of times."""
    size = np.ptp(corners[:, :, :2], axis=(0, 1)).max()
    # A little to the side, so that the line does not run along an edge.
    x, y = point[:2] + size * np.array([1.234567e-6, 2.718281e-6])
    hit = np.all([corners[:, :, 0].min(axis=1) <= x, corners[:, :, 0].max(axis=1) >= x], axis=0)
    hit &= np.all([corners[:, :, 1].min(axis=1) <= y, corners[:, :, 1].max(axis=1) >= y], axis=0)
    a, b, c = np.moveaxis(corners[hit], 1, 0)
    area = (b[:, 0] - a[:, 0]) * (c[:, 1] - a[:, 1]) - (c[:, 0] - a[:, 0]) * (b[:, 1] - a[:, 1])
    upright = area == 0
    area[upright] = 1
    s = ((x - a[:, 0]) * (c[:, 1] - a[:, 1]) - (c[:, 0] - a[:, 0]) * (y - a[:, 1])) / area
    t = ((b[:, 0] - a[:, 0]) * (y - a[:, 1]) - (x - a[:, 0]) * (b[:, 1] - a[:, 1])) / area
    height = a[:, 2] + s * (b[:, 2] - a[:, 2]) + t * (c[:, 2] - a[:, 2])
    crossed = ~upright & (s >= 0) & (t >= 0) & (s + t <= 1) & (height > point[2])
    return bool(np.count_nonzero(crossed) % 2)


def _owners(pieces: _Pieces) -> np.ndarray:
    """The piece each piece belongs to: itself, or the part around it when it is the wall of a cavity in that part.

    A wall faces the other way than the part it is in, so its signed volume has the other sign. A body inside a body
    faces the same way and is a part of its own, and so is whatever lies in a cavity."""
    owner = np.arange(pieces.count, dtype=np.int32)
    around = [pieces.around(n) for n in range(pieces.count)]
    for n in sorted(range(pieces.count), key=lambda n: len(around[n])):  # from the outside in
        if not around[n]:
            continue
        nearest = around[n][0]
        in_a_solid = owner[nearest] == nearest
        if in_a_solid and (pieces.volume[nearest] < 0) != (pieces.volume[n] < 0):
            owner[n] = nearest
    return owner


def find_parts(vertices: np.ndarray, triangles: np.ndarray, *, limit: int = MAX_PARTS) -> Parts:
    """The parts of a mesh that do not touch each other (see the module text). Raises TooManyParts."""
    if not np.isfinite(vertices).all():
        raise ValueError("This model has corners without a valid position")
    places, place_count = weld(vertices)
    corners = places[triangles]
    del places
    labels, count = _numbered(connected(corners, place_count)[corners[:, 0]])
    del corners
    big = np.bincount(labels, minlength=count) >= _MIN_TRIANGLES
    kept = int(big.sum())
    if kept > _MAX_PIECES:
        raise TooManyParts(kept)
    number = np.where(big, np.cumsum(big) - 1, -1).astype(np.int32)
    labels = number[labels]
    if kept > 1:
        chosen = labels >= 0
        owner = _owners(_Pieces(vertices, triangles[chosen], labels[chosen], kept))
        numbers, kept = _numbered(owner)
        labels = np.where(chosen, numbers[labels], -1).astype(np.int32)
    if kept > limit:
        raise TooManyParts(kept)
    return Parts(labels=labels, count=kept, strays=count - int(big.sum()))
