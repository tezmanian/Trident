import type { JobRecord } from '../types';

export default function StatusBadge({ status }: { status: JobRecord['status'] }) {
	return <span className={`status-badge status-${status}`}>{status}</span>;
}
