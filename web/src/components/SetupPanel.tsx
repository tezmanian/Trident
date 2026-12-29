import type { AppCtx } from '../hooks/useAppController';
import type { SetupWindowName } from '../hooks/useArea';
import { resinDisplayName } from '../resinSettings';
import { shortProfileName } from '../settingValues';
import Icon from './Icon';
import NozzleAssignment from './NozzleAssignment';
import ObjectsPanel from './ObjectsPanel';
import QuickSettings from './QuickSettings';
import ResinSettings from './ResinSettings';
import SliceFoot from './SliceFoot';
import Tabs from './Tabs';
import TechnologyToggle from './TechnologyToggle';

// How to print what is on the plate: one line each for printer, material and quality, the objects, the common settings, and Slice.
export default function SetupPanel({ c }: { c: AppCtx }) {
	const { resin } = c;
	const isResin = resin.technology === 'resin';
	return (
		<aside className="side" aria-label="Print setup">
			<div className="side-scroll">
				<TechnologyToggle technology={resin.technology} onChange={c.switchTechnology} />
				{isResin ? <ResinLines c={c} /> : <FilamentLines c={c} />}
				<ObjectsPanel c={c} />
				{isResin ? <ResinSettings r={resin} /> : <FilamentSettings c={c} />}
			</div>
			<SliceFoot c={c} />
		</aside>
	);
}

function PresetLine({
	c,
	name,
	window,
	value,
	title,
	colours = [],
}: {
	c: AppCtx;
	name: string;
	window: SetupWindowName;
	value: string;
	title?: string;
	colours?: string[];
}) {
	return (
		<button type="button" className="preset-line" data-line={name} title={title} onClick={() => c.openSetup(window)}>
			<span>{name}</span>{' '}
			<span className="preset-value">
				{colours.map((colour, i) => (
					// biome-ignore lint/suspicious/noArrayIndexKey: a fixed, position-ordered list that is never reordered
					<span key={i} className="colour-dot" style={{ background: colour }} />
				))}
				<span>{value}</span>
			</span>
			<Icon name="down" />
		</button>
	);
}

function materialText(c: AppCtx): string {
	const { selectedMaterial, filamentSlots, mixes } = c;
	if (selectedMaterial) return selectedMaterial.name;
	const names = [...new Set(filamentSlots.map((s) => shortProfileName(s.profile)).filter(Boolean))];
	if (names.length === 0) return 'Choose a material';
	return [...names, ...(mixes.length > 0 ? [`${mixes.length} mixed`] : [])].join(', ');
}

function FilamentLines({ c }: { c: AppCtx }) {
	const { selectedPrinter, printerName, processName, quickSettings, filamentSlots, selectedSettingsProfile } = c;
	const process = selectedSettingsProfile?.name ?? shortProfileName(processName);
	return (
		<div className="preset-lines">
			<PresetLine
				c={c}
				name="Printer"
				window="printer"
				value={selectedPrinter?.name ?? (printerName || 'Choose a printer')}
				title={printerName}
			/>
			<PresetLine
				c={c}
				name="Material"
				window="material"
				value={materialText(c)}
				title={filamentSlots.map((s) => s.profile).join('\n')}
				colours={filamentSlots.some((s) => s.profile) ? filamentSlots.map((s) => s.color) : []}
			/>
			<PresetLine
				c={c}
				name="Quality"
				window="quality"
				value={process ? `${quickSettings.layer_height} mm, ${process}` : 'Choose a printer first'}
				title={processName}
			/>
		</div>
	);
}

function ResinLines({ c }: { c: AppCtx }) {
	const { printer, resins, resinName } = c.resin;
	const resin = resins.find((r) => r.name === resinName);
	return (
		<div className="preset-lines">
			<PresetLine
				c={c}
				name="Printer"
				window="printer"
				value={c.selectedPrinter?.name ?? printer?.name ?? 'Choose a printer'}
				title={printer?.name}
			/>
			<PresetLine c={c} name="Resin" window="resin" value={resin ? resinDisplayName(resin) : 'Choose a resin'} title={resinName} />
		</div>
	);
}

function FilamentSettings({ c }: { c: AppCtx }) {
	const { schema, quickSettings, handleQuickSettingsChange, bedSize, allowedBedTypes, changedSettingKeys } = c;
	const shared = {
		schema,
		values: quickSettings,
		onChange: handleQuickSettingsChange,
		isBelt: bedSize?.beltPrinterInfiniteY === true,
		allowedBedTypes,
	};
	const changed = changedSettingKeys.length;
	return (
		<>
			<NozzleAssignment c={c} />
			<Tabs
				label="Common settings"
				tabs={[
					{ name: 'Quality', content: <QuickSettings group="quality" {...shared} /> },
					{ name: 'Strength', content: <QuickSettings group="strength" {...shared} /> },
					{ name: 'Support', content: <QuickSettings group="support" {...shared} /> },
				]}
			/>
			<button type="button" className="preview-button wide-button" onClick={() => c.goTo('all-settings')}>
				All settings{changed > 0 ? ` (${changed} changed)` : ''}
			</button>
		</>
	);
}
