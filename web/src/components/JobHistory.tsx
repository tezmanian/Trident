import { gcodeDownloadUrl } from '../api';
import type { AppCtx } from '../hooks/useAppController';
import StatusBadge from './StatusBadge';

/** The prints sliced before, each to look at again, download or delete. */
export default function JobHistory({ c }: { c: AppCtx }) {
	const { history, viewedJobId, viewJobGcode, handleDeleteJob } = c;
	if (history.length === 0) return null;
	return (
		<details className="job-history" open={viewedJobId === null || undefined}>
			<summary>Job history ({history.length})</summary>
			<ul>
				{history.map((job) => (
					<li key={job.id} className={job.id === viewedJobId ? 'viewed' : undefined}>
						<StatusBadge status={job.status} />
						<span className="job-history-time" title={job.printer_profile}>
							{new Date(job.created_at).toLocaleString()}
						</span>
						{job.status === 'succeeded' && (
							<>
								<button type="button" className="link-button" onClick={() => viewJobGcode(job.id)}>
									Preview
								</button>
								<a href={gcodeDownloadUrl(job.id)} download>
									G-code
								</a>
							</>
						)}
						<button type="button" className="link-button danger-text job-delete" onClick={() => handleDeleteJob(job.id)}>
							Delete
						</button>
					</li>
				))}
			</ul>
		</details>
	);
}
