"""Reads the .model files of a 3MF as a stream, so that a large mesh never becomes a tree of objects in memory.

A mesh of a million triangles is about 90 MB of XML and ten times that as an ElementTree. Trident needs little of it: how
the objects are put together, how big they are and how they are painted (`ModelFiles.scan`), and the points and
triangles of one object when it is worked on (`ModelFiles.meshes`), which are kept as arrays.

`ModelScan` also says where in the file its elements are, in bytes, so that one can be replaced while the rest is copied
as it is (`Edit`, `copy_edited`).
"""

from __future__ import annotations

import xml.etree.ElementTree as ET
import zipfile
from array import array
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field
from typing import IO, Any
from xml.parsers import expat

import numpy as np

CORE = "http://schemas.microsoft.com/3dmanufacturing/core/2015/02"
PROD = "http://schemas.microsoft.com/3dmanufacturing/production/2015/06"
_CHUNK = 1 << 20
_POINTS_AT_ONCE = 100_000

Matrix = list[float]  # 3MF row-vector affine: m00 m01 m02 m10 m11 m12 m20 m21 m22 tx ty tz
Box = tuple[tuple[float, float, float], tuple[float, float, float]]  # (min, max)
IDENTITY: Matrix = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]


def parse_matrix(raw: str | None) -> Matrix:
    if not raw:
        return list(IDENTITY)
    try:
        values = [float(v) for v in raw.split()]
    except ValueError:
        return list(IDENTITY)
    return values if len(values) == 12 else list(IDENTITY)


@dataclass
class Component:
    path: str
    object_id: str
    transform: Matrix
    # The path as the file has it: the slicer compares it with the relationships letter by letter.
    written_path: str | None = None


@dataclass
class ObjectScan:
    id: str
    attributes: dict[str, str]
    start: int = 0  # where the element is in the file, in bytes
    end: int = 0
    box: Box | None = None  # of its own mesh, without its components
    components: list[Component] | None = None  # None for a mesh
    # The paint_color of its triangles: a number for each, 0 for none, else its place in `paints` counted from 1.
    painted: array | None = None
    paints: list[str] = field(default_factory=list)


@dataclass
class ItemScan:
    object_id: str
    transform: Matrix
    start: int
    end: int = 0


@dataclass
class ModelScan:
    objects: dict[str, ObjectScan] = field(default_factory=dict)
    items: list[ItemScan] = field(default_factory=list)
    resources_end: int = 0  # where </resources> starts
    has_build: bool = False


@dataclass
class Mesh:
    vertices: np.ndarray  # (n, 3) float32
    triangles: np.ndarray  # (m, 3) int32
    # What else a triangle says (paint, colour): a number for each, 0 for nothing, else its place in `extras` from 1.
    extra: np.ndarray
    extras: list[tuple[tuple[str, str], ...]]


@dataclass
class Edit:
    """Bytes start to end of a file, to be replaced by `text`."""

    start: int
    end: int
    text: Iterable[bytes] = ()


def _forbid(*_args: Any) -> int:
    raise ValueError("A 3MF file must not declare XML entities")


