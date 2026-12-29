// Browser check of how the app is laid out: the three areas, the tools, the setup lines and their windows, the setting tabs, the pages for all
// settings and for the app's own, both themes (with readable contrast) and a phone. Against a *running* container that has just been started
// (it answers the first-start question). Like smoke-test.mjs it needs Playwright's browsers; run it in a container that has them:
//
//   docker run --rm --network host -v "$(pwd):/work" -w /work \
//     mcr.microsoft.com/playwright:v1.63.0-noble npm run smoke:look
//
// SMOKE_BASE_URL (default http://localhost:8000) says where it is. LOOK_SHOTS=<folder> also keeps a picture of every screen.

import { chromium } from 'playwright';
import { box, stl } from './stl-fixtures.mjs';
import { choosePrinter, closeWindow, goTo, openWindow } from './test-app.mjs';

const BASE_URL = process.env.SMOKE_BASE_URL ?? 'http://localhost:8000';
const SHOTS = process.env.LOOK_SHOTS;
const fail = (message) => {
	throw new Error(message);
};
const check = (condition, message) => {
	if (!condition) fail(message);
	console.log(`   ok: ${message}`);
};

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: SHOTS ? 2 : 1, colorScheme: 'light' });
page.setDefaultTimeout(15000);
const pageErrors = [];
page.on('pageerror', (err) => pageErrors.push(String(err)));
const shot = async (name) => {
	if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
};
const nav = page.getByRole('navigation', { name: 'Main' });
const area = (name) => nav.getByRole('button', { name, exact: true });
const tool = (name) => page.getByRole('toolbar', { name: 'Tools' }).getByRole('button', { name, exact: true });
const slice = page.locator('button.slice-button');
const inView = async (locator) => {
	const b = await locator.boundingBox();
	const view = page.viewportSize();
	return b !== null && b.x >= 0 && b.y >= 0 && b.x + b.width <= view.width + 1 && b.y + b.height <= view.height + 1;
};

// The visible texts that are too faint on what is behind them (WCAG AA: 4.5, or 3 for large text). Switched-off controls are left out.
const faintTexts = () =>
	page.evaluate(() => {
		const parse = (c) => {
			const n = c.match(/[\d.]+/g)?.map(Number) ?? [0, 0, 0, 0];
			return { r: n[0], g: n[1], b: n[2], a: n[3] ?? 1 };
		};
		const over = (top, under) => {
			const mix = (k) => top[k] * top.a + under[k] * (1 - top.a);
			return { r: mix('r'), g: mix('g'), b: mix('b'), a: 1 };
		};
		const behind = (el) => {
			const layers = [];
			for (let e = el; e; e = e.parentElement) {
				layers.push(parse(getComputedStyle(e).backgroundColor));
				if (layers.at(-1).a === 1) break;
			}
			return layers.reverse().reduce((under, top) => over(top, under), { r: 255, g: 255, b: 255, a: 1 });
		};
		const light = (c) => {
			const f = (v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
			return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
		};
		const found = [];
		for (const el of document.querySelectorAll('body *')) {
			const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
			if (!own || el.closest(':disabled, [inert], option, svg, .mix-pick') || !el.checkVisibility({ opacityProperty: true })) continue;
			const style = getComputedStyle(el);
			const back = behind(el);
			const [a, b] = [light(over(parse(style.color), back)), light(back)].sort((x, y) => y - x);
			const ratio = (a + 0.05) / (b + 0.05);
			const size = Number.parseFloat(style.fontSize);
			const large = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700);
			if (ratio < (large ? 3 : 4.5)) found.push(`${el.textContent.trim().slice(0, 40)} (${ratio.toFixed(2)})`);
		}
		return found;
	});

// One look at the screen in each theme.
async function bothThemes(name) {
	for (const theme of ['dark', 'light']) {
		await page.emulateMedia({ colorScheme: theme });
		await page.waitForTimeout(500);
		await shot(`${name}-${theme}`);
		const faint = await faintTexts();
		check(
			faint.length === 0,
			`${name}: every text is readable in the ${theme} theme${faint.length ? `, but not ${faint.join('; ')}` : ''}`,
		);
	}
}

