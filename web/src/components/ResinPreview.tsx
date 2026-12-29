import { archiveDownloadUrl, layerImageUrl } from '../api';
import type { AppCtx } from '../hooks/useAppController';
import type { ResinLayers } from '../hooks/useResinLayers';
import { formatCost, formatDuration, formatMl, resinCost } from '../resinSettings';
import type { JobRecord } from '../types';
import { NothingSliced } from './PreviewArea';
import ResultList from './ResultList';

function number(job: JobRecord, key: string): number | null {
	const v = job.result?.[key];
	return typeof v === 'number' ? v : null;
}

// Preview for resin: each layer as the printer will expose it (white is cured resin), with the result and the file beside it.
export default function ResinPreview({ c }: { c: AppCtx }) {
	const { job, layers, printer } = c.resin;
	if (job?.status !== 'succeeded') return <NothingSliced onPrepare={() => c.goTo('prepare')} />;
	const stem = (c.file?.name ?? '').replace(/\.[^.]+$/, '') || 'model';
	const archiveName = `${stem}${printer ? `.${printer.extension}` : ''}`;
	return (
		<>
			<section className="plate" aria-label="Sliced print">
				<div className="plate-head">
					<div className="plate-title">
						<h1 title={archiveName}>{archiveName}</h1>
						<p>{layerText(job, layers)}</p>
					</div>
				</div>
				<div className="plate-stage">
					<Layers job={job} layers={layers} />
				</div>
			</section>
			<aside className="side" aria-label="Result">
				<div className="side-scroll">
					<ResinResult job={job} />
					<PeelWarning layers={layers} />
					<CupWarning layers={layers} />
					<p className="note">Copy the file to the printer's USB stick. Sending over Wi-Fi isn't available for this printer.</p>
				</div>
				<div className="side-foot">
					<a className="download-button main" href={archiveDownloadUrl(job.id)} download>
						Download {archiveName}
					</a>
				</div>
			</aside>
		</>
	);
}

function layerText(job: JobRecord, { preview, index }: ResinLayers): string {
	if (preview.status !== 'ready') return 'Its layers';
	const height = number(job, 'layer_height_mm');
	const at = height === null ? '' : `, ${((index + 1) * height).toFixed(2)} mm`;
	return `Layer ${(index + 1).toLocaleString()} of ${(preview.layer_count ?? 0).toLocaleString()}${at}`;
}

function Layers({ job, layers }: { job: JobRecord; layers: ResinLayers }) {
	const { preview, index, setIndex, request } = layers;
	if (preview.status === 'none' || preview.status === 'failed') {
		return (
			<div className="empty">
				<button type="button" className="preview-button" onClick={request}>
					Preview layers
				</button>
				{preview.error && <div className="job-error">{preview.error}</div>}
			</div>
		);
	}
	if (preview.status === 'running') return <p className="empty">Preparing the layer preview…</p>;
	const count = preview.layer_count ?? 0;
	return (
		<>
			<div className="layer-picture">
				<img src={layerImageUrl(job.id, index)} alt={`Layer ${index + 1} as the printer will expose it`} />
			</div>
			<div className="layer-column">
				<span>{count.toLocaleString()}</span>
				<input
					type="range"
					aria-label="Layer"
					min={0}
					max={Math.max(0, count - 1)}
					value={index}
					onChange={(e) => setIndex(Number(e.target.value))}
				/>
				<span>1</span>
			</div>
		</>
	);
}

function ResinResult({ job }: { job: JobRecord }) {
	const layerCount = number(job, 'layer_count');
	const seconds = number(job, 'estimated_print_time_s');
	const ml = number(job, 'resin_used_ml');
	const points = number(job, 'support_point_count');
	const cost = resinCost(ml, job.setting_overrides);
	const rows: [string, string | null][] = [
		['Print time', seconds === null ? null : formatDuration(seconds)],
		['Layers', layerCount === null ? null : layerCount.toLocaleString()],
		['Resin', ml === null ? null : formatMl(ml)],
		['Support points', points ? points.toLocaleString() : null],
		['Cost', cost === null ? null : formatCost(cost)],
		['Sliced for', job.printer_profile],
	];
	return <ResultList rows={rows} />;
}

// The warning for a layer that will be hard to peel off the film, which jumps to that layer.
function PeelWarning({ layers }: { layers: ResinLayers }) {
	const { preview, setIndex } = layers;
	if (!preview.peel_warning || preview.peak_layer === null || preview.peak_area_cm2 === null) return null;
	const peak = preview.peak_layer;
	return (
		<div className="resin-warning">
			Layer {(peak + 1).toLocaleString()} has a large cross-section ({preview.peak_area_cm2.toFixed(1)} cm²): the peel force may be high.
			Consider tilting the model so its layers are smaller.{' '}
			<button type="button" className="link-button" onClick={() => setIndex(peak)}>
				Show the layer
			</button>
		</div>
	);
}

// The warning for a closed cavity, which seals against the film and sucks on it as the layer peels; it jumps to the worst layer.
function CupWarning({ layers }: { layers: ResinLayers }) {
	const { preview, setIndex } = layers;
	if (!preview.cup_warning || preview.cup_layer === null || preview.cup_area_cm2 === null) return null;
	const worst = preview.cup_layer;
	return (
		<div className="resin-warning">
			Layer {(worst + 1).toLocaleString()} has a closed cavity of {preview.cup_area_cm2.toFixed(1)} cm² that no resin can flow into
			(cupping): it can suck on the film and fail the print. Turn the model so the cavity opens sideways, add a vent hole, or turn off
			hollowing and turn on "Fill closed cavities".{' '}
			<button type="button" className="link-button" onClick={() => setIndex(worst)}>
				Show the layer
			</button>
		</div>
	);
}
