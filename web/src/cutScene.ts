import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { type Axis, cornersOf, cutCentre } from './cutPlane';
import type { BedSize } from './dimensions';
import { loadObject, splitObjects } from './modelLoading';

// The preview of the Cut window: one object of the file on the plate, in two colours, and the plane between them, which can be dragged.

export const HALF_COLOURS = ['#ff6f2c', '#7fa3c7'];
const PLANE_COLOUR = 0xf0b429;
// How much the plane is larger than the object.
const MARGIN_MM = 8;

export interface CutObject {
	// Of the object as it stands in the file.
	box: THREE.Box3;
	corners: Float32Array;
}

export interface CutView {
	plane: THREE.Plane;
	axis: Axis;
	at: number;
	keepFirst: boolean;
	keepSecond: boolean;
}

export interface CutSceneApi {
	// Show object i of the file; null when there is none.
	showObject: (index: number) => CutObject | null;
	// null shows the object whole.
	setCut: (view: CutView | null) => void;
	dispose: () => void;
}

interface Options {
	container: HTMLDivElement;
	file: File;
	bed: BedSize;
	onLoaded: () => void;
	onError: (message: string) => void;
	// The plane was dragged to this many mm from the object's low side.
	onDrag: (axis: Axis, at: number) => void;
}

const UNIT = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1) };

function addLights(scene: THREE.Scene): void {
	scene.add(new THREE.AmbientLight(0xffffff, 0.65));
	for (const [strength, x, y, z] of [
		[0.8, 1, -1, 2],
		[0.35, -1, 1, -0.5],
	]) {
		const light = new THREE.DirectionalLight(0xffffff, strength);
		light.position.set(x, y, z);
		scene.add(light);
	}
}

// The plate around the origin of the scene.
function addPlate(scene: THREE.Scene, bed: BedSize): void {
	const depth = bed.beltPrinterInfiniteY ? bed.width : bed.depth;
	const plate = new THREE.Mesh(
		new THREE.PlaneGeometry(bed.width, depth),
		new THREE.MeshBasicMaterial({ color: 0x1d2228, side: THREE.DoubleSide }),
	);
	plate.position.z = -0.3;
	const points: number[] = [];
	for (let x = -bed.width / 2; x <= bed.width / 2; x += 10) points.push(x, -depth / 2, -0.2, x, depth / 2, -0.2);
	for (let y = -depth / 2; y <= depth / 2; y += 10) points.push(-bed.width / 2, y, -0.2, bed.width / 2, y, -0.2);
	const grid = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
	scene.add(plate, new THREE.LineSegments(grid, new THREE.LineBasicMaterial({ color: 0x2a3038 })));
}

function disposeTree(root: THREE.Object3D): void {
	root.traverse((child) => {
		if (!(child instanceof THREE.Mesh || child instanceof THREE.LineSegments || child instanceof THREE.LineLoop)) return;
		child.geometry.dispose();
		for (const material of [child.material].flat()) material.dispose();
	});
}

// How far along a line (from `origin`, in direction `along`) the point is that a ray passes closest to; null when they are nearly parallel.
function closestAlong(ray: THREE.Ray, origin: THREE.Vector3, along: THREE.Vector3): number | null {
	const between = origin.clone().sub(ray.origin);
	const slant = along.dot(ray.direction);
	const apart = 1 - slant * slant;
	return apart < 0.01 ? null : (slant * between.dot(ray.direction) - between.dot(along)) / apart;
}

// The plane as it is drawn: see-through, with an outline.
function makeSheet(): THREE.Group {
	const sheet = new THREE.Group();
	const corners = [-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0];
	const outline = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(corners, 3));
	const material = new THREE.MeshBasicMaterial({
		color: PLANE_COLOUR,
		transparent: true,
		opacity: 0.3,
		side: THREE.DoubleSide,
		depthWrite: false,
	});
	sheet.add(
		new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material),
		new THREE.LineLoop(outline, new THREE.LineBasicMaterial({ color: PLANE_COLOUR })),
	);
	sheet.visible = false;
	return sheet;
}