class _Reader:
    """Feeds one file to a handler: `start_<element>(attributes)` and `end_<element>()` for the 3MF core elements it has."""

    def __init__(self, handler: Any):
        self._handler = handler
        self._parser = expat.ParserCreate(namespace_separator="}")
        self._parser.StartElementHandler = self._start
        self._parser.EndElementHandler = self._end
        self._parser.EntityDeclHandler = _forbid
        self._parser.ExternalEntityRefHandler = _forbid
        names = {name for name in dir(handler) if name.startswith(("start_", "end_"))}
        self._starts = self._handlers(names, "start_")
        self._ends = self._handlers(names, "end_")
        self._window = b""
        self._window_at = 0

    def _handlers(self, names: set[str], prefix: str) -> dict[str, Callable]:
        return {f"{CORE}}}{n.removeprefix(prefix)}": getattr(self._handler, n) for n in names if n.startswith(prefix)}

    def _start(self, name: str, attributes: dict[str, str]) -> None:
        handle = self._starts.get(name)
        if handle is not None:
            handle(attributes)

    def _end(self, name: str) -> None:
        handle = self._ends.get(name)
        if handle is not None:
            handle()

    def position(self) -> int:
        return self._parser.CurrentByteIndex

    def end_of_element(self) -> int:
        """Where the element whose end is being handled is over. For <a/> the parser is already past it, for <a></a> it
        is at the start of the closing tag; both can be followed by another closing tag, so the text before decides."""
        at = self._parser.CurrentByteIndex - self._window_at
        closed_itself = self._window[at - 2 : at] == b"/>" and self._window_name(at) != self._handler.closing
        return self._window_at + (at if closed_itself else self._window.index(b">", at) + 1)

    def _window_name(self, at: int) -> str:
        if self._window[at : at + 2] != b"</":
            return ""
        tag = self._window[at + 2 : at + 100].split(b">", 1)[0]
        return tag.strip().decode(errors="replace").rpartition(":")[2]

    def read(self, stream: IO[bytes]) -> None:
        try:
            before = b""
            while chunk := stream.read(_CHUNK):
                self._window, self._window_at = before + chunk, self._window_at + len(self._window) - len(before)
                before = chunk
                self._parser.Parse(chunk, False)
            self._parser.Parse(b"", True)
        except expat.ExpatError as exc:
            raise ET.ParseError(str(exc)) from exc


def _attribute(attributes: dict[str, str], name: str) -> str | None:
    return attributes.get(f"{PROD}}}{name}")


class _ScanHandler:
    def __init__(self, path: str):
        self.scan = ModelScan()
        self.closing = ""  # the element being closed, for _Reader.end_of_element
        self.reader: _Reader = _Reader(self)
        self._path = path
        self._object: ObjectScan | None = None
        self._points = array("d")
        self._paint_ids: dict[str, int] = {}
        self._paint = array("i")

    def start_object(self, attributes: dict[str, str]) -> None:
        self._object = ObjectScan(attributes.get("id", ""), attributes, start=self.reader.position())
        self._paint_ids, self._paint = {}, array("i")

    def start_vertex(self, attributes: dict[str, str]) -> None:
        get = attributes.get
        self._points.extend((float(get("x", 0)), float(get("y", 0)), float(get("z", 0))))
        if len(self._points) >= 3 * _POINTS_AT_ONCE:
            self._measure()

    def _measure(self) -> None:
        """Take the points read so far into the object's box."""
        if self._object is None or not self._points:
            return
        points = np.frombuffer(self._points, np.float64).reshape(-1, 3)
        low, high = points.min(axis=0), points.max(axis=0)
        if self._object.box is not None:
            low, high = np.minimum(low, self._object.box[0]), np.maximum(high, self._object.box[1])
        x0, y0, z0 = low.tolist()
        x1, y1, z1 = high.tolist()
        self._object.box = ((x0, y0, z0), (x1, y1, z1))
        self._points = array("d")

    def start_triangle(self, attributes: dict[str, str]) -> None:
        paint = attributes.get("paint_color")
        self._paint.append(self._paint_ids.setdefault(paint, len(self._paint_ids) + 1) if paint else 0)

    def start_components(self, _attributes: dict[str, str]) -> None:
        if self._object is not None:
            self._object.components = []

    def start_component(self, attributes: dict[str, str]) -> None:
        if self._object is None or self._object.components is None:
            return
        written = _attribute(attributes, "path")
        path = (written or self._path).lstrip("/")
        transform = parse_matrix(attributes.get("transform"))
        self._object.components.append(Component(path, attributes.get("objectid", ""), transform, written))

    def end_object(self) -> None:
        if self._object is None:
            return
        self._measure()
        if self._paint_ids:
            self._object.painted, self._object.paints = self._paint, list(self._paint_ids)
        self.closing = "object"
        self._object.end = self.reader.end_of_element()
        if self._object.id:
            self.scan.objects.setdefault(self._object.id, self._object)
        self._object = None

    def end_resources(self) -> None:
        self.scan.resources_end = self.reader.position()

    def start_build(self, _attributes: dict[str, str]) -> None:
        self.scan.has_build = True

    def start_item(self, attributes: dict[str, str]) -> None:
        transform = parse_matrix(attributes.get("transform"))
        self.scan.items.append(ItemScan(attributes.get("objectid", ""), transform, self.reader.position()))

    def end_item(self) -> None:
        self.closing = "item"
        self.scan.items[-1].end = self.reader.end_of_element()


