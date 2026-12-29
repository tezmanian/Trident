import { useEffect, useMemo, useState } from 'react';
import { getProfileDetail } from '../api';
import type { AppCtx } from '../hooks/useAppController';
import { settingText } from '../settingText';
import { defaultText, settingValue } from '../settingValues';
import type { SettingDef } from '../types';

const GROUPS: { name: string; keys: string[] }[] = [
	{ name: 'Quality', keys: ['layer_height', 'initial_layer_print_height', 'seam_position', 'ironing_type'] },
	{ name: 'Strength', keys: ['wall_loops', 'top_shell_layers', 'bottom_shell_layers', 'sparse_infill_density', 'sparse_infill_pattern'] },
	{ name: 'Support', keys: ['enable_support', 'support_type', 'support_threshold_angle', 'support_on_build_plate_only'] },
	{ name: 'Plate and extras', keys: ['curr_bed_type', 'brim_type', 'skirt_loops', 'enable_prime_tower'] },
];
// The slicer has hundreds of settings: too many to show at once.
const MOST_FOUND = 40;
const AS_IN_PROFILE = 'As in the profile';

// The values the chosen process profile gives itself. What it takes from the profile it is based on is not in there.
function useProfileValues(c: AppCtx): Record<string, unknown> {
	const { profiles, processName } = c;
	const vendor = profiles.find((p) => p.kind === 'process' && p.name === processName)?.vendor;
	const [values, setValues] = useState<Record<string, unknown>>({});
	useEffect(() => {
		let gone = false;
		setValues({});
		if (!vendor) return;
		getProfileDetail(vendor, 'process', processName)
			.then((detail) => !gone && setValues(detail.data))
			.catch(() => undefined);
		return () => {
			gone = true;
		};
	}, [vendor, processName]);
	return values;
}

function found(schema: SettingDef[], query: string): SettingDef[] {
	const q = query.trim().toLowerCase();
	return schema.filter((s) => s.key.includes(q) || s.label?.toLowerCase().includes(q)).slice(0, MOST_FOUND);
}

/** Every setting of the slicer: the common ones in groups, the rest by searching, and what was changed for this print in a list of its own. */
export default function AllSettingsPage({ c }: { c: AppCtx }) {
	const { schema, printSettings, changedSettingKeys } = c;
	const [query, setQuery] = useState('');
	const profile = useProfileValues(c);
	const defs = useMemo(() => new Map(schema.map((s) => [s.key, s])), [schema]);
	const results = useMemo(() => (query.trim() ? found(schema, query) : null), [schema, query]);

	const valueShown = (def: SettingDef) => {
		const own = settingValue(printSettings, def);
		const untouched = !(def.key in printSettings.advanced) && !(def.key in printSettings.quick);
		if (!untouched || def.key === 'support_on_build_plate_only') return own;
		return def.key in profile ? settingText(profile[def.key]) : '';
	};
	const row = (def: SettingDef) => (
		<SettingRow
			key={def.key}
			def={def}
			value={valueShown(def)}
			changed={changedSettingKeys.includes(def.key)}
			onChange={(v) => c.setSetting(def.key, v)}
			onReset={() => c.resetSetting(def.key)}
		/>
	);

	return (
		<div className="page">
			<div className="all-settings">
				<div className="all-settings-head">
					<button type="button" className="preview-button" onClick={() => c.goTo('prepare')}>
						Back to the plate
					</button>
					<h1>All settings</h1>
					<input
						type="search"
						aria-label="Search all settings"
						placeholder={`Search ${schema.length} settings, e.g. skirt or temperature`}
						value={query}
						onChange={(e) => setQuery(e.target.value)}
					/>
				</div>
				<div className="all-settings-groups">
					{results ? (
						<section className="card">
							<h2>Found</h2>
							{results.length === 0 && <p className="job-hint">No setting matches “{query}”.</p>}
							{results.map(row)}
							{results.length === MOST_FOUND && (
								<p className="job-hint">Only the first {MOST_FOUND} are shown. Type more to narrow them down.</p>
							)}
						</section>
					) : (
						GROUPS.map((group) => (
							<section key={group.name} className="card">
								<h2>{group.name}</h2>
								{group.keys
									.map((key) => defs.get(key))
									.filter((d) => d !== undefined)
									.map(row)}
							</section>
						))
					)}
				</div>
				<Changed c={c} defs={defs} profile={profile} />
			</div>
		</div>
	);
}