export function buildCutScene({ container, file, bed, onLoaded, onError, onDrag }: Options): CutSceneApi {
	const scene = new THREE.Scene();
	scene.background = new THREE.Color(0x14171b);
	const camera = new THREE.PerspectiveCamera(40, container.clientWidth / Math.max(container.clientHeight, 1), 0.5, 20000);
	camera.up.set(0, 0, 1);
	const renderer = new THREE.WebGLRenderer({ antialias: true });
	renderer.localClippingEnabled = true;
	renderer.setPixelRatio(window.devicePixelRatio);
	container.appendChild(renderer.domElement);
	const canvas = renderer.domElement;
	addLights(scene);
	addPlate(scene, bed);

	// Clipping takes away what is behind a plane: the first half is behind the cut, the second in front of it.
	const clips = [new THREE.Plane(), new THREE.Plane()];
	const materials = HALF_COLOURS.map(
		(color, i) =>
			new THREE.MeshStandardMaterial({ color, metalness: 0.05, roughness: 0.6, side: THREE.DoubleSide, clippingPlanes: [clips[i]] }),
	);
	const sheet = makeSheet();
	scene.add(sheet);
	const controls = new OrbitControls(camera, canvas);
	controls.enableDamping = false;

	let parts: THREE.Object3D[] = [];
	let shown: { group: THREE.Group; object: CutObject; shift: THREE.Vector3 } | null = null;
	let view: CutView | null = null;
	let disposed = false;
	let queued = 0;
	const render = () => {
		if (queued || disposed) return;
		queued = requestAnimationFrame(() => {
			queued = 0;
			renderer.render(scene, camera);
		});
	};
	controls.addEventListener('change', render);

	const lookAt = (size: THREE.Vector3) => {
		const span = Math.max(size.length(), Math.min(bed.width, 120));
		controls.target.set(0, 0, size.z / 2);
		camera.position.set(span * 0.75, -span * 1.25, size.z / 2 + span * 0.8);
		controls.update();
		render();
	};
	const resize = () => {
		if (!container.clientWidth || !container.clientHeight) return;
		camera.aspect = container.clientWidth / container.clientHeight;
		camera.updateProjectionMatrix();
		renderer.setSize(container.clientWidth, container.clientHeight);
		render();
	};
	const observer = new ResizeObserver(resize);
	observer.observe(container);
	resize();

	// ---- dragging the plane ----
	const raycaster = new THREE.Raycaster();
	let drag: { origin: THREE.Vector3; from: number; at: number } | null = null;
	const aim = (event: PointerEvent) => {
		const rect = canvas.getBoundingClientRect();
		const x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
		raycaster.setFromCamera(new THREE.Vector2(x, 1 - ((event.clientY - rect.top) / rect.height) * 2), camera);
	};
	const overSheet = () => sheet.visible && raycaster.intersectObject(sheet.children[0], false).length > 0;
	const down = (event: PointerEvent) => {
		aim(event);
		if (!view || event.button !== 0 || !overSheet()) return;
		const origin = sheet.position.clone();
		const from = closestAlong(raycaster.ray, origin, UNIT[view.axis]);
		if (from === null) return;
		drag = { origin, from, at: view.at };
		controls.enabled = false;
		canvas.setPointerCapture(event.pointerId);
	};
	const move = (event: PointerEvent) => {
		aim(event);
		if (!drag || !view) {
			canvas.style.cursor = overSheet() ? 'grab' : '';
			return;
		}
		const now = closestAlong(raycaster.ray, drag.origin, UNIT[view.axis]);
		if (now !== null) onDrag(view.axis, drag.at + now - drag.from);
	};
	const up = () => {
		drag = null;
		controls.enabled = true;
	};
	// Before OrbitControls, which would otherwise start turning the view with the same press.
	canvas.addEventListener('pointerdown', down, { capture: true });
	canvas.addEventListener('pointermove', move);
	canvas.addEventListener('pointerup', up);
	canvas.addEventListener('pointercancel', up);

	const hide = () => {
		if (shown) scene.remove(shown.group);
		shown = null;
		sheet.visible = false;
	};

	loadObject(file)
		.then((loaded) => {
			if (disposed) return disposeTree(loaded);
			parts = splitObjects(loaded);
			onLoaded();
		})
		.catch((err: unknown) => {
			if (!disposed) onError(err instanceof Error ? err.message : 'The model could not be shown');
		});

	return {
		showObject(index) {
			hide();
			const part = parts[index];
			if (!part) return null;
			const box = new THREE.Box3().setFromObject(part, true);
			const centre = box.getCenter(new THREE.Vector3());
			const shift = new THREE.Vector3(-centre.x, -centre.y, -box.min.z);
			const group = new THREE.Group();
			group.position.copy(shift);
			for (const material of materials) {
				const half = part.clone();
				half.traverse((child) => {
					if (child instanceof THREE.Mesh) child.material = material;
				});
				group.add(half);
			}
			scene.add(group);
			shown = { group, object: { box, corners: cornersOf(part) }, shift };
			lookAt(box.getSize(new THREE.Vector3()));
			return shown.object;
		},
		setCut(next) {
			view = next;
			sheet.visible = next !== null && shown !== null;
			materials[1].visible = next !== null;
			if (next && shown) {
				const plane = next.plane.clone().translate(shown.shift);
				clips[0].copy(plane).negate();
				clips[1].copy(plane);
				fade(materials[0], next.keepFirst);
				fade(materials[1], next.keepSecond);
				placeSheet(sheet, shown.object.box, next, shown.shift);
			} else {
				clips[0].set(UNIT.z, Number.MAX_SAFE_INTEGER);
				fade(materials[0], true);
			}
			render();
		},
		dispose() {
			disposed = true;
			cancelAnimationFrame(queued);
			observer.disconnect();
			canvas.removeEventListener('pointerdown', down, { capture: true });
			canvas.removeEventListener('pointermove', move);
			canvas.removeEventListener('pointerup', up);
			canvas.removeEventListener('pointercancel', up);
			controls.dispose();
			hide();
			for (const part of parts) disposeTree(part);
			disposeTree(scene);
			for (const material of materials) material.dispose();
			renderer.dispose();
			container.removeChild(canvas);
		},
	};
}

