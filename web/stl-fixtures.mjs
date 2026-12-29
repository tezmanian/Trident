// STL files the browser checks build themselves, so they need no fixture file.

// An ASCII STL box, every triangle wound outward.
export function goodCube(size) {
	const v = [];
	for (const z of [0, size]) for (const y of [0, size]) for (const x of [0, size]) v.push([x, y, z]);
	const quads = [
		[0, 2, 3, 1],
		[4, 5, 7, 6],
		[0, 1, 5, 4],
		[2, 6, 7, 3],
		[0, 4, 6, 2],
		[1, 3, 7, 5],
	];
	const lines = ['solid box'];
	for (const [a, b, c, d] of quads) {
		for (const tri of [
			[v[a], v[b], v[c]],
			[v[a], v[c], v[d]],
		]) {
			lines.push('facet normal 0 0 0', 'outer loop', ...tri.map((p) => `vertex ${p[0]} ${p[1]} ${p[2]}`), 'endloop', 'endfacet');
		}
	}
	lines.push('endsolid box');
	return Buffer.from(lines.join('\n'));
}

const FACES = ['1 2 4 3', '5 7 8 6', '1 5 6 2', '3 4 8 7', '1 3 7 5', '2 6 8 4'].map((f) => f.split(' ').map((n) => Number(n) - 1));
// The triangles of a box from a corner, with its size.
export function box([x, y, z], [w, d, h]) {
	const corners = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => [x + (i & 4 ? w : 0), y + (i & 2 ? d : 0), z + (i & 1 ? h : 0)]);
	return FACES.flatMap(([a, b, c, e]) => [
		[corners[a], corners[b], corners[c]],
		[corners[a], corners[c], corners[e]],
	]);
}
// An STL file of some boxes.
export function stl(...boxes) {
	const lines = boxes
		.flat()
		.map((t) => `facet normal 0 0 0\nouter loop\n${t.map((p) => `vertex ${p.join(' ')}`).join('\n')}\nendloop\nendfacet`);
	return Buffer.from(`solid t\n${lines.join('\n')}\nendsolid t\n`);
}
