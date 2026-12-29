import { useState } from 'react';
import type { AppCtx } from '../hooks/useAppController';
import type { ObjectInfo } from '../types';
import PlatePicker from './PlatePicker';

const round1 = (v: number) => Math.round(v * 10) / 10;
const sizeOf = (o: ObjectInfo) => [o.width_mm, o.depth_mm, o.height_mm].map((v) => Math.round(v)).join(' × ');

// The objects of the model: which are printed, which one is worked on, and where it is.
export default function ObjectsPanel({ c }: { c: AppCtx }) {
	const { modelId, file, hasObjectChoice, plateInfo, objects, keptObjects } = c;
	if (!modelId || !file) return null;
	return (
		<section className="section" aria-label="Objects">
			<div className="section-head">
				<h2>Objects</h2>
				{hasObjectChoice && (
					<button type="button" className="link-button" onClick={() => c.setObjectPickerOpen(true)}>
						{keptObjects.length} of {objects.length} selected
					</button>
				)}
			</div>
			{hasObjectChoice && <Rows c={c} />}
			<SelectionProblem c={c} />
			{c.showPlatePicker && plateInfo && <PlatePicker plates={plateInfo.plates} plateIndex={c.plateIndex} onChange={c.setPlateIndex} />}
			{c.chosenPlace && <Place c={c} place={c.chosenPlace} />}
			<Buttons c={c} />
		</section>
	);
}

function Rows({ c }: { c: AppCtx }) {
	const { objects, excludedObjects, setExcludedObjects, chosenObject, setChosenObject } = c;
	const toggle = (index: number) => {
		const next = new Set(excludedObjects);
		if (!next.delete(index)) next.add(index);
		setExcludedObjects(next);
	};
	return (
		<ul className="object-rows">
			{objects.map((o, i) => (
				<li key={o.index} className={`object-row${i === chosenObject ? ' chosen' : ''}`}>
					<input type="checkbox" aria-label={`Print ${o.name}`} checked={!excludedObjects.has(o.index)} onChange={() => toggle(o.index)} />
					<button type="button" aria-pressed={i === chosenObject} onClick={() => setChosenObject(i)}>
						<span title={o.name}>{o.name}</span>
						<small>{sizeOf(o)}</small>
					</button>
				</li>
			))}
		</ul>
	);
}

function SelectionProblem({ c }: { c: AppCtx }) {
	if (!c.hasObjectChoice) return null;
	if (c.keptObjects.length === 0) return <span className="field-error">Nothing selected to print</span>;
	return c.objectSelectionOk ? null : <span className="field-error">Every object on the chosen plate is left out</span>;
}

function Place({ c, place }: { c: AppCtx; place: { x: number; y: number } }) {
	const { changePlace, placing } = c;
	return (
		<div className="place-fields">
			<NumberField name="x" label="X, mm" value={place.x} disabled={placing} onChange={(x) => changePlace({ x })} />
			<NumberField name="y" label="Y, mm" value={place.y} disabled={placing} onChange={(y) => changePlace({ y })} />
			<NumberField name="turn" label="Turn by, °" value={0} disabled={placing} onChange={(turn) => changePlace({ turn })} />
		</div>
	);
}

interface NumberFieldProps {
	name: string;
	label: string;
	value: number;
	disabled: boolean;
	onChange: (value: number) => void;
}

// A number that counts once it is finished: with Enter, or when the field is left.
function NumberField({ name, label, value, disabled, onChange }: NumberFieldProps) {
	const [draft, setDraft] = useState<string | null>(null);
	const shown = round1(value);
	const finish = () => {
		const typed = draft === null || draft.trim() === '' ? shown : Number(draft);
		setDraft(null);
		if (Number.isFinite(typed) && typed !== shown) onChange(typed);
	};
	return (
		<label>
			{label}
			<input
				type="number"
				step="any"
				data-place={name}
				value={draft ?? String(shown)}
				disabled={disabled}
				onChange={(e) => setDraft(e.target.value)}
				onBlur={finish}
				onKeyDown={(e) => {
					if (e.key === 'Enter') finish();
				}}
			/>
		</label>
	);
}

function Buttons({ c }: { c: AppCtx }) {
	const { showRotateMove, showPositionPanel, placement, modelId, plateInfo, resin } = c;
	return (
		<div className="button-row">
			{showRotateMove && (
				<button type="button" className="preview-button" onClick={() => c.setRotateMoveOpen('3d')}>
					Rotate and move…
				</button>
			)}
			{showPositionPanel && placement && (
				<button type="button" className="preview-button" onClick={() => c.setPlacement(null)}>
					Reset position
				</button>
			)}
			{/* Not for resin, where a model can carry hand-placed supports that belong to its one mesh. */}
			{modelId && plateInfo && resin.technology !== 'resin' && (
				<button type="button" className="preview-button" onClick={() => c.setSplitOpen(true)}>
					Split into objects
				</button>
			)}
		</div>
	);
}
