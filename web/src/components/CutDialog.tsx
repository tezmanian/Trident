import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { checkCut } from '../api';
import { type Axis, cutPlane, halfSizes, lengthAlong, longestAxis, type Size } from '../cutPlane';
import { buildCutScene, type CutObject, type CutSceneApi, type CutView, HALF_COLOURS } from '../cutScene';
import type { BedSize } from '../dimensions';
import type { CutCheck, CutRequest } from '../types';
import AxisSlider from './AxisSlider';
import { Overlaps } from './SplitDialog';

interface CutDialogProps {
	modelId: string;
	file: File;
	bedSize: BedSize;
	// The objects that can be chosen, by index: those on the plate being worked on. None for a file that is one mesh, such as an STL.
	objects: number[];
	// Start from this cut instead of one through the middle.
	initial: CutRequest | null;
	onClose: () => void;
	// Resolves to the pairs of objects that may overlap afterwards.
	onCut: (cut: CutRequest) => Promise<[string, string][]>;
}

type Keep = CutRequest['keep'];
const AXES: { axis: Axis; label: string; from: string }[] = [
	{ axis: 'z', label: 'Height', from: 'mm from the plate' },
	{ axis: 'x', label: 'Left to right', from: 'mm from the left' },
	{ axis: 'y', label: 'Front to back', from: 'mm from the front' },
];
const KEEPS: { keep: Keep; label: string }[] = [
	{ keep: 'both', label: 'Both halves' },
	{ keep: 'first', label: 'First only' },
	{ keep: 'second', label: 'Second only' },
];
const HALVES = ['First half', 'Second half'];
const MAX_TILT = 60;
const STEP_MM = 0.5;
// What is left of the object at the least.
const EDGE_MM = 0.1;

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);
const round = (v: number, places: number) => Math.round(v * 10 ** places) / 10 ** places;
const messageOf = (err: unknown) => (err as Error).message.replace(/^\d{3}\s+/, '');

// How the cut is set. Each direction keeps a place of its own; one that was not set is the middle.
interface Setting {
	axis: Axis | null;
	at: Partial<Record<Axis, number>>;
	tilt: number;
	keep: Keep;
	layFlat: boolean;
}
const startOf = (cut: CutRequest | null): Setting =>
	cut
		? { axis: cut.axis, at: { [cut.axis]: cut.at_mm }, tilt: cut.tilt_deg, keep: cut.keep, layFlat: cut.lay_flat }
		: { axis: null, at: {}, tilt: 0, keep: 'both', layFlat: false };