// What reaches past the sides of the screen, apart from what is in a row made to be scrolled sideways (the tools).
const cutOff = () =>
	page.evaluate(() =>
		[...document.querySelectorAll('.app *')]
			.filter((e) => !e.closest('.tool-rail > *') && !e.closest('svg') && e.checkVisibility())
			.filter((e) => {
				const { left, right, width } = e.getBoundingClientRect();
				return width > 0 && (left < -1 || right > window.innerWidth + 1);
			})
			.map((e) => `${e.tagName.toLowerCase()}.${e.className}`)
			.slice(0, 5),
	);
const noSideways = async (what) => {
	const cut = await cutOff();
	check(cut.length === 0, `${what} fits the width of the screen${cut.length ? `, but not ${cut.join('; ')}` : ''}`);
};

console.log(`[1/11] The first start at ${BASE_URL} ...`);
await page.goto(BASE_URL, { waitUntil: 'networkidle' });
await page.getByRole('heading', { name: 'Who will use it?' }).waitFor();
await bothThemes('first-start');
await page.getByRole('radio', { name: /^Several people/ }).check();
check(await page.getByRole('button', { name: 'Create account and start' }).isDisabled(), 'several people need a first account');
check(await page.getByLabel('Username').isVisible(), 'whose name and password are asked for');
await page.getByRole('radio', { name: /^Just me/ }).check();
check((await page.getByLabel('Username').count()) === 0, 'one person needs none');
await page.getByRole('button', { name: 'Start', exact: true }).click();
await nav.waitFor();

console.log('[2/11] Three areas ...');
check((await nav.getByRole('button').allInnerTexts()).join() === 'Prepare,Preview,Printers', 'the areas are Prepare, Preview and Printers');
check((await area('Prepare').getAttribute('aria-current')) === 'page', 'it starts in Prepare');
check(await tool('Move').isDisabled(), 'without a model there is nothing to move');
check((await slice.isVisible()) && (await inView(slice)), 'the slice button is in view');
check(await slice.isDisabled(), 'but there is nothing to slice');
await area('Preview').click();
check((await area('Preview').getAttribute('aria-current')) === 'page', 'Preview opens');
await page.getByText('Nothing sliced yet').waitFor();
await area('Prepare').click();

console.log('[3/11] One line each for printer, material and quality ...');
await choosePrinter(page, 'Elegoo', 'Elegoo Centauri Carbon 0.4 nozzle');
const line = (name) => page.getByRole('button', { name: new RegExp(`^${name} `) });
check(/Centauri Carbon/.test(await line('Printer').innerText()), 'the printer line names the printer');
await page.waitForFunction(() => /PLA|PETG|ABS/.test(document.querySelector('[data-line="Material"]')?.textContent ?? ''));
check(!/@/.test(await line('Material').innerText()), 'the material line names the material, without the printer it is for');
check(/0\.2\d? ?mm/.test(await line('Quality').innerText()), 'the quality line gives the layer height');
await line('Material').focus();
await page.keyboard.press('Enter');
await page.getByRole('dialog', { name: 'Material', exact: true }).waitFor();
check(
	await page.evaluate(() => document.querySelector('[role="dialog"]').contains(document.activeElement)),
	'a window takes the keyboard when it opens',
);
await bothThemes('material');
await page.keyboard.press('Escape');
await page.getByRole('dialog', { name: 'Material', exact: true }).waitFor({ state: 'detached' });
check(await line('Material').evaluate((el) => el === document.activeElement), 'Escape closes it and goes back to its line');
await openWindow(page, 'Printer');
await bothThemes('printer');
await closeWindow(page, 'Printer');

