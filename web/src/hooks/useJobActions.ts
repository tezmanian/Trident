import { useCallback } from 'react';
import { deleteJob, listJobs, sendToPrinter } from '../api';
import type { AppState, MainAppProps } from './useAppState';

export function useJobActions(c: AppState & Pick<MainAppProps, never>) {
	const { selectedPrinterId, setHistory, setCurrentJob, setViewedJobId } = c;

	const handleSendToPrinter = useCallback(
		(jobId: string, startPrint: boolean, useAms: boolean) => {
			if (!selectedPrinterId) return Promise.reject(new Error('No printer selected'));
			return sendToPrinter(selectedPrinterId, jobId, startPrint, useAms);
		},
		[selectedPrinterId],
	);

	const handleDeleteJob = useCallback(
		(jobId: string) => {
			deleteJob(jobId)
				.then(() => {
					listJobs()
						.then(setHistory)
						.catch(() => {});
					setCurrentJob((prev) => (prev?.id === jobId ? null : prev));
					setViewedJobId((prev) => (prev === jobId ? null : prev));
				})
				.catch((err: Error) => alert(`Failed to delete job: ${err.message}`));
		},
		[setCurrentJob, setHistory, setViewedJobId],
	);
	return { handleSendToPrinter, handleDeleteJob };
}
