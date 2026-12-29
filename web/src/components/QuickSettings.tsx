import type { SettingDef } from '../types';
import FieldRow from './FieldRow';

export interface QuickSettingsValues {
	layer_height: string;
	sparse_infill_density: string;
	wall_loops: string;
	sparse_infill_pattern: string;
	curr_bed_type: string;
	enable_support: string;
	support_type: string;
	// Bound to the schema/override key "support_on_build_plate_only" -- kept
	// as its own field name since "support_buildplate_only" is a
	// same-named-looking but unrelated SLA-only option that no-ops for FDM
	// (see App.tsx's slice-request override for the full story).
	support_buildplate_only: string;
	// The wipe/prime tower -- purges leftover filament on the nozzle after a
	// color change so it doesn't show up in the next layer. App.tsx defaults
	// this on whenever the selected printer has more than one filament slot
	// configured (a color change becomes possible), but it's a plain toggle
	// here same as any other -- the user can always turn it back off.
	enable_prime_tower: string;
	// Seam position and brim type start empty ("Profile default") and are
	// only sent as overrides once the user picks something -- unlike the
	// fields above, a schema default here would silently replace whatever the
	// selected process profile (e.g. a belt printer's own brim choice) sets.
	seam_position: string;
	brim_type: string;
}

interface QuickSettingsProps {
	group: 'quality' | 'strength' | 'support';
	schema: SettingDef[];
	values: QuickSettingsValues;
	onChange: (values: QuickSettingsValues) => void;
	// Belt printers lay their brim onto the tilted belt, which only has the
	// modes in BELT_BRIM_TYPES: Auto, Mouse ears and Painted all come out as a
	// plain outer brim there, so they are not offered. Leading edge only is the
	// reverse: a belt-only mode (elsewhere it degrades to an outer brim).
	isBelt?: boolean;
	// Build plates the selected material supports; others are not offered.
	allowedBedTypes?: string[] | null;
}

// The engine's raw enum values read poorly in a dropdown ("aligned_back").
const SEAM_LABELS: Record<string, string> = {
	nearest: 'Nearest',
	aligned: 'Aligned',
	aligned_back: 'Aligned (back)',
	back: 'Rear',
	random: 'Random',
};
const BRIM_LABELS: Record<string, string> = {
	auto_brim: 'Auto',
	brim_ears: 'Mouse ears',
	painted: 'Painted',
	outer_only: 'Outer only',
	inner_only: 'Inner only',
	outer_and_inner: 'Outer and inner',
	no_brim: 'None',
	leading_edge_only: 'Leading edge only',
};

export const BELT_BRIM_TYPES = ['outer_only', 'inner_only', 'outer_and_inner', 'leading_edge_only', 'no_brim'];

function findDef(schema: SettingDef[], key: string): SettingDef | undefined {
	return schema.find((s) => s.key === key);
}

type GroupProps = Omit<QuickSettingsProps, 'group' | 'onChange'> & { set: (key: keyof QuickSettingsValues, value: string) => void };

// The settings people change for almost every print, in the tabs of the setup panel; every other one is on the All settings page.
export default function QuickSettings({ group, onChange, ...props }: QuickSettingsProps) {
	const set = (key: keyof QuickSettingsValues, value: string) => onChange({ ...props.values, [key]: value });
	if (group === 'quality') return <Quality {...props} set={set} />;
	return group === 'strength' ? <Strength {...props} set={set} /> : <Support {...props} set={set} />;
}

function Options({ values, labels = {} }: { values: string[]; labels?: Record<string, string> }) {
	return values.map((v) => (
		<option key={v} value={v}>
			{labels[v] ?? v}
		</option>
	));
}

