// Browser check of "Cut", against a *running* container (or an API with the built web app). It uploads a model made here, cuts it and
// looks at what the app then offers. Like smoke-test.mjs it needs Playwright's browsers:
//
//   docker run --rm --network host -v "$(pwd):/work" -w /work mcr.microsoft.com/playwright:v1.64.0-noble npm run smoke:cut
//
// SMOKE_BASE_URL (default http://localhost:8000) says where Trident is. It never slices, so nothing is sent to a printer. The container may
// be on its first-run screen. CUT_SHOT, CUT_DONE_SHOT and CUT_PHONE_SHOT name files for screenshots.

import { chromium } from 'playwright';

const BASE_URL = process.env.SMOKE_BASE_URL ?? 'http://localhost:8000';
const check = (condition, message) => {
	if (!condition) throw new Error(message);
	console.log(`   ok: ${message}`);
};

// ---- models ----
const FACES = ['1 2 4 3', '5 7 8 6', '1 5 6 2', '3 4 8 7', '1 3 7 5', '2 6 8 4'].map((f) => f.split(' ').map((n) => Number(n) - 1));
// The triangles of a box from a corner, with its size.
function box([x, y, z], [w, d, h]) {
	const corners = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => [x + (i & 4 ? w : 0), y + (i & 2 ? d : 0), z + (i & 1 ? h : 0)]);
	return FACES.flatMap(([a, b, c, e]) => [
		[corners[a], corners[b], corners[c]],
		[corners[a], corners[c], corners[e]],
	]);
}
function stl(triangles) {
	const lines = triangles.map(
		(t) => `facet normal 0 0 0\nouter loop\n${t.map((p) => `vertex ${p.join(' ')}`).join('\n')}\nendloop\nendfacet`,
	);
	return Buffer.from(`solid t\n${lines.join('\n')}\nendsolid t\n`);
}
// Longer than the plate, with a taller block at the right end.
const BAR = [...box([0, 0, 0], [300, 50, 20]), ...box([240, 10, 20.5], [40, 30, 40])];

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
page.setDefaultTimeout(15000);
const pageErrors = [];
page.on('pageerror', (err) => pageErrors.push(String(err)));
page.on('dialog', (d) => {
	pageErrors.push(`alert: ${d.message()}`);
	d.dismiss();
});

