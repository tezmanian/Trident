import { useState } from 'react';
import { gcodeDownloadUrl } from '../api';
import { filamentGramsOf } from '../appHelpers';
import type { AppCtx } from '../hooks/useAppController';
import { formatDuration } from '../resinSettings';
import { shortProfileName } from '../settingValues';
import type { JobRecord } from '../types';
import GcodeViewer from './GcodeViewer';
import JobHistory from './JobHistory';
import ResinPreview from './ResinPreview';
import ResultList from './ResultList';
import SendToPrinterControl from './SendToPrinterControl';

// Preview: the sliced print layer by layer, and in the same place what it needs and sending or downloading it.
export default function PreviewArea({ c }: { c: AppCtx }) {
	return c.resin.technology === 'resin' ? <ResinPreview c={c} /> : <GcodePreview c={c} />;
}

function titleOf(c: AppCtx, job: JobRecord | null): string {
	if (job && job.id === c.currentJob?.id && c.file) return `${c.file.name.replace(/\.[^.]+$/, '')}.gcode`;
	return job ? `Print of ${new Date(job.created_at).toLocaleString()}` : 'Sliced print';
}

function GcodePreview({ c }: { c: AppCtx }) {
	const { viewedJob, viewedJobId, viewedJobBeltTransform } = c;
	// How long the print takes is in the G-code itself, so it is known once the viewer has read it.
	const [read, setRead] = useState<{ jobId: string; minutes: number | null } | null>(null);
	return (
		<>
			{viewedJobId ? (
				<GcodeViewer
					jobId={viewedJobId}
					title={titleOf(c, viewedJob)}
					beltTransform={viewedJobBeltTransform}
					onRead={(minutes) => setRead({ jobId: viewedJobId, minutes })}
				/>
			) : (
				<NothingSliced onPrepare={() => c.goTo('prepare')} />
			)}
			<aside className="side" aria-label="Result">
				<div className="side-scroll">
					{viewedJob && <Result job={viewedJob} minutes={read?.jobId === viewedJob.id ? read.minutes : null} />}
					{viewedJobId && <Send c={c} jobId={viewedJobId} />}
					<JobHistory c={c} />
				</div>
				{viewedJobId && (
					<div className="side-foot">
						<a className={`download-button${c.selectedPrinter?.print_host ? '' : ' main'}`} href={gcodeDownloadUrl(viewedJobId)} download>
							Download G-code
						</a>
					</div>
				)}
			</aside>
		</>
	);
}

export function NothingSliced({ onPrepare }: { onPrepare: () => void }) {
	return (
		<section className="plate" aria-label="Sliced print">
			<div className="empty">
				<h2>Nothing sliced yet</h2>
				<p>Slice what is on the plate and its layers appear here.</p>
				<button type="button" className="preview-button" onClick={onPrepare}>
					Go to Prepare
				</button>
			</div>
		</section>
	);
}

function Result({ job, minutes }: { job: JobRecord; minutes: number | null }) {
	const grams = filamentGramsOf(job);
	return (
		<ResultList
			rows={[
				['Print time', minutes === null ? null : formatDuration(minutes * 60)],
				['Filament', grams === null ? null : `${grams.toFixed(2)} g`],
				['Sliced for', job.printer_profile],
				['Quality', shortProfileName(job.process_profile)],
			]}
		/>
	);
}

function Send({ c, jobId }: { c: AppCtx; jobId: string }) {
	const { selectedPrinter, handleSendToPrinter } = c;
	if (selectedPrinter?.print_host) {
		return <SendToPrinterControl key={jobId} printer={selectedPrinter} jobId={jobId} onSend={handleSendToPrinter} />;
	}
	return (
		<section className="section">
			<h2>Printer</h2>
			<p className="job-hint">Save your printer with its connection to send prints to it from here.</p>
			<button type="button" className="preview-button" onClick={() => c.openSetup('printer')}>
				Connect a printer…
			</button>
		</section>
	);
}