console.log('[4/11] A model and the tools ...');
const parts = stl(box([0, 0, 0], [60, 40, 20]), box([80, 0, 0], [20, 20, 15]), box([80, 30, 0], [15, 15, 30]));
await page.locator('input[data-model-input]').setInputFiles({ name: 'bracket-set.stl', mimeType: 'model/stl', buffer: parts });
await page.getByText('Ready to slice').waitFor();
// each once the model is on the plate, which is a moment after it is uploaded
for (const name of ['Move', 'Rotate', 'Scale', 'Lay flat', 'Arrange', 'Split', 'Copies']) {
	await tool(name).click({ trial: true });
	check(await tool(name).isEnabled(), `${name} can be used`);
}
await tool('Scale').click();
const scale = page.getByRole('dialog', { name: 'Scale', exact: true });
await scale.getByLabel('X (mm)').waitFor();
await page.keyboard.press('Escape');
await scale.waitFor({ state: 'detached' });
await tool('Copies').click();
await page.getByRole('button', { name: 'More copies' }).click();
await closeWindow(page, 'Copies');
await page.getByText('2 copies').waitFor();
await tool('Copies').click();
await page.getByRole('button', { name: 'Fewer copies' }).click();
await closeWindow(page, 'Copies');
await tool('Rotate').click();
await page.getByRole('dialog', { name: 'Rotate and move' }).waitFor();
await bothThemes('rotate');
await page
	.getByRole('dialog', { name: 'Rotate and move' })
	.getByRole('button', { name: /^Close/ })
	.click();
await bothThemes('prepare');

console.log('[5/11] The settings in tabs ...');
const tab = (name) => page.getByRole('tab', { name, exact: true });
check((await tab('Quality').getAttribute('aria-selected')) === 'true', 'Quality is the first tab');
await page.getByLabel('Layer height (mm)').fill('0.24');
check(/0\.24 mm/.test(await line('Quality').innerText()), 'a new layer height shows in the quality line');
await tab('Quality').focus();
await page.keyboard.press('ArrowRight');
check((await tab('Strength').getAttribute('aria-selected')) === 'true', 'the arrow keys change the tab');
await page.getByLabel('Infill density (%)').fill('30');
await page.keyboard.press('Shift+Tab');
await tab('Support').click();
await page.getByLabel('Enable support').check();
check(await page.getByLabel('Support type').isEnabled(), 'the kind of support can be chosen once there is any');
await page.getByLabel('Enable support').uncheck();

console.log('[6/11] All settings ...');
await page.getByRole('button', { name: /^All settings/ }).click();
await page.getByRole('heading', { name: 'All settings' }).waitFor();
const changed = page.getByRole('region', { name: 'Changed for this print' });
check(/Layer height/.test(await changed.innerText()) && /0\.24/.test(await changed.innerText()), 'the changed layer height is listed');
check(await page.getByRole('heading', { name: 'Strength' }).isVisible(), 'the common settings are in groups');
await page.getByRole('searchbox', { name: 'Search all settings' }).fill('skirt_loops');
const skirt = page.locator('[data-setting="skirt_loops"]');
await skirt.getByRole('textbox').fill('3');
check(/Skirt loops/i.test(await changed.innerText()), 'a setting found by searching is listed once it is changed');
await page.getByRole('searchbox', { name: 'Search all settings' }).fill('');
await bothThemes('all-settings');
await skirt.getByRole('button', { name: /^Reset/ }).click();
check(!/Skirt loops/i.test(await changed.innerText()), 'and Reset takes it off again');
await changed.getByRole('button', { name: 'Reset all' }).click();
await page.getByText('Nothing is changed').waitFor();
await page.getByRole('button', { name: 'Back to the plate' }).click();
await tab('Quality').click();
check((await page.getByLabel('Layer height (mm)').inputValue()) === '0.2', 'Reset all brings the layer height back');

console.log('[7/11] Separate objects ...');
await tool('Split').click();
await page.getByRole('dialog', { name: 'Split into 3 objects' }).getByRole('button', { name: 'Split', exact: true }).click();
const rows = page.locator('.object-row');
await rows.nth(2).waitFor();
check((await rows.count()) === 3, 'every object has a row');
await rows.nth(1).getByRole('button').click();
check((await rows.nth(1).getByRole('button').getAttribute('aria-pressed')) === 'true', 'one is chosen by its row');
const x = page.getByLabel('X, mm', { exact: true });
const was = Number(await x.inputValue());
const moved = page.waitForResponse((r) => r.url().endsWith('/transform-objects'));
await x.fill(String(was + 7));
await x.press('Enter');
const after = (await (await page.request.get(`${BASE_URL}/models/${(await (await moved).json()).model_id}/plates`)).json()).objects;
check(Math.abs(after[1].center_x_mm - after[0].center_x_mm - (90 - 30 + 7)) < 0.1, 'typing X moves it, and only it');
await page.waitForFunction((v) => Number(document.querySelector('[data-place="x"]')?.value) === v, was + 7);
check((await rows.nth(1).getByRole('button').getAttribute('aria-pressed')) === 'true', 'and it stays chosen');
await rows.nth(2).getByRole('checkbox').uncheck();
check(await page.getByText('2 of 3 selected').isVisible(), 'an unticked object is left out');
await bothThemes('objects');

