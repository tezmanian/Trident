// Unit check of the pure logic behind the setup panel: where objects are and what moving one of them sends (src/objectPlaces.ts), and what
// counts as a changed setting (src/settingValues.ts). It needs no browser and no container: Vite loads the TypeScript, and it runs as
//
//   npm run test:setup
//
import { createServer } from 'vite';

const check = (condition, message) => {
	if (!condition) throw new Error(message);
	console.log(`   ok: ${message}`);
};
const same = (got, want, message) => check(JSON.stringify(got) === JSON.stringify(want), `${message} (${JSON.stringify(got)})`);

const vite = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' });
const { placesOf, editsFor } = await vite.ssrLoadModule('/src/objectPlaces.ts');
const { changedSettings, settingValue, withSetting, withoutSetting, shortProfileName } = await vite.ssrLoadModule('/src/settingValues.ts');
const { startingBedType } = await vite.ssrLoadModule('/src/bedTypes.ts');
const { defaultQuickSettings } = await vite.ssrLoadModule('/src/components/QuickSettings.tsx');

console.log('[1/4] Where the objects are ...');
const object = (index, x, y, w, d) => ({
	index,
	name: `o${index}`,
	plate: 1,
	width_mm: w,
	depth_mm: d,
	height_mm: 5,
	center_x_mm: x,
	center_y_mm: y,
});
// together they cover x 0..100 and y 0..40, so their middle is (50, 20)
const two = [object(0, 30, 20, 60, 40), object(1, 90, 10, 20, 20)];
const places = placesOf(two, { x: 128, y: 128 });
same(
	places,
	[
		{ x: 108, y: 128 },
		{ x: 168, y: 118 },
	],
	'the group sits at its position, each object keeping its place in it',
);

console.log('[2/4] Moving or turning one ...');
const edits = editsFor(two, places, 1, { x: 175 });
same(edits[1], { index: 1, x_deg: 0, y_deg: 0, z_deg: 0, x: 175, y: 118 }, 'the one that was moved');
same(edits[0], { index: 0, x_deg: 0, y_deg: 0, z_deg: 0, x: 108, y: 128 }, 'the other stays where it is');
same(
	editsFor(two, places, 0, { turn: 45 }).map((e) => e.z_deg),
	[45, 0],
	'only the chosen one is turned',
);

console.log('[3/4] Changed settings ...');
const schema = [
	{ key: 'layer_height', type: 'float', label: 'Layer height', default: 0.2 },
	{ key: 'skirt_loops', type: 'int', label: 'Skirt loops', default: 1 },
	{ key: 'support_on_build_plate_only', type: 'bool', label: 'On build plate only', default: false },
	{ key: 'sparse_infill_density', type: 'percent', label: 'Infill', default: '15%' },
];
const start = { quick: defaultQuickSettings(schema), advanced: {} };
same(changedSettings(start, start.quick), [], 'nothing is changed to begin with');
const thicker = withSetting(start, 'layer_height', '0.28');
same([thicker.quick.layer_height, Object.keys(thicker.advanced)], ['0.28', []], 'a common setting is kept with the common ones');
same(changedSettings(thicker, start.quick), ['layer_height'], 'and counts as changed');
const both = withSetting(thicker, 'skirt_loops', '3');
same(both.advanced, { skirt_loops: '3' }, 'any other goes on the list of extra settings');
same(changedSettings(both, start.quick), ['layer_height', 'skirt_loops'], 'both are changed');
same(settingValue(both, schema[1]), '3', 'its value is the one given');
same(settingValue(start, schema[1]), '1', 'without one it is the default');
const plateOnly = withSetting(start, 'support_on_build_plate_only', '1');
same(plateOnly.quick.support_buildplate_only, '1', 'the slicer’s name of a common setting finds it too');
same(changedSettings(plateOnly, start.quick), ['support_on_build_plate_only'], 'and it is listed under that name');
same(changedSettings(withoutSetting(both, 'layer_height', start.quick), start.quick), ['skirt_loops'], 'Reset takes back one');
same(changedSettings(withoutSetting(both, 'skirt_loops', start.quick), start.quick), ['layer_height'], 'or the other');

const plates = ['Cool Plate', 'High Temp Plate', 'Textured PEI Plate'];
same(startingBedType(plates, 'Cool Plate', null, null), 'Cool Plate', 'the build plate starts as the slicer has it');
same(startingBedType(plates, 'Cool Plate', 'Textured PEI Plate', null), 'Textured PEI Plate', 'or as the printer has it');
same(startingBedType(plates, 'Cool Plate', 'Odd Plate', null), 'Cool Plate', 'unless that is not a plate it knows');
same(startingBedType(plates, 'Cool Plate', null, ['High Temp Plate']), 'High Temp Plate', 'and as one the material can use');

console.log('[4/4] Names of profiles ...');
same(shortProfileName('0.20mm Standard @Elegoo CC 0.4 nozzle'), '0.20mm Standard', 'without the printer it is for');
same(shortProfileName('My PLA'), 'My PLA', 'as it is when it names none');

await vite.close();
console.log('setup logic check passed');