/** Where to cut an object in two: a preview with a plane that can be dragged, and the same as numbers. */
export default function CutDialog({ modelId, file, bedSize, objects, initial, onClose, onCut }: CutDialogProps) {
	// Cutting swaps the loaded model for the new one while this is open: what is shown stays about the first.
	const [of] = useState({ modelId, file, objects });
	const [chosen, setChosen] = useState(initial?.object ?? of.objects[0] ?? 0);
	const [setting, setSetting] = useState(() => startOf(initial));
	const { checks, error: checkError } = useChecks(of.modelId);
	const { containerRef, object, loadError, showCut } = useCutScene(of.file, bedSize, chosen, (axis, at) => place(axis, at));
	const { busy, error, overlaps, cut } = useCutting(onCut, onClose);

	const place = (axis: Axis, at: number) => setSetting((s) => ({ ...s, at: { ...s.at, [axis]: at } }));
	const check = checks?.find((c) => c.index === chosen);
	const view = useMemo(() => (object && check && !check.reason ? viewOf(object, setting) : null), [object, check, setting]);
	useEffect(() => showCut(view), [view, showCut]);
	const sizes = useMemo(
		() => (object && view ? halfSizes(object.corners, view.plane, setting.layFlat) : null),
		[object, view, setting.layFlat],
	);
	useEscape(busy || overlaps.length > 0 ? null : onClose);

	if (overlaps.length > 0) return <Overlaps title="Cut done" pairs={overlaps} onClose={onClose} />;
	const choose = (index: number) => {
		setChosen(index);
		setSetting((s) => ({ ...s, axis: null, at: {} }));
	};
	const start = () =>
		view && cut({ object: chosen, axis: view.axis, at_mm: view.at, tilt_deg: setting.tilt, keep: setting.keep, lay_flat: setting.layFlat });
	const problem = error ?? checkError;

	return (
		<div className="object-picker cut-dialog" role="dialog" aria-modal="true" aria-labelledby="cut-title">
			<div className="cut-scene rm-scene">
				<div ref={containerRef} className="rm-canvas" />
				<SceneNote loadError={loadError} waiting={!checkError && !(object && checks)} />
			</div>
			<div className="cut-side">
				<div className="cut-side-scroll">
					<div>
						<h2 id="cut-title">Cut {check?.name ?? ''}</h2>
						<p className="auth-hint">One straight cut through the whole object. The uploaded file is kept.</p>
					</div>
					{checks && of.objects.length > 1 && (
						<ObjectChoice checks={checks.filter((c) => of.objects.includes(c.index))} chosen={chosen} disabled={busy} onChoose={choose} />
					)}
					{check?.reason && <Refused reason={check.reason} />}
					{view && object && sizes && (
						<CutControls
							object={object}
							view={view}
							setting={setting}
							sizes={sizes}
							bedSize={bedSize}
							disabled={busy}
							onChange={setSetting}
						/>
					)}
					{problem && <p className="banner-error">{problem}</p>}
				</div>
				<div className="confirm-actions">
					<button type="button" className="preview-button" onClick={onClose} disabled={busy}>
						Cancel
					</button>
					{view && (
						<button type="button" onClick={start} disabled={busy || !sizes?.every(Boolean)}>
							{busy ? 'Cutting…' : 'Cut'}
						</button>
					)}
				</div>
			</div>
		</div>
	);
}

// What covers the preview until there is something to see.
function SceneNote({ loadError, waiting }: { loadError: string | null; waiting: boolean }) {
	if (loadError) return <div className="rm-overlay rm-error">This file can&rsquo;t be shown here ({loadError}).</div>;
	if (!waiting) return null;
	return (
		<div className="rm-overlay" role="status">
			Loading the model…
		</div>
	);
}

// The cut a setting means for this object.
function viewOf({ box }: CutObject, { axis: chosen, at, tilt, keep }: Setting): CutView {
	const axis = chosen ?? longestAxis(box);
	const length = lengthAlong(box, axis);
	const place = clamp(at[axis] ?? round(length / 2, 2), EDGE_MM, Math.max(length - EDGE_MM, EDGE_MM));
	return { plane: cutPlane(box, axis, place, tilt), axis, at: round(place, 2), keepFirst: keep !== 'second', keepSecond: keep !== 'first' };
}

function useEscape(onEscape: (() => void) | null) {
	useEffect(() => {
		if (!onEscape) return;
		const pressed = (e: KeyboardEvent) => {
			if (e.key === 'Escape') onEscape();
		};
		window.addEventListener('keydown', pressed);
		return () => window.removeEventListener('keydown', pressed);
	}, [onEscape]);
}

function useChecks(modelId: string) {
	const [found, setFound] = useState<{ checks: CutCheck[] | null; error: string | null }>({ checks: null, error: null });
	useEffect(() => {
		let gone = false;
		checkCut(modelId)
			.then((checks) => !gone && setFound({ checks, error: null }))
			.catch((err) => !gone && setFound({ checks: null, error: messageOf(err) }));
		return () => {
			gone = true;
		};
	}, [modelId]);
	return found;
}

