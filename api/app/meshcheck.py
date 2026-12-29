"""Upload-time check of an STL for the mesh defects OrcaSlicer repairs itself.

The slicer already repairs these when it loads the file, silently. This only
finds out what is wrong so the user can be told, and so a defect it cannot
repair (holes) is flagged rather than discovered as a bad print. No mesh
library: the file is welded by exact vertex coordinates and its edges are
counted, on numpy arrays, so that a large model does not fill the memory.

Fixed by the slicer on load (verified against the CLI with --info):
degenerate and duplicate triangles, inconsistent triangle orientation, and a
mesh that is inside-out. Not fixed: open edges (holes) and edges shared by
more than two triangles.
"""

from __future__ import annotations

import re
from array import array
from pathlib import Path

import numpy as np

from .mesh_parts import weld
from .schemas import MeshReport

# Above this the check costs too long, and too much memory, inside an upload request.
MAX_TRIANGLES = 5_000_000
_CHUNK = 1 << 18
_FACET = np.dtype([("normal", "<f4", 3), ("corners", "<f4", (3, 3)), ("attributes", "<u2")])
_ASCII_VERTEX = re.compile(rb"vertex\s+(\S+)\s+(\S+)\s+(\S+)")


def read_stl(path: Path) -> np.ndarray | None:
    """The triangles of an STL as (count, 3 corners, xyz), or None if it is unreadable or too big."""
    size = path.stat().st_size
    with path.open("rb") as f:
        head = f.read(84)
    if len(head) == 84:
        count = int.from_bytes(head[80:84], "little")
        if 84 + 50 * count == size:  # a binary STL's size is fixed by its header
            if not 0 < count <= MAX_TRIANGLES:
                return None
            return np.array(np.memmap(path, _FACET, "r", 84)["corners"])
    return _read_ascii(path)


def _read_ascii(path: Path) -> np.ndarray | None:
    coords = array("f")
    try:
        with path.open("rb") as f:
            for line in f:
                for found in _ASCII_VERTEX.finditer(line):
                    coords.extend((float(found[1]), float(found[2]), float(found[3])))
                if len(coords) > 9 * MAX_TRIANGLES:
                    return None
    except ValueError:
        return None
    if not coords or len(coords) % 9:
        return None
    return np.frombuffer(coords, np.float32).reshape(-1, 3, 3)


def _shapes(corners: np.ndarray, places: np.ndarray) -> tuple[np.ndarray, float]:
    """(which triangles have a repeated corner or their corners on one line, the signed volume of the others)."""
    flat = (places[:, 0] == places[:, 1]) | (places[:, 1] == places[:, 2]) | (places[:, 0] == places[:, 2])
    volume = 0.0
    for i in range(0, len(corners), _CHUNK):
        a, b, c = np.moveaxis(corners[i : i + _CHUNK].astype(np.float64), 1, 0)
        flat[i : i + _CHUNK] |= ~np.cross(b - a, c - a).any(axis=1)
        volumes = np.einsum("ij,ij->i", a, np.cross(b, c))
        volume += float(volumes[~flat[i : i + _CHUNK]].sum()) / 6
    return flat, volume


def _unique_faces(faces: np.ndarray, place_count: int) -> np.ndarray:
    """The faces without repeats (the same three corners in any order); the first of each is kept."""
    low, middle, high = np.sort(faces, axis=1).astype(np.uint64).T
    # Three numbers do not fit in one of 64 bits, so the first two are given a number for the pair.
    _, pairs = np.unique(low * np.uint64(place_count) + middle, return_inverse=True)
    keys = pairs.reshape(-1).astype(np.uint64) * np.uint64(place_count) + high
    del low, middle, high, pairs
    _, first = np.unique(keys, return_index=True)
    return faces[np.sort(first)]


def _edge_counts(faces: np.ndarray, place_count: int) -> tuple[int, int, int]:
    """(open edges, edges shared by more than two faces, edges whose two faces disagree on direction)."""
    starts = np.concatenate([faces[:, 0], faces[:, 1], faces[:, 2]]).astype(np.int64)
    ends = np.concatenate([faces[:, 1], faces[:, 2], faces[:, 0]]).astype(np.int64)
    forward = starts < ends
    keys = np.minimum(starts, ends) * place_count + np.maximum(starts, ends)
    del starts, ends
    order = np.argsort(keys)
    keys, forward = keys[order], forward[order]
    del order
    first = np.flatnonzero(np.concatenate([[True], keys[1:] != keys[:-1]])) if len(keys) else np.empty(0, np.int64)
    uses = np.diff(first, append=len(keys))
    ahead = np.add.reduceat(forward.astype(np.int64), first) if len(first) else first
    return (
        int(np.count_nonzero(uses == 1)),
        int(np.count_nonzero(uses > 2)),
        int(np.count_nonzero((uses == 2) & (ahead != 1))),
    )


def analyze_stl(path: Path) -> MeshReport | None:
    """None when the file cannot be analysed (not a readable STL, too large)."""
    try:
        corners = read_stl(path)
    except OSError:
        return None
    if corners is None:
        return None
    places, place_count = weld(corners.reshape(-1, 3))
    places = places.reshape(-1, 3)
    flat, signed_volume = _shapes(corners, places)
    del corners
    faces = places[~flat]
    unique = _unique_faces(faces, place_count)
    open_edges, nonmanifold, inconsistent = _edge_counts(unique, place_count)
    return MeshReport(
        degenerate_faces=int(flat.sum()),
        duplicate_faces=len(faces) - len(unique),
        inconsistent_edges=inconsistent,
        inverted=signed_volume < 0 and inconsistent == 0 and open_edges == 0,
        open_edges=open_edges,
        nonmanifold_edges=nonmanifold,
    )
