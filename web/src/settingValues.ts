import type { QuickSettingsValues } from './components/QuickSettings';
import type { SettingDef } from './types';

/** The settings of a print: the common ones (always sent) and any others that were given a value. */
export interface PrintSettings {
	quick: QuickSettingsValues;
	advanced: Record<string, string>;
}

type QuickKey = keyof QuickSettingsValues;

// The one common setting the web app keeps under a name of its own (see QuickSettingsValues).
const PLATE_ONLY = { app: 'support_buildplate_only', slicer: 'support_on_build_plate_only' } as const;

function quickKeyOf(quick: QuickSettingsValues, key: string): QuickKey | null {
	if (key === PLATE_ONLY.slicer) return PLATE_ONLY.app;
	return key in quick && key !== PLATE_ONLY.app ? (key as QuickKey) : null;
}

/** A setting's default as text, the way the slicer writes it ("1" and "0" for yes and no). */
export function defaultText(def: SettingDef): string {
	if (def.default === null || def.default === undefined) return '';
	if (typeof def.default === 'boolean') return def.default ? '1' : '0';
	return String(def.default);
}

export function settingValue(settings: PrintSettings, def: SettingDef): string {
	const quick = quickKeyOf(settings.quick, def.key);
	return quick ? settings.quick[quick] : (settings.advanced[def.key] ?? defaultText(def));
}

export function withSetting(settings: PrintSettings, key: string, value: string): PrintSettings {
	const quick = quickKeyOf(settings.quick, key);
	if (quick) return { ...settings, quick: { ...settings.quick, [quick]: value } };
	return { ...settings, advanced: { ...settings.advanced, [key]: value } };
}

/** The settings with one of them back at where it started. */
export function withoutSetting(settings: PrintSettings, key: string, start: QuickSettingsValues): PrintSettings {
	const quick = quickKeyOf(settings.quick, key);
	if (quick) return withSetting(settings, key, start[quick]);
	const { [key]: _, ...advanced } = settings.advanced;
	return { ...settings, advanced };
}

/** The slicer's names of the settings that differ from where they started. */
export function changedSettings(settings: PrintSettings, start: QuickSettingsValues): string[] {
	const quick = (Object.keys(settings.quick) as QuickKey[])
		.filter((key) => settings.quick[key] !== start[key])
		.map((key) => (key === PLATE_ONLY.app ? PLATE_ONLY.slicer : key));
	return [...quick, ...Object.keys(settings.advanced)];
}

/** "0.20mm Standard" for "0.20mm Standard @Elegoo CC 0.4 nozzle": a profile's name without the printer it is for. */
export function shortProfileName(name: string): string {
	return name.replace(/\s*@.*$/, '') || name;
}
