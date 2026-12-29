"""Small meshes and 3MF files for the tests of splitting a model into objects."""

import struct
import zipfile
from pathlib import Path

NS = "http://schemas.microsoft.com/3dmanufacturing/core/2015/02"
# The slicer finds the model of a 3MF by this, and refuses one without it.
_RELS = (
    '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    '<Relationship Target="/3D/3dmodel.model" Id="rel-1" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>'
    "</Relationships>"
)
PROD = "http://schemas.microsoft.com/3dmanufacturing/production/2015/06"
_FACES = [
    (0, 2, 1),
    (0, 3, 2),
    (4, 5, 6),
    (4, 6, 7),
    (0, 1, 5),
    (0, 5, 4),
    (1, 2, 6),
    (1, 6, 5),
    (2, 3, 7),
    (2, 7, 6),
    (3, 0, 4),
    (3, 4, 7),
]

Mesh = tuple[list[tuple[float, float, float]], list[tuple[int, int, int]]]


def box(x: float, y: float, z: float, w: float, d: float, h: float, *, inward: bool = False) -> Mesh:
    """A closed box with its low corner at (x, y, z); `inward` turns its faces to the inside, as the wall of a cavity."""
    corners = [(0, 0, 0), (w, 0, 0), (w, d, 0), (0, d, 0), (0, 0, h), (w, 0, h), (w, d, h), (0, d, h)]
    faces = [(a, c, b) for a, b, c in _FACES] if inward else list(_FACES)
    return [(x + a, y + b, z + c) for a, b, c in corners], faces


def joined(*meshes: Mesh) -> Mesh:
    """Several meshes as one, sharing nothing."""
    vertices: list = []
    faces: list = []
    for v, f in meshes:
        faces += [(a + len(vertices), b + len(vertices), c + len(vertices)) for a, b, c in f]
        vertices += v
    return vertices, faces


def write_stl(path: Path, mesh: Mesh) -> Path:
    vertices, faces = mesh
    body = b"".join(struct.pack("<12fH", 0, 0, 0, *vertices[a], *vertices[b], *vertices[c], 0) for a, b, c in faces)
    path.write_bytes(b"binary".ljust(80, b"\0") + struct.pack("<I", len(faces)) + body)
    return path


def mesh_xml(mesh: Mesh, paint: dict[int, str] | None = None) -> str:
    """A <mesh>; `paint` gives the extra attributes of a triangle by its number."""
    vertices, faces = mesh
    points = "".join(f'<vertex x="{x}" y="{y}" z="{z}"/>' for x, y, z in vertices)
    triangles = "".join(
        f'<triangle v1="{a}" v2="{b}" v3="{c}"{(paint or {}).get(i, "")}/>' for i, (a, b, c) in enumerate(faces)
    )
    return f"<mesh><vertices>{points}</vertices><triangles>{triangles}</triangles></mesh>"


def write_3mf(path: Path, resources: str, build: str, settings: str | None = None, files: dict | None = None) -> Path:
    model = (
        f'<?xml version="1.0" encoding="UTF-8"?><model unit="millimeter" xmlns="{NS}" xmlns:p="{PROD}">'
        f"<resources>{resources}</resources><build>{build}</build></model>"
    )
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("_rels/.rels", _RELS)
        zf.writestr("3D/3dmodel.model", model)
        if settings is not None:
            zf.writestr("Metadata/model_settings.config", f"<config>{settings}</config>")
        for name, text in (files or {}).items():
            zf.writestr(name, text)
    return path


def sub_model(objects: str) -> str:
    return (
        f'<?xml version="1.0"?><model unit="millimeter" xmlns="{NS}"><resources>{objects}</resources><build/></model>'
    )
