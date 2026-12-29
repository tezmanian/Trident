// Browser check of the Elegoo Centauri Carbon in Trident, against a *running* container. A simulated printer (SDCP over a small WebSocket server,
// and the HTTP upload, in this process) is what the container talks to: nothing here reaches a real printer. Like smoke-test.mjs it needs
// Playwright's browsers, and port 80 of this machine must be free (the printer takes its files there):
//
//   docker run --rm --network host -v "$(pwd):/work" -w /work mcr.microsoft.com/playwright:v1.65.0-noble npm run smoke:elegoo
//
// SMOKE_BASE_URL (default http://localhost:8000) says where Trident is. KLIPPER_FAKE_HOST is the address the container reaches this machine on
// (default 172.17.0.1, Docker's bridge gateway). The container may be on its first-run screen.

import crypto from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import { chromium } from 'playwright';

const BASE_URL = process.env.SMOKE_BASE_URL ?? 'http://localhost:8000';
const FAKE_HOST = process.env.KLIPPER_FAKE_HOST ?? '172.17.0.1';
const check = (condition, message) => {
	if (!condition) throw new Error(message);
	console.log(`   ok: ${message}`);
};
const until = async (what, test, ms = 15000) => {
	const end = Date.now() + ms;
	while (Date.now() < end) {
		if (await test()) return;
		await new Promise((r) => setTimeout(r, 100));
	}
	throw new Error(`timed out waiting for ${what}`);
};

// ---- a Centauri Carbon: as much of SDCP as Trident uses ----
const BOARD = 'simulated0001';
const START = 128;
const NEXT_STATE = { 128: 13, 129: 6, 130: 8, 131: 13 };
const printer = { state: 13, file: '/local/benchy.gcode', commands: [], sockets: new Set(), most: 0, files: {} };
const told = (command) => printer.commands.filter((c) => c.Cmd === command);

/** One text frame, as a server sends it (unmasked). */
function frame(message) {
	const body = Buffer.from(JSON.stringify(message));
	const head = Buffer.from([0x81, 126, body.length >> 8, body.length & 255]);
	return Buffer.concat(body.length < 126 ? [Buffer.from([0x81, body.length]), body] : [head, body]);
}
const statusMessage = () => ({
	Status: {
		CurrentStatus: [printer.state === 13 || printer.state === 6 ? 1 : 0],
		TempOfNozzle: 214.8,
		TempTargetNozzle: 215,
		TempOfHotbed: 59.9,
		TempTargetHotbed: 60,
		TempOfBox: 31.4,
		TempTargetBox: 0,
		PrintInfo: {
			Status: printer.state,
			Filename: printer.file,
			Progress: 25,
			CurrentLayer: 12,
			TotalLayer: 80,
			CurrentTicks: 600,
			TotalTicks: 6000,
			ErrNum: 0,
		},
	},
	MainboardID: BOARD,
	Topic: `sdcp/status/${BOARD}`,
});
function onRequest(socket, message) {
	const { Cmd, Data, RequestID } = message.Data;
	printer.commands.push({ Cmd, Data });
	printer.state = NEXT_STATE[Cmd] ?? printer.state;
	socket.write(frame({ Data: { Cmd, Data: { Ack: 0 }, RequestID }, Topic: `sdcp/response/${BOARD}` }));
	socket.write(frame(statusMessage()));
}
/** Takes the first whole frame off what has arrived: [its first byte, its text, the rest], or null while it is not all there. */
function takeFrame(got) {
	if (got.length < 2) return null;
	const long = (got[1] & 127) === 126;
	const at = long ? 4 : 2;
	if (got.length < at + 4) return null;
	const length = long ? got.readUInt16BE(2) : got[1] & 127;
	const end = at + 4 + length;
	if (got.length < end) return null;
	const mask = got.subarray(at, at + 4);
	const body = Buffer.from(got.subarray(at + 4, end).map((byte, i) => byte ^ mask[i % 4]));
	return [got[0], body, got.subarray(end)];
}
const sdcp = http.createServer();
sdcp.on('upgrade', (req, socket) => {
	const accept = crypto
		.createHash('sha1')
		.update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
		.digest('base64');
	socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
	printer.sockets.add(socket);
	printer.most = Math.max(printer.most, printer.sockets.size);
	socket.on('error', () => undefined);
	socket.on('close', () => printer.sockets.delete(socket));
	socket.write(frame({ Attributes: { Name: 'Centauri Carbon', MainboardID: BOARD }, Topic: `sdcp/attributes/${BOARD}` }));
	let pending = Buffer.alloc(0);
	socket.on('data', (chunk) => {
		pending = Buffer.concat([pending, chunk]);
		for (let one = takeFrame(pending); one; one = takeFrame(pending)) {
			const [first, body, rest] = one;
			pending = rest;
			if (first === 0x81) onRequest(socket, JSON.parse(body.toString()));
			if (first === 0x89) socket.write(Buffer.concat([Buffer.from([0x8a, body.length]), body]));
			if (first === 0x88) socket.end(Buffer.from([0x88, 0]));
		}
	});
});
const storage = http.createServer(async (req, res) => {
	const form = await new Response(req, { headers: { 'Content-Type': req.headers['content-type'] ?? '' } }).formData();
	const file = form.get('File');
	const data = Buffer.from(await file.arrayBuffer());
	printer.files[file.name] = form.get('Offset') === '0' ? data : Buffer.concat([printer.files[file.name], data]);
	res.setHeader('Content-Type', 'application/json');
	res.end(JSON.stringify({ code: '000000' }));
});
await new Promise((resolve) => sdcp.listen(0, '0.0.0.0', resolve));
await new Promise((resolve, reject) => storage.once('error', reject).listen(80, '0.0.0.0', resolve));
const address = `${FAKE_HOST}:${sdcp.address().port}`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 1500 } });
const pageErrors = [];
page.on('pageerror', (err) => pageErrors.push(String(err)));

