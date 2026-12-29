import { useCallback, useMemo } from 'react';
import { startingBedType } from '../bedTypes';
import { defaultQuickSettings } from '../components/QuickSettings';
import { changedSettings, type PrintSettings, withoutSetting, withSetting } from '../settingValues';
import type { AppState } from './useAppState';
import type { useProfileHandlers } from './useProfileHandlers';
import type { useSelection } from './useSelection';

/** Every setting of the print in one place: what each is, which were changed from where they started, and putting them back. */
export function usePrintSettings(c: AppState & ReturnType<typeof useProfileHandlers> & ReturnType<typeof useSelection>) {
	const { schema, quickSettings, advancedOverrides, selectedSettingsProfile, printerDefaultBed, allowedBedTypes } = c;
	const { handleQuickSettingsChange, handleAdvancedOverridesChange } = c;

	const settings = useMemo<PrintSettings>(
		() => ({ quick: quickSettings, advanced: advancedOverrides }),
		[quickSettings, advancedOverrides],
	);
	// The build plate follows the printer and the material, so only another one than theirs is a change.
	const start = useMemo(() => {
		const defaults = defaultQuickSettings(schema);
		const known = schema.find((s) => s.key === 'curr_bed_type')?.enum_values ?? [];
		const plate = startingBedType(known, defaults.curr_bed_type, printerDefaultBed, allowedBedTypes);
		return { ...defaults, curr_bed_type: plate, ...selectedSettingsProfile?.quick_settings };
	}, [schema, printerDefaultBed, allowedBedTypes, selectedSettingsProfile]);
	const changed = useMemo(() => changedSettings(settings, start), [settings, start]);

	const apply = useCallback(
		(next: PrintSettings) => {
			if (next.quick !== settings.quick) handleQuickSettingsChange(next.quick);
			if (next.advanced !== settings.advanced) handleAdvancedOverridesChange(next.advanced);
		},
		[settings, handleQuickSettingsChange, handleAdvancedOverridesChange],
	);
	const setSetting = useCallback((key: string, value: string) => apply(withSetting(settings, key, value)), [apply, settings]);
	const resetSetting = useCallback((key: string) => apply(withoutSetting(settings, key, start)), [apply, settings, start]);
	const resetAllSettings = useCallback(() => apply({ quick: start, advanced: {} }), [apply, start]);

	return { printSettings: settings, startSettings: start, changedSettingKeys: changed, setSetting, resetSetting, resetAllSettings };
}
