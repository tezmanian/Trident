import { type ReactNode, useEffect, useState } from 'react';
import { getModelParts } from '../api';
import type { ObjectParts, PartInfo } from '../types';

interface SplitDialogProps {
	modelId: string;
	onClose: () => void;
	// Split these objects (by index). Resolves to the pairs that may overlap afterwards.
	onSplit: (objects: number[], setDown: boolean) => Promise<[string, string][]>;
}

const round1 = (v: number) => Math.round(v * 10) / 10;
const sizeOf = (p: PartInfo) => `${round1(p.width_mm)} × ${round1(p.depth_mm)} × ${round1(p.height_mm)} mm`;
const messageOf = (err: unknown) => (err as Error).message.replace(/^\d{3}\s+/, '');
// Pairs of overlapping objects named before "and N more".
const MAX_PAIRS = 5;

/** Shows the separate parts of the loaded model and makes an object of each, so they can be chosen and moved one by one. */
export default function SplitDialog({ modelId, onClose, onSplit }: SplitDialogProps) {
	// Splitting swaps the loaded model for the new one while this is open: what is shown stays about the first.
	const [ofModel] = useState(modelId);
	const { objects, error } = useParts(ofModel);
	const [overlaps, setOverlaps] = useState<[string, string][]>([]);

	if (overlaps.length > 0) return <Overlaps title="Split done" pairs={overlaps} onClose={onClose} />;
	if (objects?.some((o) => o.parts.length > 1)) {
		return (
			<Choice
				objects={objects}
				onClose={onClose}
				onSplit={onSplit}
				onDone={(pairs) => (pairs.length > 0 ? setOverlaps(pairs) : onClose())}
			/>
		);
	}
	return (
		<Frame title={objects ? 'Nothing to split' : 'Split into objects'} onEscape={onClose}>
			{objects && <p>This model has no parts that are apart from each other.</p>}
			{!objects && !error && <p role="status">Looking for separate parts…</p>}
			<KeptWhole objects={objects ?? []} />
			{error && <p className="banner-error">{error}</p>}
			<div className="confirm-actions">
				<button type="button" onClick={onClose}>
					Close
				</button>
			</div>
		</Frame>
	);
}

function Frame({ title, onEscape, children }: { title: string; onEscape: (() => void) | null; children: ReactNode }) {
	useEffect(() => {
		if (!onEscape) return;
		const pressed = (e: KeyboardEvent) => {
			if (e.key === 'Escape') onEscape();
		};
		window.addEventListener('keydown', pressed);
		return () => window.removeEventListener('keydown', pressed);
	}, [onEscape]);
	return (
		<div className="confirm-backdrop">
			<div className="confirm-dialog split-dialog" role="dialog" aria-modal="true" aria-labelledby="split-title">
				<h2 id="split-title">{title}</h2>
				{children}
			</div>
		</div>
	);
}

interface ChoiceProps extends Pick<SplitDialogProps, 'onClose' | 'onSplit'> {
	objects: ObjectParts[];
	onDone: (overlaps: [string, string][]) => void;
}

// What to split and whether to set floating parts down.
function Choice({ objects, onClose, onSplit, onDone }: ChoiceProps) {
	const [off, setOff] = useState<Set<number>>(new Set());
	const [setDown, setSetDown] = useState(true);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const splittable = objects.filter((o) => o.parts.length > 1);
	const several = splittable.length > 1;
	const chosen = splittable.filter((o) => !off.has(o.index));
	const count = chosen.reduce((n, o) => n + o.parts.length, 0);
	const floating = chosen.some((o) => o.parts.some((p) => p.above_plate_mm > 0));

	const split = () => {
		setBusy(true);
		setError(null);
		onSplit(
			chosen.map((o) => o.index),
			setDown,
		)
			.then(onDone)
			.catch((err) => {
				setError(messageOf(err));
				setBusy(false);
			});
	};
	const toggle = (index: number) => {
		const next = new Set(off);
		if (!next.delete(index)) next.add(index);
		setOff(next);
	};

	return (
		<Frame title={count > 0 ? `Split into ${count} objects` : 'Split into objects'} onEscape={busy ? null : onClose}>
			<p>These parts{several ? '' : ` of ${splittable[0].name}`} do not touch each other. The uploaded file is kept.</p>
			<div className="split-parts">
				{splittable.map((o) => (
					<Parts key={o.index} object={o} onToggle={several ? () => toggle(o.index) : undefined} on={!off.has(o.index)} />
				))}
			</div>
			<KeptWhole objects={objects} />
			{floating && (
				<label className="checkbox-label">
					<input type="checkbox" checked={setDown} onChange={(e) => setSetDown(e.target.checked)} />
					<span>Set floating parts down on the plate</span>
				</label>
			)}
			{error && <p className="banner-error">{error}</p>}
			<div className="confirm-actions">
				<button type="button" className="preview-button" onClick={onClose} disabled={busy}>
					Keep as one
				</button>
				<button type="button" onClick={split} disabled={busy || chosen.length === 0}>
					{busy ? 'Splitting…' : 'Split'}
				</button>
			</div>
		</Frame>
	);
}

function useParts(modelId: string) {
	const [found, setFound] = useState<{ objects: ObjectParts[] | null; error: string | null }>({ objects: null, error: null });
	useEffect(() => {
		let gone = false;
		getModelParts(modelId)
			.then((objects) => !gone && setFound({ objects, error: null }))
			.catch((err) => !gone && setFound({ objects: null, error: messageOf(err) }));
		return () => {
			gone = true;
		};
	}, [modelId]);
	return found;
}

// The parts of one object; with several objects to split, a tick box says whether this one is.
function Parts({ object, on, onToggle }: { object: ObjectParts; on: boolean; onToggle?: () => void }) {
	return (
		<>
			{onToggle && (
				<label className="checkbox-label">
					<input type="checkbox" checked={on} onChange={onToggle} />
					<span>
						Split {object.name} into {object.parts.length} objects
					</span>
				</label>
			)}
			{on && (
				<ul>
					{object.parts.map((p, i) => (
						// biome-ignore lint/suspicious/noArrayIndexKey: names can repeat and the list never changes
						<li key={i}>
							<span>{p.name}</span>
							<small>
								{sizeOf(p)}
								{p.above_plate_mm > 0 && `, ${round1(p.above_plate_mm)} mm above the plate`}
							</small>
						</li>
					))}
				</ul>
			)}
		</>
	);
}

function KeptWhole({ objects }: { objects: ObjectParts[] }) {
	return objects
		.filter((o) => o.reason)
		.map((o) => (
			<p key={o.index} className="split-note">
				{o.name} stays whole. {o.reason}.
			</p>
		));
}

/** After splitting or cutting: which objects may be in each other's way. */
export function Overlaps({ title, pairs, onClose }: { title: string; pairs: [string, string][]; onClose: () => void }) {
	const named = pairs.slice(0, MAX_PAIRS).map(([a, b]) => `${a} and ${b}`);
	const more = pairs.length - named.length;
	return (
		<Frame title={title} onEscape={onClose}>
			<p>Some of the objects may overlap. Check them in the preview, and move them apart with Rotate and move if they do:</p>
			<ul>
				{named.map((pair) => (
					<li key={pair}>{pair}</li>
				))}
				{more > 0 && <li>and {more} more</li>}
			</ul>
			<div className="confirm-actions">
				<button type="button" onClick={onClose}>
					Done
				</button>
			</div>
		</Frame>
	);
}
