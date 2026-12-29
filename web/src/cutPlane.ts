import * as THREE from 'three';
import type { CutRequest } from './types';

// Where a cut goes through an object and what it leaves, worked out for the preview the way the server does it (api/app/cut_object.py).

export type Axis = CutRequest['axis'];
export type Size = [number, number, number];

const INDEX = { x: 0, y: 1, z: 2 } as const;
// What the plane leans towards: a cut across the plate leans up, a level one to the side.
const LEANS = { x: 2, y: 2, z: 0 } as const;

export const lengthAlong = (box: THREE.Box3, axis: Axis) => box.max.getComponent(INDEX[axis]) - box.min.getComponent(INDEX[axis]);

/** The direction a cut is most likely wanted in: across the longest side. */
export function longestAxis(box: THREE.Box3): Axis {
	const along = (axis: Axis) => lengthAlong(box, axis);
	return (['x', 'y', 'z'] as Axis[]).reduce((best, axis) => (along(axis) > along(best) ? axis : best));
}

/** The middle of the cut in the object. */
export function cutCentre(box: THREE.Box3, axis: Axis, at: number): THREE.Vector3 {
	const centre = box.getCenter(new THREE.Vector3());
	return centre.setComponent(INDEX[axis], box.min.getComponent(INDEX[axis]) + at);
}

/** The plane of a cut; its normal points to the second half. */
export function cutPlane(box: THREE.Box3, axis: Axis, at: number, tilt: number): THREE.Plane {
	const angle = THREE.MathUtils.degToRad(tilt);
	const normal = new THREE.Vector3().setComponent(INDEX[axis], Math.cos(angle));
	normal.setComponent(LEANS[axis], normal.getComponent(LEANS[axis]) + Math.sin(angle));
	return new THREE.Plane().setFromNormalAndCoplanarPoint(normal, cutCentre(box, axis, at));
}

/** The corners of an object's triangles as it stands, nine numbers for each. */
export function cornersOf(object: THREE.Object3D): Float32Array {
	object.updateMatrixWorld(true);
	const meshes: THREE.Mesh[] = [];
	object.traverse((child) => {
		if (child instanceof THREE.Mesh) meshes.push(child);
	});
	const countOf = (g: THREE.BufferGeometry) => g.index?.count ?? g.getAttribute('position').count;
	const out = new Float32Array(3 * meshes.reduce((n, m) => n + countOf(m.geometry), 0));
	const point = new THREE.Vector3();
	let at = 0;
	for (const { geometry, matrixWorld } of meshes) {
		const positions = geometry.getAttribute('position');
		for (let i = 0; i < countOf(geometry); i++, at += 3) {
			point.fromBufferAttribute(positions, geometry.index ? geometry.index.getX(i) : i).applyMatrix4(matrixWorld);
			point.toArray(out, at);
		}
	}
	return out;
}

// The rows of a turn, which make a point's place along each direction of the plate.
type Rows = [Size, Size, Size];
function turnedDown(outward: THREE.Vector3): Rows {
	const turn = new THREE.Quaternion().setFromUnitVectors(outward, new THREE.Vector3(0, 0, -1));
	const e = new THREE.Matrix4().makeRotationFromQuaternion(turn).elements;
	return [
		[e[0], e[4], e[8]],
		[e[1], e[5], e[9]],
		[e[2], e[6], e[10]],
	];
}
const AS_IT_IS: Rows = [
	[1, 0, 0],
	[0, 1, 0],
	[0, 0, 1],
];

class Extent {
	private low = [Infinity, Infinity, Infinity];
	private high = [-Infinity, -Infinity, -Infinity];
	private rows: Rows;
	constructor(rows: Rows) {
		this.rows = rows;
	}

	add(x: number, y: number, z: number): void {
		for (let k = 0; k < 3; k++) {
			const [a, b, c] = this.rows[k];
			const v = a * x + b * y + c * z;
			if (v < this.low[k]) this.low[k] = v;
			if (v > this.high[k]) this.high[k] = v;
		}
	}

	size(): Size | null {
		return this.high[0] < this.low[0] ? null : ([0, 1, 2].map((k) => this.high[k] - this.low[k]) as Size);
	}
}

// As on the server: closer to the plane than this is in it.
const IN_PLANE_MM = 1e-4;

/** The size of the first and the second half, or null for one that has nothing in it. */
export function halfSizes(corners: Float32Array, plane: THREE.Plane, layFlat: boolean): [Size | null, Size | null] {
	const { x: nx, y: ny, z: nz } = plane.normal;
	const first = new Extent(layFlat ? turnedDown(plane.normal) : AS_IT_IS);
	const second = new Extent(layFlat ? turnedDown(plane.normal.clone().negate()) : AS_IT_IS);
	const distance = (i: number) => nx * corners[i] + ny * corners[i + 1] + nz * corners[i + 2] + plane.constant;
	// A half has the corners on its side, and the points where edges go through the plane.
	const edge = (a: number, b: number) => {
		const da = distance(a);
		const db = distance(b);
		if (da < -IN_PLANE_MM) first.add(corners[a], corners[a + 1], corners[a + 2]);
		if (da > IN_PLANE_MM) second.add(corners[a], corners[a + 1], corners[a + 2]);
		if (Math.min(da, db) > IN_PLANE_MM || Math.max(da, db) < -IN_PLANE_MM || Math.abs(da - db) <= IN_PLANE_MM) return;
		const t = Math.min(Math.max(da / (da - db), 0), 1);
		const at = (k: number) => corners[a + k] + (corners[b + k] - corners[a + k]) * t;
		if (Math.min(da, db) < -IN_PLANE_MM) first.add(at(0), at(1), at(2));
		if (Math.max(da, db) > IN_PLANE_MM) second.add(at(0), at(1), at(2));
	};
	for (let i = 0; i < corners.length; i += 9) {
		edge(i, i + 3);
		edge(i + 3, i + 6);
		edge(i + 6, i);
	}
	return [first.size(), second.size()];
}