console.log('[8/11] Slicing goes to Preview ...');
await slice.click();
await page.waitForFunction(() => document.querySelector('nav [aria-current="page"]')?.textContent === 'Preview', null, { timeout: 120000 });
const layer = page.getByRole('slider', { name: 'Layer shown' });
await layer.waitFor({ timeout: 30000 });
const flat = await layer.boundingBox();
check(flat.height > flat.width * 3, 'the layer slider stands upright');
const top = Number(await layer.getAttribute('max'));
await layer.focus();
await page.keyboard.press('ArrowDown');
await page.getByText(new RegExp(`Layer ${top - 1} of ${top}`)).waitFor();
check(true, 'the arrow keys go through the layers');
const result = page.getByRole('complementary', { name: 'Result' });
check(
	/Filament/.test(await result.innerText()) && /Print time/.test(await result.innerText()),
	'the result gives the filament and the time',
);
check(await result.getByRole('link', { name: 'Download G-code' }).first().isVisible(), 'the G-code can be downloaded in the same place');
check((await page.getByRole('button', { name: 'Slice', exact: true }).count()) === 0, 'there is no slicing in Preview');
await bothThemes('preview');
await area('Prepare').click();
await tool('Move').waitFor();
await area('Preview').click();
await layer.waitFor();
check(true, 'the sliced print can be looked at again');

console.log('[9/11] Printers and the settings of the app ...');
await area('Printers').click();
await page.getByRole('heading', { name: 'Your printers' }).waitFor();
check((await area('Printers').getAttribute('aria-current')) === 'page', 'Printers is an area too');
await bothThemes('printers');
await page.getByRole('button', { name: 'Add printer' }).click();
await page.getByRole('dialog', { name: 'Printer', exact: true }).waitFor();
await closeWindow(page, 'Printer');
await page.getByRole('button', { name: 'Settings', exact: true }).click();
const sections = page.getByRole('navigation', { name: 'Settings' });
check(
	(await sections.getByRole('button').allInnerTexts()).join() === 'Accounts,API keys,Sample models',
	'the settings are Accounts, API keys and Sample models',
);
for (const name of ['API keys', 'Sample models', 'Accounts']) {
	await sections.getByRole('button', { name }).click();
	await page.getByRole('heading', { name, exact: true }).waitFor();
}
await bothThemes('settings');

console.log('[10/11] Resin ...');
await area('Prepare').click();
await page.getByRole('button', { name: 'Resin', exact: true }).click();
await openWindow(page, 'Printer');
await closeWindow(page, 'Printer');
check(await tab('Resin values').isVisible(), 'resin has tabs of its own');
check((await tool('Arrange').count()) === 0, 'and no tools it has no use for');
await bothThemes('resin');
await page.getByRole('button', { name: 'Filament', exact: true }).click();

console.log('[11/11] On a phone ...');
await page.setViewportSize({ width: 390, height: 844 });
await page.waitForTimeout(500);
await noSideways('Prepare');
const bar = await nav.boundingBox();
check(bar.y + bar.height > 840, 'the areas are at the bottom, under the thumb');
check(await inView(slice), 'the slice button is in view');
const button = await slice.boundingBox();
check(button.y + button.height <= bar.y + 1, 'above the areas');
for (const b of await nav.getByRole('button').all())
	check((await b.boundingBox()).height >= 44, `${await b.innerText()} is big enough to tap`);
await bothThemes('phone-prepare');
for (const name of ['Preview', 'Printers']) {
	await area(name).click();
	await page.waitForTimeout(300);
	await noSideways(name);
	await bothThemes(`phone-${name.toLowerCase()}`);
}
await goTo(page, 'Prepare');
await page.getByRole('button', { name: /^All settings/ }).click();
await noSideways('All settings');
await shot('phone-all-settings');

check(pageErrors.length === 0, `no page errors${pageErrors.length ? `: ${pageErrors.join('; ')}` : ''}`);
await browser.close();
console.log('The look of the app is as it should be.');
