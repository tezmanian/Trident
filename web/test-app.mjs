// What the browser tests share: getting past the first start, and the windows the setup lines open.

/** Loads the app, answers the first-start question (just me) when it is asked, and waits for the main screen. */
export async function openApp(page, url) {
	await page.goto(url, { waitUntil: 'networkidle' });
	const first = page.getByRole('radio', { name: /^Just me/ });
	if (await first.isVisible().catch(() => false)) {
		await first.check();
		await page.getByRole('button', { name: 'Start', exact: true }).click();
	}
	await page.getByRole('navigation', { name: 'Main' }).waitFor();
}

/** Opens the window behind a setup line (Printer, Material, Quality or Resin) and hands it back. */
export async function openWindow(page, name) {
	const window = page.getByRole('dialog', { name, exact: true });
	if (!(await window.isVisible())) await page.getByRole('button', { name: new RegExp(`^${name} `) }).click();
	await window.waitFor();
	return window;
}

export async function closeWindow(page, name) {
	const window = page.getByRole('dialog', { name, exact: true });
	await window.getByRole('button', { name: 'Done', exact: true }).click();
	await window.waitFor({ state: 'detached' });
}

/** Chooses a filament printer by vendor and name, and closes the window again. */
export async function choosePrinter(page, vendor, printer) {
	const window = await openWindow(page, 'Printer');
	await window.getByLabel('Printer vendor').selectOption({ label: vendor });
	await window.getByLabel(/^Printer \(nozzle/).selectOption({ label: printer });
	await closeWindow(page, 'Printer');
}

/** Goes to one of the three areas: Prepare, Preview or Printers. */
export async function goTo(page, area) {
	await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: area, exact: true }).click();
}

/** Presses Slice and waits for the result, which opens in Preview; an error of the slicer fails the test. */
export async function slicePlate(page, timeout = 120000) {
	await page.locator('button.slice-button').click();
	const result = page.getByRole('complementary', { name: 'Result' });
	await result.or(page.locator('.side-foot .status-failed')).first().waitFor({ timeout });
	if (await result.isVisible()) return result;
	throw new Error(`the slice failed: ${await page.locator('.side-foot .job-error').innerText()}`);
}

/** Opens one page of the app's settings: Accounts, API keys or Sample models. */
export async function openSettings(page, section) {
	await page.getByRole('button', { name: 'Settings', exact: true }).click();
	await page.getByRole('navigation', { name: 'Settings' }).getByRole('button', { name: section }).click();
	return page.getByRole('region', { name: section });
}
