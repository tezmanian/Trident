"""Cutting a mesh with a plane: both halves have to be closed again."""

import math
from collections import Counter

import numpy as np
import pytest
from mesh_shapes import box, joined

from app.mesh_cut import NotClosed, check_closed, cut_mesh


def _arrays(mesh):
    return np.array(mesh[0], np.float32), np.array(mesh[1], np.int32)


def _volume(half) -> float:
    a, b, c = np.moveaxis(half.vertices[half.triangles].astype(float), 1, 0)
    return float(np.einsum("ij,ij->", a, np.cross(b, c))) / 6


def _is_closed(half) -> bool:
    edges = Counter()
    for a, b, c in half.triangles.tolist():
        for start, end in ((a, b), (b, c), (c, a)):
            edges[(min(start, end), max(start, end))] += 1 if start < end else -1
    return not any(edges.values())


def _cut(mesh, normal=(0, 0, 1), offset=5.0):
    vertices, triangles = _arrays(mesh)
    halves = cut_mesh(vertices, triangles, np.array(normal, float), offset)
    assert all(_is_closed(h) for h in halves)
    return halves


def _tube(sides: int):
    """A round tube with a hole through it, made of a ring of quads."""
    vertices, faces = [], []
    for i in range(sides):
        at = 2 * math.pi * i / sides
        vertices += [(r * math.cos(at), r * math.sin(at), z) for r, z in ((10, 0), (10, 20), (6, 20), (6, 0))]
        a, b = 4 * i, 4 * ((i + 1) % sides)
        for k in range(4):
            m = (k + 1) % 4
            faces += [(a + k, b + k, b + m), (a + k, b + m, a + m)]
    return vertices, faces


def test_a_box_becomes_two_closed_boxes():
    below, above = _cut(box(0, 0, 0, 10, 20, 30), offset=12)
    assert (_volume(below), _volume(above)) == pytest.approx((2400, 3600))
    assert below.vertices[:, 2].max() == above.vertices[:, 2].min() == 12


def test_the_cut_can_be_at_an_angle():
    below, above = _cut(box(0, 0, 0, 10, 10, 10), normal=(1, 0, 1), offset=5)
    assert (_volume(below), _volume(above)) == pytest.approx((125, 875))


@pytest.mark.parametrize(
    ("normal", "offset"), [((0, 0, 1), 7.3), ((1, 0, 0), 0.0), ((1, 0, 0), 8.0), ((0.3, 0.2, 1), 9)]
)
def test_a_hole_through_the_cut_stays_a_hole(normal, offset):
    tube = _tube(24)
    area = 24 / 2 * math.sin(2 * math.pi / 24) * (100 - 36)
    below, above = _cut(tube, normal, offset)
    assert _volume(below) + _volume(above) == pytest.approx(area * 20, rel=1e-4)
    assert _volume(below) > 0 and _volume(above) > 0


def test_a_cavity_opens_into_the_cut():
    hollow = joined(box(0, 0, 0, 20, 20, 20), box(4, 4, 4, 12, 12, 12, inward=True))
    below, above = _cut(hollow, offset=10)
    assert (_volume(below), _volume(above)) == pytest.approx((4000 - 864, 4000 - 864))
    cut_face = below.triangles[below.source < 0]
    centres = below.vertices[cut_face].mean(axis=1)
    assert not np.any(np.all(abs(centres[:, :2] - 10) < 5.9, axis=1)), "the cavity was filled"


def test_corners_and_faces_that_lie_in_the_plane():
    """One box ends at the plane, one starts there and one goes through it."""
    row = joined(box(0, 0, 0, 5, 5, 5), box(10, 0, 5, 5, 5, 5), box(20, 0, 0, 5, 5, 10))
    below, above = _cut(row, offset=5)
    assert (_volume(below), _volume(above)) == pytest.approx((250, 250))
    for half in (below, above):  # nothing flat is left where only a face touched the plane
        assert {tuple(x) for x in np.unique(half.vertices[:, :1] // 10, axis=0)} <= {(0.0,), (1.0,), (2.0,)}
    assert below.vertices[:, 0].max() == 25 and not np.any((below.vertices[:, 0] >= 10) & (below.vertices[:, 0] <= 15))


def test_a_plane_through_an_edge():
    below, above = _cut(box(0, 0, 0, 10, 10, 10), normal=(1, 1, 0), offset=10)
    assert (_volume(below), _volume(above)) == pytest.approx((500, 500))


def test_parts_that_run_into_each_other_stay_closed():
    below, above = _cut(joined(box(0, 0, 0, 10, 10, 10), box(5, 5, 0, 10, 10, 10)))
    assert (_volume(below), _volume(above)) == pytest.approx((1000, 1000))


def test_a_mesh_that_is_inside_out_stays_so():
    below, above = _cut(box(0, 0, 0, 10, 10, 10, inward=True), offset=4)
    assert (_volume(below), _volume(above)) == pytest.approx((-400, -600))


def test_corners_are_matched_by_place():
    vertices, triangles = _arrays(box(0, 0, 0, 10, 10, 10))
    loose = vertices[triangles].reshape(-1, 3)
    halves = cut_mesh(loose, np.arange(36, dtype=np.int32).reshape(-1, 3), np.array([0, 0, 1.0]), 5.0)
    assert all(_is_closed(h) for h in halves)


def test_every_triangle_says_where_it_came_from():
    below, _ = _cut(box(0, 0, 0, 10, 10, 10))
    kept = below.source[below.whole]
    assert sorted(kept.tolist()) == [0, 1]  # the bottom
    assert set(below.source[~below.whole & (below.source >= 0)].tolist()) == set(range(4, 12))
    assert np.all(below.vertices[below.triangles[below.source < 0]][:, :, 2] == 5)


@pytest.mark.parametrize("offset", [-1.0, 0.0, 9.99995, 10.0, 11.0])
def test_a_plane_that_misses_is_refused(offset):
    with pytest.raises(ValueError, match="does not go through"):
        _cut(box(0, 0, 0, 10, 10, 10), offset=offset)


def test_a_mesh_with_a_hole_is_refused():
    vertices, faces = box(0, 0, 0, 10, 10, 10)
    with pytest.raises(NotClosed, match="3 open edges"):
        cut_mesh(*_arrays((vertices, faces[1:])), np.array([0, 0, 1.0]), 5.0)
    check_closed(*_arrays((vertices, faces)))


def test_a_face_turned_around_is_refused():
    vertices, faces = box(0, 0, 0, 10, 10, 10)
    with pytest.raises(NotClosed, match="face the wrong way"):
        check_closed(*_arrays((vertices, [faces[0][::-1], *faces[1:]])))
