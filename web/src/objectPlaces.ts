import type { ObjectEdit, ObjectInfo, Placement } from './types';

/** Where each object of a file is on the bed when the middle of them all is at `target`, in plate coordinates (mm). */
export function placesOf(objects: ObjectInfo[], target: Placement): Placement[] {
	const minX = Math.min(...objects.map((o) => o.center_x_mm - o.width_mm / 2));
	const maxX = Math.max(...objects.map((o) => o.center_x_mm + o.width_mm / 2));
	const minY = Math.min(...objects.map((o) => o.center_y_mm - o.depth_mm / 2));
	const maxY = Math.max(...objects.map((o) => o.center_y_mm + o.depth_mm / 2));
	const shift = { x: target.x - (minX + maxX) / 2, y: target.y - (minY + maxY) / 2 };
	return objects.map((o) => ({ x: o.center_x_mm + shift.x, y: o.center_y_mm + shift.y }));
}

/** What moving (or turning, in degrees) one object sends to the server: every object at its place, the chosen one (its place in the list) at the new one. */
export function editsFor(
	objects: ObjectInfo[],
	places: Placement[],
	chosen: number,
	change: Partial<Placement> & { turn?: number },
): ObjectEdit[] {
	return objects.map((o, i) => {
		const mine = i === chosen ? change : {};
		return { index: o.index, x_deg: 0, y_deg: 0, z_deg: mine.turn ?? 0, x: mine.x ?? places[i].x, y: mine.y ?? places[i].y };
	});
}