interface SettingRowProps {
	def: SettingDef;
	value: string;
	changed: boolean;
	onChange: (value: string) => void;
	onReset: () => void;
}

function SettingRow({ def, value, changed, onChange, onReset }: SettingRowProps) {
	const name = def.label ?? def.key;
	return (
		<div className="setting-row" data-setting={def.key}>
			<div title={def.description ?? undefined}>
				{name}
				<small>{def.key}</small>
			</div>
			<SettingInput def={def} name={`${name} (${def.key})`} value={value} onChange={onChange} />
			{changed && (
				<button type="button" className="link-button" aria-label={`Reset ${name}`} onClick={onReset}>
					Reset
				</button>
			)}
		</div>
	);
}

function choicesOf(def: SettingDef): [string, string][] | null {
	if (def.type === 'bool')
		return [
			['1', 'Yes'],
			['0', 'No'],
		];
	if (!def.enum_values?.length) return null;
	return def.enum_values.map((v, i) => [v, def.enum_labels?.[i] ?? v]);
}

function SettingInput({ def, name, value, onChange }: { def: SettingDef; name: string; value: string; onChange: (value: string) => void }) {
	const choices = choicesOf(def);
	if (!choices) {
		return <input type="text" aria-label={name} placeholder={AS_IN_PROFILE} value={value} onChange={(e) => onChange(e.target.value)} />;
	}
	const known = choices.some(([v]) => v === value);
	return (
		<select aria-label={name} value={value} onChange={(e) => onChange(e.target.value)}>
			{!known && <option value={value}>{value || AS_IN_PROFILE}</option>}
			{choices.map(([v, label]) => (
				<option key={v} value={v}>
					{label}
				</option>
			))}
		</select>
	);
}

function Changed({ c, defs, profile }: { c: AppCtx; defs: Map<string, SettingDef>; profile: Record<string, unknown> }) {
	const { changedSettingKeys, printSettings, startSettings } = c;
	const start = { quick: startSettings, advanced: {} };
	const before = (def: SettingDef) => {
		const own = settingValue(start, def);
		if (own !== defaultText(def) || !(def.key in profile)) return own;
		return settingText(profile[def.key]);
	};
	const readable = (def: SettingDef, value: string) => choicesOf(def)?.find(([v]) => v === value)?.[1] ?? (value || AS_IN_PROFILE);
	const slice = () => {
		c.goTo('prepare');
		c.handleSlice();
	};
	return (
		<section className="card changed-settings" aria-label="Changed for this print">
			<div className="section-head">
				<h2>Changed for this print</h2>
				{changedSettingKeys.length > 0 && (
					<button type="button" className="link-button" onClick={c.resetAllSettings}>
						Reset all
					</button>
				)}
			</div>
			{changedSettingKeys.length === 0 && <p className="job-hint">Nothing is changed. The print uses the profile as it is.</p>}
			<ul>
				{changedSettingKeys.map((key) => {
					const def = defs.get(key) ?? { key, type: 'string', label: null, description: null, enum_values: null, default: '' };
					return (
						<li key={key}>
							<span>
								{def.label ?? key}
								<small>before: {readable(def, before(def))}</small>
							</span>
							<strong>{readable(def, settingValue(printSettings, def))}</strong>
						</li>
					);
				})}
			</ul>
			<button type="button" className="preview-button" disabled={changedSettingKeys.length === 0} onClick={() => c.openSetup('quality')}>
				Save as my profile…
			</button>
			<button type="button" className="wide-button" disabled={!c.canSlice || c.slicing} onClick={slice}>
				{c.slicing ? 'Slicing…' : 'Slice plate'}
			</button>
		</section>
	);
}
