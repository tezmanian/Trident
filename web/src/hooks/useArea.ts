import { useCallback, useState } from 'react';
import type { JobRecord } from '../types';
import type { AppState } from './useAppState';
import type { ResinState } from './useResin';

/** What fills the screen: the plate (as Prepare or Preview), or a page over it. */
export type Area = 'prepare' | 'preview' | 'printers' | 'settings' | 'all-settings';
/** The windows the setup lines and the tools open. */
export type SetupWindowName = 'printer' | 'material' | 'quality' | 'resin' | 'scale' | 'copies';

// A resin print has layers of its own to look at, not G-code.
const sliced = (job: JobRecord | null) => job?.status === 'succeeded' && job.result?.resin_used_ml === undefined;

/** Which area is open, and which window over it. The plate stays as it is under a page, so its model is there when the page is left. */
export function useArea(c: AppState & { resin: ResinState }) {
	const { viewMode, setViewMode, viewedJobId, setViewedJobId, currentJob, history, resin } = c;
	const { technology, layers } = resin;
	const [page, setPage] = useState<Exclude<Area, 'prepare' | 'preview'> | null>(null);
	const [setupWindow, setSetupWindow] = useState<SetupWindowName | null>(null);

	const previewing = technology === 'resin' ? layers.open : viewMode === 'gcode';
	const plateArea: Area = previewing ? 'preview' : 'prepare';

	const setResinPreview = layers.setOpen;
	const goTo = useCallback(
		(area: Area) => {
			setSetupWindow(null);
			if (area !== 'prepare' && area !== 'preview') {
				setPage(area);
				return;
			}
			setPage(null);
			const preview = area === 'preview';
			if (technology === 'resin') {
				setResinPreview(preview);
				return;
			}
			// the last print that was sliced, unless another was being looked at
			const last = sliced(currentJob) ? currentJob : history.find(sliced);
			if (preview && !viewedJobId && last) setViewedJobId(last.id);
			setViewMode(preview ? 'gcode' : 'model');
		},
		[technology, setResinPreview, currentJob, history, viewedJobId, setViewedJobId, setViewMode],
	);

	const closeSetup = useCallback(() => setSetupWindow(null), []);

	return { area: page ?? plateArea, plateArea, goTo, setupWindow, openSetup: setSetupWindow, closeSetup };
}