class _MeshHandler:
    """Collects the meshes of the wanted objects of one file."""

    def __init__(self, wanted: set[str]):
        self.meshes: dict[str, Mesh] = {}
        self._wanted = wanted
        self._id: str | None = None
        self._clear()

    def _clear(self) -> None:
        self._points, self._corners, self._extra = array("f"), array("i"), array("i")
        self._extras: dict[tuple[tuple[str, str], ...], int] = {}

    def start_object(self, attributes: dict[str, str]) -> None:
        object_id = attributes.get("id", "")
        self._id = object_id if object_id in self._wanted and object_id not in self.meshes else None

    def start_vertex(self, attributes: dict[str, str]) -> None:
        if self._id is not None:
            get = attributes.get
            self._points.extend((float(get("x", 0)), float(get("y", 0)), float(get("z", 0))))

    def start_triangle(self, attributes: dict[str, str]) -> None:
        if self._id is None:
            return
        self._corners.extend((int(attributes.pop("v1")), int(attributes.pop("v2")), int(attributes.pop("v3"))))
        if attributes:
            extra = tuple((k, v) for k, v in attributes.items() if "}" not in k)
            self._extra.append(self._extras.setdefault(extra, len(self._extras) + 1) if extra else 0)
        else:
            self._extra.append(0)

    def end_object(self) -> None:
        if self._id is None:
            return
        vertices = np.frombuffer(self._points, np.float32).reshape(-1, 3) if self._points else np.empty((0, 3), "f4")
        triangles = np.frombuffer(self._corners, np.int32).reshape(-1, 3) if self._corners else np.empty((0, 3), "i4")
        if len(triangles) and (triangles.min() < 0 or triangles.max() >= len(vertices)):
            raise ValueError("A triangle of this 3MF has a corner that is not in the file")
        extra = np.frombuffer(self._extra, np.int32) if self._extra else np.empty(0, "i4")
        self.meshes[self._id] = Mesh(vertices, triangles, extra, list(self._extras))
        self._id = None
        self._clear()


class ModelFiles:
    """The .model files of an open 3MF. Each is scanned once and the result is kept; meshes are read anew each time."""

    def __init__(self, zf: zipfile.ZipFile):
        self._zf = zf
        self._scans: dict[str, ModelScan] = {}

    def names(self) -> list[str]:
        return [name for name in self._zf.namelist() if name.lower().endswith(".model")]

    def scan(self, path: str) -> ModelScan:
        """Raises KeyError when there is no such file, ElementTree.ParseError or ValueError when it cannot be read."""
        path = path.lstrip("/")
        if path not in self._scans:
            handler = _ScanHandler(path)
            with self._zf.open(path) as stream:
                handler.reader.read(stream)
            self._scans[path] = handler.scan
        return self._scans[path]

    def readable(self) -> list[ModelScan]:
        """Every .model file that can be read, in the order of the archive."""
        out = []
        for name in self.names():
            try:
                out.append(self.scan(name))
            except (ET.ParseError, KeyError, ValueError):
                continue
        return out

    def meshes(self, path: str, object_ids: set[str]) -> dict[str, Mesh]:
        handler = _MeshHandler(object_ids)
        with self._zf.open(path.lstrip("/")) as stream:
            try:
                _Reader(handler).read(stream)
            except KeyError as exc:
                raise ValueError("A triangle of this 3MF lacks a corner") from exc
        return handler.meshes


def copy_edited(source: IO[bytes], out: IO[bytes], edits: list[Edit]) -> None:
    """Copy a file with some stretches of it replaced, a piece at a time."""
    at = 0
    for edit in sorted(edits, key=lambda e: (e.start, e.end)):
        at += _copy(source, out, edit.start - at)
        for text in edit.text:
            out.write(text)
        at += _copy(source, None, edit.end - at)
    _copy(source, out, None)


def _copy(source: IO[bytes], out: IO[bytes] | None, length: int | None) -> int:
    """Copy (or skip) `length` bytes, or all that is left."""
    done = 0
    while length is None or done < length:
        chunk = source.read(_CHUNK if length is None else min(_CHUNK, length - done))
        if not chunk:
            break
        if out is not None:
            out.write(chunk)
        done += len(chunk)
    return done