function useCutting(onCut: CutDialogProps['onCut'], onClose: () => void) {
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [overlaps, setOverlaps] = useState<[string, string][]>([]);
	const cut = (request: CutRequest) => {
		setBusy(true);
		setError(null);
		onCut(request)
			.then((pairs) => (pairs.length > 0 ? setOverlaps(pairs) : onClose()))
			.catch((err) => setError(messageOf(err)))
			.finally(() => setBusy(false));
	};
	return { busy, error, overlaps, cut };
}

// The preview, showing the chosen object of the file.
function useCutScene(file: File, bedSize: BedSize, chosen: number, onDrag: (axis: Axis, at: number) => void) {
	const containerRef = useRef<HTMLDivElement>(null);
	const apiRef = useRef<CutSceneApi | null>(null);
	const dragRef = useRef(onDrag);
	dragRef.current = onDrag;
	const [loaded, setLoaded] = useState(false);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [object, setObject] = useState<CutObject | null>(null);
	// The plate can come as a new object with the same numbers; the preview need not start over for that.
	const [bed] = useState(bedSize);

	useEffect(() => {
		if (!containerRef.current) return;
		const api = buildCutScene({
			container: containerRef.current,
			file,
			bed,
			onLoaded: () => setLoaded(true),
			onError: setLoadError,
			onDrag: (axis, at) => dragRef.current(axis, Math.max(Math.round(at / STEP_MM) * STEP_MM, EDGE_MM)),
		});
		apiRef.current = api;
		return () => {
			apiRef.current = null;
			setLoaded(false);
			setObject(null);
			api.dispose();
		};
	}, [file, bed]);
	useEffect(() => {
		if (loaded) setObject(apiRef.current?.showObject(chosen) ?? null);
	}, [loaded, chosen]);
	const showCut = useCallback((view: CutView | null) => apiRef.current?.setCut(view), []);
	return { containerRef, object, loadError, showCut };
}

function ObjectChoice(props: { checks: CutCheck[]; chosen: number; disabled: boolean; onChoose: (index: number) => void }) {
	const { checks, chosen, disabled, onChoose } = props;
	return (
		<div className="cut-objects" role="group" aria-label="Object to cut">
			{checks.map((c) => (
				<button
					key={c.index}
					type="button"
					className="preview-button"
					aria-pressed={c.index === chosen}
					disabled={disabled}
					onClick={() => onChoose(c.index)}
				>
					{c.name}
				</button>
			))}
		</div>
	);
}

function Refused({ reason }: { reason: string }) {
	return (
		<div className="cut-refused" role="alert">
			<strong>This model cannot be cut</strong>
			<p>
				{reason}.{reason.endsWith('would not be solid') && ' Repair the model and upload it again.'}
			</p>
		</div>
	);
}

interface ControlsProps {
	object: CutObject;
	view: CutView;
	setting: Setting;
	sizes: [Size | null, Size | null];
	bedSize: BedSize;
	disabled: boolean;
	onChange: (change: (was: Setting) => Setting) => void;
}