console.log(`[1/4] Adding a Centauri Carbon (the simulated one is at ${address}) ...`);
await page.goto(BASE_URL, { waitUntil: 'networkidle' });
const justMe = page.getByRole('button', { name: 'Just me (no login)' });
if (await justMe.isVisible().catch(() => false)) await justMe.click();
await page.waitForSelector('text=Trident Studio');
await page.getByLabel('Printer vendor').selectOption({ label: 'Elegoo' });
await page.getByLabel(/^Printer \(nozzle/).selectOption({ label: 'Elegoo Centauri Carbon 0.4 nozzle' });
await page.getByRole('button', { name: 'Save current setup as printer…' }).click();
const form = page.locator('form.auth-form', { hasText: 'Save printer' });
await form.getByLabel('Name', { exact: true }).fill('Centauri');
await form.getByLabel(/^Connection/).selectOption({ label: 'Elegoo Centauri Carbon (local network)' });
check((await form.getByLabel(/API key|HTTP|Access code|Serial/).count()) === 0, 'it asks for the IP address and nothing else');
await form.getByLabel(/IP address/).fill('127.0.0.1:1');
await form.getByRole('button', { name: 'Test connection' }).click();
await form.getByText(/Couldn't reach the printer/).waitFor();
check(true, 'a wrong address is said to be that');
await form.getByLabel(/IP address/).fill(address);
await form.getByRole('button', { name: 'Test connection' }).click();
await form.getByText('Connected (the printer is printing)').waitFor();
check(true, 'the right one connects, and says how the printer is');
await form.getByRole('button', { name: 'Save printer' }).click();
await page.getByText('Manage saved printers (1)').click();
await page.getByRole('listitem').getByRole('button', { name: 'Settings', exact: true }).click();
const edit = page.locator('form.printer-settings-form');
check((await edit.getByLabel(/IP address/).inputValue()) === address, 'the address can be edited afterwards');
await edit.getByRole('button', { name: 'Cancel' }).click();

console.log('[2/4] Watching and controlling it ...');
await page.getByRole('button', { name: 'Printers', exact: true }).click();
const panel = page.getByRole('dialog', { name: 'Your printers' });
const card = panel.locator('.printer-card', { hasText: 'Centauri' });
await card.getByText('Printing', { exact: true }).waitFor();
for (const shown of ['benchy.gcode', '25%', 'layer 12 of 80', '1 h 30 min left', '214.8°', 'Chamber'])
	check((await card.getByText(shown).count()) >= 1, `it shows ${shown}`);
await card.getByRole('button', { name: 'Pause' }).click();
await card.getByText('Paused', { exact: true }).waitFor();
await card.getByRole('button', { name: 'Resume' }).click();
await card.getByText('Printing', { exact: true }).waitFor();
check(told(129).length === 1 && told(131).length === 1, 'it was told to pause and to resume, once each');
for (const socket of printer.sockets) socket.destroy();
await until('the connection to come back', () => printer.sockets.size === 1);
await card.getByText('Printing', { exact: true }).waitFor();
check(true, 'a dropped connection is made again');
await card.getByRole('button', { name: 'Cancel print…' }).click();
const confirm = page.getByRole('alertdialog', { name: /Cancel the print on Centauri/ });
await confirm.waitFor();
check(told(130).length === 0, 'cancelling asks first');
await confirm.getByRole('button', { name: 'Cancel the print', exact: true }).click();
await card.getByText('Cancelled', { exact: true }).waitFor();
check(told(130).length === 1, 'then stops the print');
await panel.getByRole('button', { name: /Close/ }).click();

console.log('[3/4] Sending a sliced print ...');
printer.state = 0;
await page.locator('input[type="file"][data-model-input]').setInputFiles(path.resolve('fixtures/test-cube.stl'));
await page.waitForSelector('text=Ready to slice');
await page.getByLabel('Saved printer').selectOption({ label: 'Centauri' });
await page.getByRole('button', { name: 'Slice', exact: true }).click();
const send = page.getByRole('button', { name: 'Send to Centauri' });
await send.waitFor({ timeout: 120000 });
check(!(await page.getByLabel(/Start printing immediately/).isChecked()), 'starting the print is off unless asked for');
check((await page.getByLabel('Level the bed first').count()) === 0, 'and so is what goes with it');
await send.click();
await page.getByText(/Sent to Centauri\. Start it from the printer/).waitFor({ timeout: 30000 });
check(printer.files['test-cube.gcode']?.length > 0, 'the G-code is stored on the printer under the model’s name');
check(told(START).length === 0, 'and not started');

console.log('[4/4] Starting one ...');
await page.getByLabel(/Start printing immediately/).check();
check(await page.getByLabel('Level the bed first').isChecked(), 'levelling the bed first is offered, and on');
check(await page.getByText('Check that the plate is empty').isVisible(), 'with what to check before');
await page.getByLabel('Level the bed first').uncheck();
printer.state = 13;
await send.click();
await page.getByText(/The printer is not free/).waitFor();
check(told(START).length === 0, 'a busy printer is not started');
printer.state = 0;
await send.click();
await until('the start command', () => told(START).length === 1);
const { Filename, Calibration_switch } = told(START)[0].Data;
check(Filename === 'test-cube.gcode' && Calibration_switch === 0, 'the file is started, without levelling as chosen');
check(
	printer.commands.every((c) => [0, 128, 129, 130, 131, 512].includes(c.Cmd)),
	'and no other command was ever sent',
);
check(printer.most === 1, 'all of it over one connection at a time');
check(pageErrors.length === 0, `no page errors (${pageErrors.join('; ')})`);
await browser.close();
for (const socket of printer.sockets) socket.destroy();
sdcp.close();
storage.close();
console.log('elegoo browser check passed');