// A half that is not kept is only hinted at.
function fade(material: THREE.Material, kept: boolean): void {
	material.transparent = !kept;
	material.opacity = kept ? 1 : 0.18;
	material.needsUpdate = true;
}

// Which sides of the object the sheet's own x and y lie along.
const SHEET_SIDES = { x: ['y', 'z'], y: ['x', 'z'], z: ['y', 'x'] } as const;

function placeSheet(sheet: THREE.Object3D, box: THREE.Box3, { axis, at, plane }: CutView, shift: THREE.Vector3): void {
	const size = box.getSize(new THREE.Vector3());
	const [across, along] = SHEET_SIDES[axis];
	// Leaning it takes a longer sheet to reach through the object.
	const upright = Math.max(Math.abs(plane.normal[axis]), 0.5);
	sheet.position.copy(cutCentre(box, axis, at)).add(shift);
	sheet.quaternion.copy(sheetTurn(axis, plane.normal));
	sheet.scale.set(size[across] + 2 * MARGIN_MM, size[along] / upright + 2 * MARGIN_MM, 1);
}

// The turn that puts the sheet in the plane: its x along the side the plane does not lean in.
function sheetTurn(axis: Axis, normal: THREE.Vector3): THREE.Quaternion {
	const x = axis === 'y' ? UNIT.x : UNIT.y;
	return new THREE.Quaternion().setFromRotationMatrix(
		new THREE.Matrix4().makeBasis(x, new THREE.Vector3().crossVectors(normal, x), normal),
	);
}