function Quality({ schema, values, set, isBelt, allowedBedTypes }: GroupProps) {
	const brims = (findDef(schema, 'brim_type')?.enum_values ?? []).filter((v) =>
		isBelt ? BELT_BRIM_TYPES.includes(v) : v !== 'leading_edge_only',
	);
	const plates = (findDef(schema, 'curr_bed_type')?.enum_values ?? [values.curr_bed_type]).filter(
		(v) => !allowedBedTypes || allowedBedTypes.length === 0 || allowedBedTypes.includes(v),
	);
	return (
		<>
			<FieldRow label="Layer height (mm)">
				<input
					type="number"
					step="0.02"
					min="0.04"
					max="0.6"
					value={values.layer_height}
					onChange={(e) => set('layer_height', e.target.value)}
				/>
			</FieldRow>
			<FieldRow label="Seam position">
				<select value={values.seam_position} onChange={(e) => set('seam_position', e.target.value)}>
					<option value="">Profile default</option>
					<Options values={findDef(schema, 'seam_position')?.enum_values ?? []} labels={SEAM_LABELS} />
				</select>
			</FieldRow>
			<FieldRow label="Brim type">
				<select value={values.brim_type} onChange={(e) => set('brim_type', e.target.value)}>
					<option value="">Profile default</option>
					<Options values={brims} labels={BRIM_LABELS} />
				</select>
			</FieldRow>
			<FieldRow label="Build plate">
				<select value={values.curr_bed_type} onChange={(e) => set('curr_bed_type', e.target.value)}>
					<Options values={plates} />
				</select>
			</FieldRow>
			<FieldRow label="Enable prime/wipe tower">
				<input
					type="checkbox"
					checked={values.enable_prime_tower === '1'}
					onChange={(e) => set('enable_prime_tower', e.target.checked ? '1' : '0')}
				/>
			</FieldRow>
		</>
	);
}

function Strength({ schema, values, set }: GroupProps) {
	return (
		<>
			<FieldRow label="Wall loops">
				<input type="number" step="1" min="1" max="10" value={values.wall_loops} onChange={(e) => set('wall_loops', e.target.value)} />
			</FieldRow>
			<FieldRow label="Infill density (%)">
				<input
					type="number"
					min="0"
					max="100"
					step="5"
					value={values.sparse_infill_density}
					onChange={(e) => set('sparse_infill_density', e.target.value)}
				/>
			</FieldRow>
			<FieldRow label="Infill pattern">
				<select value={values.sparse_infill_pattern} onChange={(e) => set('sparse_infill_pattern', e.target.value)}>
					<Options values={findDef(schema, 'sparse_infill_pattern')?.enum_values ?? [values.sparse_infill_pattern]} />
				</select>
			</FieldRow>
		</>
	);
}

function Support({ schema, values, set }: GroupProps) {
	const enabled = values.enable_support === '1';
	return (
		<>
			<FieldRow label="Enable support">
				<input type="checkbox" checked={enabled} onChange={(e) => set('enable_support', e.target.checked ? '1' : '0')} />
			</FieldRow>
			<FieldRow label="Support type">
				<select value={values.support_type} disabled={!enabled} onChange={(e) => set('support_type', e.target.value)}>
					<Options values={findDef(schema, 'support_type')?.enum_values ?? [values.support_type]} />
				</select>
			</FieldRow>
			<FieldRow label="Support on build plate only">
				<input
					type="checkbox"
					checked={values.support_buildplate_only === '1'}
					disabled={!enabled}
					onChange={(e) => set('support_buildplate_only', e.target.checked ? '1' : '0')}
				/>
			</FieldRow>
		</>
	);
}

export function defaultQuickSettings(schema: SettingDef[]): QuickSettingsValues {
	const def = (key: string, fallback: string) => {
		const value = findDef(schema, key)?.default;
		return value === null || value === undefined ? fallback : String(value).replace('%', '');
	};
	return {
		layer_height: def('layer_height', '0.2'),
		sparse_infill_density: def('sparse_infill_density', '15'),
		wall_loops: def('wall_loops', '2'),
		sparse_infill_pattern: def('sparse_infill_pattern', 'grid'),
		curr_bed_type: def('curr_bed_type', 'Cool Plate'),
		enable_support: def('enable_support', '0'),
		support_type: def('support_type', 'normal(auto)'),
		support_buildplate_only: def('support_on_build_plate_only', '0'),
		// Matches OrcaSlicer's own baseline default (false) -- App.tsx turns
		// this on automatically once a multi-slot printer is selected.
		enable_prime_tower: def('enable_prime_tower', '0'),
		seam_position: '',
		brim_type: '',
	};
}
