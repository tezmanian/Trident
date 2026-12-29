import { ACTIVE_STATUSES } from '../appHelpers';
import type { AppCtx } from '../hooks/useAppController';
import type { JobRecord } from '../types';
import StatusBadge from './StatusBadge';

function JobProgress({ job }: { job: JobRecord }) {
	const percent = Math.min(100, Math.max(0, job.progress?.total_percent ?? job.progress?.plate_percent ?? 0));
	return (
		<div>
			<div className="job-progress" role="progressbar" aria-label="Slicing" aria-valuenow={Math.round(percent)}>
				<div className="job-progress-bar" style={{ width: `${percent}%` }} />
			</div>
			{job.progress?.message && <div className="job-progress-message">{job.progress.message}</div>}
		</div>
	);
}

function JobState({ job }: { job: JobRecord }) {
	return (
		<div role="status">
			{job.status !== 'succeeded' && <StatusBadge status={job.status} />}
			{ACTIVE_STATUSES.includes(job.status) && <JobProgress job={job} />}
			{job.status === 'failed' && <div className="job-error">{job.error ?? 'Slicing failed'}</div>}
		</div>
	);
}

/** The Slice button with what it is doing, at the bottom of the setup so that it is always there. */
export default function SliceFoot({ c }: { c: AppCtx }) {
	return c.resin.technology === 'resin' ? <ResinFoot c={c} /> : <FilamentFoot c={c} />;
}

function FilamentFoot({ c }: { c: AppCtx }) {
	const { canSlice, slicing, alreadySliced, currentJob, handleSlice } = c;
	return (
		<div className="side-foot">
			{currentJob && currentJob.status !== 'succeeded' && <JobState job={currentJob} />}
			{alreadySliced && !slicing && (
				<div className="job-hint">
					Nothing changed since the last slice.{' '}
					{currentJob?.status === 'succeeded' && (
						<button type="button" className="link-button" onClick={() => c.goTo('preview')}>
							Look at it
						</button>
					)}
				</div>
			)}
			<button className="slice-button" type="button" disabled={!canSlice || slicing} onClick={handleSlice}>
				{slicing ? 'Slicing…' : 'Slice'}
			</button>
		</div>
	);
}

function ResinFoot({ c }: { c: AppCtx }) {
	const { job, sliceError, canSlice, slice } = c.resin;
	const active = job !== null && ACTIVE_STATUSES.includes(job.status);
	return (
		<div className="side-foot">
			{job && job.status !== 'succeeded' && <JobState job={job} />}
			{sliceError && <div className="job-error">{sliceError}</div>}
			<button className="slice-button" type="button" disabled={!canSlice} onClick={slice}>
				{active ? 'Slicing…' : 'Slice'}
			</button>
		</div>
	);
}
