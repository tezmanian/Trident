import type { ReactNode } from 'react';
import type { ResinState } from '../hooks/useResin';
import {
	PAD_MODES,
	type PadMode,
	RESIN_LAYER_HEIGHTS,
	RESIN_VALUE_FIELDS,
	SUPPORT_LEVELS,
	type SupportLevel,
	startingPointHint,
} from '../resinSettings';
import Tabs from './Tabs';

// The settings of a resin print: how the part stands on the plate, and the exposure values of the resin.
export default function ResinSettings({ r }: { r: ResinState }) {
	return (
		<Tabs
			label="Resin settings"
			tabs={[
				{ name: 'Print', content: <PrintValues r={r} /> },
				{ name: 'Resin values', content: <ResinValues r={r} /> },
			]}
		/>
	);
}

function ResinField({ label, id, children }: { label: string; id: string; children: ReactNode }) {
	return (
		<div className="field-row">
			<label htmlFor={id}>{label}</label>
			{children}
		</div>
	);
}

function ResinValues({ r }: { r: ResinState }) {
	const { resins, resinName, choice, values, setValues } = r;
	if (!resins.some((x) => x.name === resinName)) return <p className="job-hint">Choose a resin first.</p>;
	return RESIN_VALUE_FIELDS.map(({ key, label, unit }) => (
		<ResinField key={key} label={label} id={`resin-${key}`}>
			<span className="with-unit">
				<input
					id={`resin-${key}`}
					type="number"
					min="0"
					step="any"
					value={values[key]}
					placeholder={startingPointHint(choice, key, unit)}
					onChange={(e) => setValues({ ...values, [key]: e.target.value })}
				/>
				<span className="resin-unit">{unit}</span>
			</span>
		</ResinField>
	));
}

// Offered when the model came with support points placed by hand (in Holecraft): print with those, or let the slicer place its own.
function HandPlacedSupports({ r }: { r: ResinState }) {
	const { count, use, setUse } = r.handPlaced;
	if (!count || r.process.supports === 'none') return null;
	const label = `Use the ${count} support ${count === 1 ? 'point' : 'points'} placed in Holecraft`;
	return (
		<label className="checkbox-label">
			<input type="checkbox" checked={use} onChange={(e) => setUse(e.target.checked)} /> {label}
		</label>
	);
}

function PrintValues({ r }: { r: ResinState }) {
	const { process, setProcess } = r;
	return (
		<>
			<ResinField label="Layer height" id="resin-layer-height">
				<select
					id="resin-layer-height"
					value={process.layerHeight}
					onChange={(e) => setProcess({ ...process, layerHeight: e.target.value })}
				>
					{RESIN_LAYER_HEIGHTS.map((h) => (
						<option key={h} value={h}>
							{h} mm
						</option>
					))}
				</select>
			</ResinField>
			<ResinField label="Supports" id="resin-supports">
				<select
					id="resin-supports"
					value={process.supports}
					onChange={(e) =>
						setProcess({
							...process,
							supports: e.target.value as SupportLevel,
						})
					}
				>
					{SUPPORT_LEVELS.map((s) => (
						<option key={s.value} value={s.value}>
							{s.label}
						</option>
					))}
				</select>
			</ResinField>
			<HandPlacedSupports r={r} />
			<ResinField label="Touchpoint size" id="resin-touchpoint-size">
				<input
					id="resin-touchpoint-size"
					type="number"
					min="0.1"
					step="0.05"
					value={process.touchpoint}
					disabled={process.supports === 'none'}
					onChange={(e) => setProcess({ ...process, touchpoint: e.target.value })}
				/>
			</ResinField>
			<ResinField label="Pad" id="resin-pad">
				<select id="resin-pad" value={process.pad} onChange={(e) => setProcess({ ...process, pad: e.target.value as PadMode })}>
					{PAD_MODES.map((p) => (
						<option key={p.value} value={p.value}>
							{p.label}
						</option>
					))}
				</select>
			</ResinField>
			<label className="resin-check">
				<input type="checkbox" checked={process.hollow} onChange={(e) => setProcess({ ...process, hollow: e.target.checked })} />
				Hollow the model, wall thickness
				<input
					type="number"
					min="0.5"
					step="0.1"
					aria-label="Wall thickness"
					value={process.wallThickness}
					disabled={!process.hollow}
					onChange={(e) => setProcess({ ...process, wallThickness: e.target.value })}
				/>
				mm
			</label>
			<label className="resin-check">
				<input
					type="checkbox"
					checked={process.fillCavities && !process.hollow}
					disabled={process.hollow}
					onChange={(e) => setProcess({ ...process, fillCavities: e.target.checked })}
				/>
				Fill closed cavities
			</label>
			<p className="job-hint">
				Fills cavities no resin can flow into, which suck on the film as a layer peels (cupping). Cavities under 25 mm² stay. Not used while
				hollowing.
			</p>
			<p className="job-hint">Exposure and lift come from the resin; change them under Resin values for this slice only.</p>
		</>
	);
}