const cutButton = page.getByRole('button', { name: 'Cut…' });
const dialog = page.getByRole('dialog', { name: /^Cut/ });
const objectsButton = page.getByRole('button', { name: /^Objects \(/ });
async function upload(name, buffer) {
	await page.locator('input[data-model-input]').setInputFiles({ name, mimeType: 'model/stl', buffer });
	await page.getByText(name).first().waitFor();
	await page.getByText(/Ready to slice/).waitFor();
	await cutButton.waitFor();
}
const halves = () => dialog.getByRole('listitem').allInnerTexts();
const place = dialog.getByRole('textbox', { name: 'Place', exact: true });
const tilt = dialog.getByRole('textbox', { name: 'Tilt', exact: true });
const cut = dialog.getByRole('button', { name: 'Cut', exact: true });
const press = (name) => dialog.getByRole('button', { name, exact: true }).click();

console.log('[1/5] Opening the app ...');
await page.goto(BASE_URL, { waitUntil: 'networkidle' });
const justMe = page.getByRole('button', { name: 'Just me (no login)' });
if (await justMe.isVisible().catch(() => false)) await justMe.click();
await page.waitForSelector('text=Trident Studio');
check((await cutButton.count()) === 0, 'there is nothing to cut without a model');
await page.getByLabel('Printer vendor').selectOption({ label: 'Elegoo' });
await page.getByLabel(/^Printer \(nozzle/).selectOption({ label: 'Elegoo Centauri Carbon 0.4 nozzle' });

console.log('[2/5] A model with a hole ...');
await upload('open.stl', stl(BAR.slice(1)));
await cutButton.click();
await dialog.getByText('This model cannot be cut').waitFor();
check(/3 open edges/.test(await dialog.innerText()), 'it says why it cannot be cut');
check((await cut.count()) === 0, 'and offers no Cut button');
await page.keyboard.press('Escape');
await dialog.waitFor({ state: 'detached' });

console.log('[3/5] Placing the plane ...');
await upload('sign.stl', stl(BAR));
await cutButton.click();
await dialog.getByText('First half').waitFor();
check(
	(await dialog.getByRole('button', { name: 'Left to right' }).getAttribute('aria-pressed')) === 'true',
	'the cut starts across the longest side',
);
check((await place.inputValue()) === '150', 'in the middle');
let shown = await halves();
check(/First half\s+150 × 50 × 20 mm\s+Fits the plate/.test(shown[0]), 'the size of the first half is shown');
check(/Second half\s+150 × 50 × 60\.5 mm\s+Fits the plate/.test(shown[1]), 'and of the second');
await place.fill('30');
check(/270 × 50 × 60\.5 mm\s+Larger than the plate/.test((await halves())[1]), 'a half that does not fit is pointed out');
await dialog.getByRole('slider', { name: 'Place' }).press('ArrowRight');
check((await place.inputValue()) === '30.5', 'the slider moves it too');
const scene = await dialog.locator('.rm-canvas').boundingBox();
await press('Straight through the middle');
const middle = { x: scene.x + scene.width / 2, y: scene.y + scene.height / 2 };
await page.mouse.move(middle.x, middle.y);
await page.mouse.down();
await page.mouse.move(middle.x + 60, middle.y, { steps: 6 });
await page.mouse.up();
const dragged = Number(await place.inputValue());
check(dragged > 155 && dragged < 290, `the plane can be dragged (to ${dragged} mm)`);
await press('Height');
check((await place.inputValue()) === '30.25', 'another direction starts in its own middle');
await place.fill('20.2');
check(
	/300 × 50 × 20 mm/.test((await halves())[0]) && /40 × 30 × 40 mm/.test((await halves())[1]),
	'a level cut divides it into bottom and top',
);
await press('Left to right');
check(Number(await place.inputValue()) === dragged, 'and each keeps its place');
await place.fill('120');
await tilt.fill('45');
check(/130 × 50 × 20 mm/.test((await halves())[0]) === false, 'tilting changes the halves');
if (process.env.CUT_SHOT) await page.screenshot({ path: process.env.CUT_SHOT });
shown = await halves();
await press('First only');
check((await halves()).length === 1, 'keeping one half shows only that one');
await press('Both halves');

console.log('[4/5] Cutting ...');
const objectsOf = async (id) => (await (await page.request.get(`${BASE_URL}/models/${id}/plates`)).json()).objects;
const round1 = (v) => Math.round(v * 10) / 10;
const sizes = (objects) => objects.map((o) => `${round1(o.width_mm)} × ${round1(o.depth_mm)} × ${round1(o.height_mm)} mm`);
async function doCut() {
	const answer = page.waitForResponse((r) => r.url().endsWith('/cut'));
	await cut.click();
	const made = await (await answer).json();
	await dialog.waitFor({ state: 'detached' });
	return objectsOf(made.model_id);
}
let objects = await doCut();
check(
	objects.map((o) => o.name).join() === 'sign_1,sign_2' && sizes(objects).every((s, i) => shown[i].includes(s)),
	`the halves have the sizes that were shown (${sizes(objects).join(', ')})`,
);
check((await objectsButton.innerText()) === 'Objects (2 of 2 selected)', 'the app now has two objects');
if (process.env.CUT_DONE_SHOT) await page.screenshot({ path: process.env.CUT_DONE_SHOT });
await page.getByRole('button', { name: 'Back to the cut' }).click();
await dialog.getByText('First half').waitFor();
check((await place.inputValue()) === '120' && (await tilt.inputValue()) === '45', 'Back to the cut brings the model and the plane back');
await dialog.getByLabel('Lay each half on its cut face').check();
shown = await halves();
objects = await doCut();
check(
	sizes(objects).every((s, i) => shown[i].includes(s)),
	`laid on the cut faces they also have the sizes shown (${sizes(objects).join(', ')})`,
);

console.log('[5/5] Cutting one object of several, on a phone ...');
await page.setViewportSize({ width: 390, height: 844 });
await cutButton.click();
await dialog.getByRole('button', { name: 'sign_2' }).click();
if (process.env.CUT_PHONE_SHOT) await page.screenshot({ path: process.env.CUT_PHONE_SHOT });
await press('Second only');
objects = await doCut();
check(objects.map((o) => o.name).join() === 'sign_1,sign_2_2', 'the chosen object is cut and the other stays');
await upload('other.stl', stl(BAR));
check((await page.getByRole('button', { name: 'Back to the cut' }).count()) === 0, 'a new model has no cut to go back to');

check(pageErrors.length === 0, `no page errors${pageErrors.length ? `: ${pageErrors.join('; ')}` : ''}`);
await browser.close();
console.log('Cutting works.');