function CutControls({ object, view, setting, sizes, bedSize, disabled, onChange }: ControlsProps) {
	const { axis, at } = view;
	const length = lengthAlong(object.box, axis);
	const set = (patch: Partial<Setting>) => onChange((s) => ({ ...s, ...patch }));
	const setAt = (value: number | undefined) => onChange((s) => ({ ...s, at: { ...s.at, [axis]: value } }));
	const from = AXES.find((a) => a.axis === axis)?.from ?? 'mm';
	return (
		<>
			<Choice
				label="Direction"
				options={AXES.map((a) => [a.axis, a.label])}
				value={axis}
				disabled={disabled}
				onPick={(a) => set({ axis: a })}
			/>
			<NumberRow
				label="Place"
				unit={from}
				value={at}
				min={EDGE_MM}
				max={length - EDGE_MM}
				step={STEP_MM}
				disabled={disabled}
				onChange={setAt}
			/>
			<NumberRow
				label="Tilt"
				unit="degrees"
				value={setting.tilt}
				min={-MAX_TILT}
				max={MAX_TILT}
				step={1}
				disabled={disabled}
				onChange={(tilt) => set({ tilt })}
			/>
			<button
				type="button"
				className="preview-button cut-middle"
				disabled={disabled}
				onClick={() => {
					setAt(undefined);
					set({ tilt: 0 });
				}}
			>
				Straight through the middle
			</button>
			<Choice
				label="Keep"
				options={KEEPS.map((k) => [k.keep, k.label])}
				value={setting.keep}
				disabled={disabled}
				onPick={(keep) => set({ keep })}
			/>
			<label className="checkbox-label">
				<input type="checkbox" checked={setting.layFlat} disabled={disabled} onChange={(e) => set({ layFlat: e.target.checked })} />
				<span>Lay each half on its cut face</span>
			</label>
			<ul className="cut-halves">
				{HALVES.map((name, i) =>
					[view.keepFirst, view.keepSecond][i] ? (
						<Half key={name} name={name} colour={HALF_COLOURS[i]} size={sizes[i]} bed={bedSize} />
					) : null,
				)}
			</ul>
		</>
	);
}

function Choice<T extends string>(props: {
	label: string;
	options: [T, string][];
	value: T;
	disabled: boolean;
	onPick: (value: T) => void;
}) {
	const { label, options, value, disabled, onPick } = props;
	return (
		<div role="group" aria-label={label}>
			<div className="cut-label">{label}</div>
			<div className="cut-choice">
				{options.map(([option, text]) => (
					<button
						key={option}
						type="button"
						className="preview-button"
						aria-pressed={option === value}
						disabled={disabled}
						onClick={() => onPick(option)}
					>
						{text}
					</button>
				))}
			</div>
		</div>
	);
}

interface NumberRowProps {
	label: string;
	unit: string;
	value: number;
	min: number;
	max: number;
	step: number;
	disabled: boolean;
	onChange: (value: number) => void;
}

// A number with a slider under it.
function NumberRow({ label, unit, value, min, max, step, disabled, onChange }: NumberRowProps) {
	// What is being typed, which need not be a number yet.
	const [typed, setTyped] = useState<string | null>(null);
	const type = (text: string) => {
		setTyped(text);
		const number = Number(text.replace(',', '.'));
		if (text.trim() !== '' && Number.isFinite(number)) onChange(clamp(number, min, max));
	};
	return (
		<div>
			<div className="cut-number">
				<span className="cut-label">{label}</span>
				<input
					type="text"
					inputMode="decimal"
					aria-label={label}
					value={typed ?? String(round(value, 2))}
					disabled={disabled}
					onChange={(e) => type(e.target.value)}
					onBlur={() => setTyped(null)}
				/>
				<span className="auth-hint">{unit}</span>
			</div>
			<AxisSlider
				ariaLabel={label}
				valueText={`${round(value, 2)} ${unit}`}
				value={value}
				min={min}
				max={max}
				step={step}
				disabled={disabled}
				onChange={(v) => onChange(clamp(v, min, max))}
			/>
		</div>
	);
}

function fits([w, d, h]: Size, bed: BedSize): boolean {
	const within = (a: number, b: number) => a <= bed.width && (bed.beltPrinterInfiniteY || b <= bed.depth);
	return (within(w, d) || within(d, w)) && (!bed.height || h <= bed.height);
}

function Half({ name, colour, size, bed }: { name: string; colour: string; size: Size | null; bed: BedSize }) {
	const isFitting = size !== null && fits(size, bed);
	return (
		<li>
			<span className="cut-swatch" style={{ background: colour }} aria-hidden="true" />
			<span>{name}</span>
			<span>{size ? `${size.map((v) => round(v, 1)).join(' × ')} mm` : 'Nothing on this side'}</span>
			{size && <small className={isFitting ? 'cut-fits' : 'field-error'}>{isFitting ? 'Fits the plate' : 'Larger than the plate'}</small>}
		</li>
	);
}
