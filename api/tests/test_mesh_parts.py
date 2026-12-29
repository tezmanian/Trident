import itertools
import random

import numpy as np
import pytest
from mesh_shapes import box, joined

from app import mesh_parts


def _find(mesh, **options):
    vertices, faces = mesh
    return mesh_parts.find_parts(np.array(vertices, np.float32), np.array(faces, np.int32), **options)


def _sizes(found):
    return [int((found.labels == n).sum()) for n in range(found.count)]


def test_parts_that_do_not_touch_are_told_apart_in_file_order():
    found = _find(joined(box(0, 0, 0, 10, 10, 10), box(20, 0, 0, 5, 5, 5), box(0, 30, 0, 1, 1, 1)))
    assert found.count == 3
    assert found.labels.tolist() == [0] * 12 + [1] * 12 + [2] * 12


def test_triangles_are_joined_by_where_their_corners_are_not_by_their_numbers():
    vertices, faces = box(0, 0, 0, 10, 10, 10)
    loose = [vertices[i] for face in faces for i in face]  # as in an STL: every triangle has its own corners
    found = _find((loose, [(3 * i, 3 * i + 1, 3 * i + 2) for i in range(len(faces))]))
    assert found.count == 1


def test_minus_zero_is_the_same_place_as_zero():
    (below, faces), above = box(-10, -10, -10, 10, 10, 10), box(0, 0, 0, 5, 5, 5)
    signed = [tuple(-0.0 if v == 0 else v for v in p) for p in below]
    assert _find(joined((signed, faces), above)).count == 1


def test_parts_sharing_only_a_corner_stay_together():
    assert _find(joined(box(0, 0, 0, 10, 10, 10), box(10, 10, 10, 10, 10, 10))).count == 1


def test_the_wall_of_a_cavity_stays_with_the_part_around_it():
    hollow = joined(box(0, 0, 0, 30, 30, 30), box(5, 5, 5, 20, 20, 20, inward=True), box(50, 0, 0, 5, 5, 5))
    found = _find(hollow)
    assert found.count == 2
    assert _sizes(found) == [24, 12]


def test_a_loose_part_inside_a_cavity_is_its_own():
    rattle = joined(
        box(0, 0, 0, 30, 30, 30),
        box(5, 5, 5, 20, 20, 20, inward=True),
        box(10, 10, 10, 5, 5, 5),
        box(12, 12, 12, 1, 1, 1, inward=True),
    )
    assert _sizes(_find(rattle)) == [24, 24]


def test_loose_parts_in_the_same_cavity_are_not_joined():
    walls = joined(box(0, 0, 0, 30, 30, 30), box(5, 5, 5, 20, 20, 20, inward=True))
    assert _find(joined(walls, box(7, 7, 7, 4, 4, 4), box(15, 15, 15, 4, 4, 4))).count == 3


def test_a_body_inside_a_solid_one_is_its_own():
    assert _find(joined(box(0, 0, 0, 30, 30, 30), box(10, 10, 10, 5, 5, 5))).count == 2


def test_a_part_wound_inside_out_next_to_another_is_its_own():
    corner = joined(box(0, 0, 0, 30, 5, 30), box(0, 5, 0, 5, 25, 30))
    assert _find(joined(corner, box(15, 15, 10, 5, 5, 5, inward=True))).count == 2


@pytest.mark.parametrize("value", [float("nan"), float("inf")])
def test_a_corner_without_a_position_is_an_error(value):
    vertices, faces = box(0, 0, 0, 1, 1, 1)
    with pytest.raises(ValueError, match="position"):
        _find(([*vertices[:-1], (value, 0, 0)], faces))


def test_a_part_in_a_recess_is_not_taken_for_a_cavity():
    # The tray's box is around the pin, but the pin is not inside the tray's walls.
    tray = joined(box(0, 0, 0, 30, 30, 2), box(40, 0, 0, 5, 5, 5, inward=True))
    assert _find(tray).count == 2


def test_a_model_wound_inside_out_keeps_its_cavities():
    turned = joined(box(0, 0, 0, 30, 30, 30, inward=True), box(5, 5, 5, 20, 20, 20))
    assert _find(turned).count == 1


def test_stray_triangles_are_left_out_and_counted():
    stray = ([(100, 0, 0), (101, 0, 0), (100, 1, 0)], [(0, 1, 2)])
    found = _find(joined(box(0, 0, 0, 10, 10, 10), stray))
    assert (found.count, found.strays) == (1, 1)
    assert found.labels.tolist() == [0] * 12 + [-1]


def test_a_mesh_in_too_many_pieces_is_refused():
    many = joined(*(box(3 * i, 0, 0, 1, 1, 1) for i in range(6)))
    with pytest.raises(mesh_parts.TooManyParts) as caught:
        _find(many, limit=5)
    assert caught.value.count == 6


@pytest.mark.parametrize("seed", range(5))
def test_random_graphs_match_a_plain_search(seed):
    rng = random.Random(seed)  # noqa: S311
    count = 400
    edges = [(rng.randrange(count), rng.randrange(count), rng.randrange(count)) for _ in range(180)]
    # one long chain, the worst case for passing a number along
    chain = list(range(count, count + 300))
    rng.shuffle(chain)
    edges += [(a, b, b) for a, b in itertools.pairwise(chain)]
    parent = list(range(count + 300))

    def find(x):
        while parent[x] != x:
            x = parent[x]
        return x

    for a, b, c in edges:
        parent[find(a)] = find(b)
        parent[find(b)] = find(c)
    labels = mesh_parts.connected(np.array(edges, np.int32), count + 300)
    groups = {}
    for vertex, label in enumerate(labels.tolist()):
        groups.setdefault(label, set()).add(find(vertex))
    assert all(len(roots) == 1 for roots in groups.values())
    assert len(groups) == len({find(v) for v in range(count + 300)})
