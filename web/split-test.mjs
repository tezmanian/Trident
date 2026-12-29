// Browser check of "Split into objects", against a *running* container (or an API with the built web app). It uploads models made here,
// splits them and looks at what the app then offers. Like smoke-test.mjs it needs Playwright's browsers:
//
//   docker run --rm --network host -v "$(pwd):/work" -w /work mcr.microsoft.com/playwright:v1.64.0-noble npm run smoke:split
//
// SMOKE_BASE_URL (default http://localhost:8000) says where Trident is. It never slices, so nothing is sent to a printer. The container may
// be on its first-run screen.

import { chromium } from 'playwright';
import { box, stl } from './stl-fixtures.mjs';
import { choosePrinter, openApp } from './test-app.mjs';

const BASE_URL = process.env.SMOKE_BASE_URL ?? 'http://localhost:8000';
const check = (condition, message) => {
	if (!condition) throw new Error(message);
	console.log(`   ok: ${message}`);
};

// ---- models ----
const BIG = box([0, 0, 0], [30, 20, 10]);
const SMALL = box([50, 0, 0], [10, 10, 5]);
const FLOATING = box([0, 40, 12], [8, 8, 4]);

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
page.setDefaultTimeout(15000);
const pageErrors = [];
page.on('pageerror', (err) => pageErrors.push(String(err)));
page.on('dialog', (d) => {
	pageErrors.push(`alert: ${d.message()}`);
	d.dismiss();
});

const splitButton = page.getByRole('button', { name: 'Split into objects' });
const dialog = page.getByRole('dialog', { name: /^(Split|Nothing to split)/ });
const objectsButton = page.getByRole('button', { name: /^\d+ of \d+ selected$/ });
async function upload(name, buffer) {
	await page.locator('input[data-model-input]').setInputFiles({ name, mimeType: 'model/stl', buffer });
	await page.getByText(name).first().waitFor();
	await page.getByText(/Ready to slice/).waitFor();
	await splitButton.waitFor();
}

console.log('[1/5] Opening the app ...');
await openApp(page, BASE_URL);
check((await splitButton.count()) === 0, 'there is nothing to split without a model');
await choosePrinter(page, 'Elegoo', 'Elegoo Centauri Carbon 0.4 nozzle');

console.log('[2/5] A model in one piece ...');
await upload('cube.stl', stl(BIG));
await splitButton.click();
await page.getByRole('dialog', { name: 'Nothing to split' }).waitFor();
check(await dialog.getByText(/no parts that are apart/).isVisible(), 'it says that there is nothing to split');
await dialog.getByRole('button', { name: 'Close' }).click();
check((await dialog.count()) === 0, 'and closes');

console.log('[3/5] Three parts, one of them floating ...');
await upload('bracket-set.stl', stl(BIG, SMALL, FLOATING));
await splitButton.click();
await page.getByRole('dialog', { name: 'Split into 3 objects' }).waitFor();
const listed = await dialog.getByRole('listitem').allInnerTexts();
check(listed.length === 3 && /bracket-set_1\s+30 × 20 × 10 mm/.test(listed[0]), 'the parts are listed with their sizes');
check(/12 mm above the plate/.test(listed[2]), 'and the floating one says how high it is');
check(await dialog.getByLabel('Set floating parts down on the plate').isChecked(), 'floating parts are set down unless told otherwise');
if (process.env.SPLIT_SHOT) await page.screenshot({ path: process.env.SPLIT_SHOT });
await page.keyboard.press('Escape');
await dialog.waitFor({ state: 'detached' });
check((await objectsButton.count()) === 0, 'Escape leaves the model as it is');
await splitButton.click();
await dialog.getByRole('button', { name: 'Keep as one' }).click();
check((await objectsButton.count()) === 0, 'so does Keep as one');
await splitButton.click();
const answer = page.waitForResponse((r) => r.url().endsWith('/split'));
await dialog.getByRole('button', { name: 'Split', exact: true }).click();
const split = await (await answer).json();
await dialog.waitFor({ state: 'detached' });
check(await objectsButton.innerText().then((t) => t === '3 of 3 selected'), 'the app now has three objects');

console.log('[4/5] Choosing and moving them one by one ...');
await objectsButton.click();
const picker = page.getByRole('dialog', { name: 'Objects to print' });
await picker.getByText('bracket-set_2').first().click();
await picker.getByRole('button', { name: /Close/ }).click();
check(await objectsButton.innerText().then((t) => t === '2 of 3 selected'), 'one can be left out');
const objectsOf = async (id) => (await (await page.request.get(`${BASE_URL}/models/${id}/plates`)).json()).objects;
const before = await objectsOf(split.model_id);
check(before.length === 3 && before.every((o) => o.name.startsWith('bracket-set_')), 'the server has them under their names');
await page.getByRole('button', { name: /^Rotate and move/ }).click();
const mover = page.getByRole('dialog', { name: 'Rotate and move' });
await mover.getByRole('button', { name: /^bracket-set_2/ }).click();
const slider = mover.getByRole('slider', { name: 'Left to right position' });
await slider.focus();
for (let i = 0; i < 10; i += 1) await slider.press('ArrowRight');
if (process.env.SPLIT_MOVE_SHOT) await page.screenshot({ path: process.env.SPLIT_MOVE_SHOT });
const written = page.waitForResponse((r) => r.url().endsWith('/transform-objects'));
await mover.getByRole('button', { name: 'Apply 1 change' }).click();
const after = await objectsOf((await (await written).json()).model_id);
const gap = (objects, i) => objects[i].center_x_mm - objects[0].center_x_mm;
check(
	Math.abs(gap(after, 1) - gap(before, 1) - 5) < 0.1 && Math.abs(gap(after, 2) - gap(before, 2)) < 0.1,
	'and one can be moved while the others stay',
);
await mover.waitFor({ state: 'detached' });

console.log('[5/5] Parts that may run into each other ...');
await upload('peg.stl', stl(BIG, box([10, 5, 5], [5, 5, 20])));
await splitButton.click();
await dialog.getByRole('button', { name: 'Split', exact: true }).click();
await dialog.getByText(/may overlap/).waitFor({ timeout: 15000 });
check(/peg_\d and peg_\d/.test(await dialog.innerText()), 'it names the objects that may overlap');
await dialog.getByRole('button', { name: 'Done' }).click();
check((await dialog.count()) === 0, 'and Done closes it');

check(pageErrors.length === 0, `no page errors${pageErrors.length ? `: ${pageErrors.join('; ')}` : ''}`);
await browser.close();
console.log('Split into objects works.');
