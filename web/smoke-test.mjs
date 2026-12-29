// End-to-end smoke test against a *running* headless-orca container: loads
// the app, uploads fixtures/test-cube.stl, picks a printer/material, slices,
// and waits for success. Not a unit test -- it needs real Playwright browser
// binaries; the simplest way to get them is to run it in a container that
// already has them:
//
//   docker run --rm --network host -v "$(pwd):/work" -w /work \
//     mcr.microsoft.com/playwright:v1.63.0-jammy npm run smoke
//
// (pin the image tag to the `playwright` package version in package.json)

import path from 'node:path';
import { chromium } from 'playwright';
import { closeWindow, openApp, openWindow, slicePlate } from './test-app.mjs';

const BASE_URL = process.env.SMOKE_BASE_URL ?? 'http://localhost:8000';
const consoleErrors = [];
const pageErrors = [];

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });

page.on('console', (msg) => {
	if (msg.type() === 'error') consoleErrors.push(msg.text());
});
page.on('pageerror', (err) => pageErrors.push(String(err)));

console.log(`[1/8] Loading ${BASE_URL} ...`);
await openApp(page, BASE_URL);
await page.screenshot({ path: 'smoke-1-initial.png' });

console.log('[2/8] Uploading test STL ...');
const fileInput = page.locator('input[type="file"]');
await fileInput.setInputFiles(path.resolve('fixtures/test-cube.stl'));
await page.waitForSelector('text=Ready to slice', { timeout: 15000 });
await page.waitForTimeout(500); // let three.js render a frame
await page.screenshot({ path: 'smoke-2-viewer.png' });
const canvasCount = await page.locator('.viewer canvas').count();
console.log(`   viewer canvas present: ${canvasCount > 0}`);

console.log('[3/8] Selecting a printer vendor ...');
const printerWindow = await openWindow(page, 'Printer');
const vendorSelect = printerWindow.getByLabel('Printer vendor');
const firstOption = async (select) => {
	const real = select.locator('option:not([value=""])');
	await real.first().waitFor({ state: 'attached', timeout: 10000 });
	return real.first().innerText();
};
const vendor = await firstOption(vendorSelect);
await vendorSelect.selectOption({ label: vendor });
console.log(`   vendor: ${vendor}`);

console.log('[4/8] Selecting a printer ...');
const printerSelect = printerWindow.getByLabel(/^Printer \(nozzle/);
const printer = await firstOption(printerSelect);
await printerSelect.selectOption({ label: printer });
console.log(`   printer: ${printer}`);
await closeWindow(page, 'Printer');

console.log('[5/8] Checking the auto-filled material/process defaults ...');
await page.waitForTimeout(1500);
const materialWindow = await openWindow(page, 'Material');
const materialSelect = materialWindow.locator('select[size]');
const materialValue = await materialSelect.inputValue().catch(() => '');
console.log(`   material auto-selected: ${materialValue || '(none -- picking first result)'}`);
if (!materialValue) await materialSelect.selectOption({ index: 0 });
await page.screenshot({ path: 'smoke-3-selections.png' });
await closeWindow(page, 'Material');

console.log('[6/8] Adjusting common settings ...');
await page.getByRole('tab', { name: 'Strength' }).click();
await page.getByLabel('Infill density (%)').fill('30');
await page.screenshot({ path: 'smoke-4-settings.png' });

console.log('[7/8] Clicking Slice and waiting for the result (up to 90s) ...');
const result = await slicePlate(page, 90000);

console.log('[8/8] Looking at the result ...');
await result.getByText('Filament', { exact: true }).waitFor();
await page.getByRole('slider', { name: 'Layer shown' }).waitFor({ timeout: 30000 });
await page.screenshot({ path: 'smoke-5-result.png' });

await browser.close();

console.log('\n=== Console errors ===');
console.log(consoleErrors.length ? consoleErrors.join('\n') : '(none)');
console.log('\n=== Page errors ===');
console.log(pageErrors.length ? pageErrors.join('\n') : '(none)');

if (pageErrors.length > 0) process.exit(1);
