import { useCallback, useState } from 'react';
import { cutModel } from '../api';
import type { CutRequest, Placement, ThreeMfInspection } from '../types';
import type { AppState, MainAppProps } from './useAppState';
import type { useSplit } from './useSplit';

// What was loaded before a cut, to go back to while its result is still the loaded model.
interface BeforeCut {
	madeId: string;
	cut: CutRequest;
	modelId: string;
	file: File;
	plateInfo: ThreeMfInspection | null;
	plateIndex: number | null;
	placement: Placement | null;
}

// Cutting an object in two (CutDialog): the server writes a new model, which takes the loaded one's place.
export function useCut(c: AppState & Pick<MainAppProps, never> & ReturnType<typeof useSplit>) {
	const { modelId, file, plateInfo, plateIndex, placement, takeOver } = c;
	const { setModelId, setFile, setPlateInfo, setPlateIndex, setPlacement, setViewMode } = c;
	const [cutOpen, setCutOpen] = useState(false);
	const [before, setBefore] = useState<BeforeCut | null>(null);
	// The cut the window starts from, when it was opened to change the last one.
	const [cutAgain, setCutAgain] = useState<CutRequest | null>(null);

	const openCut = useCallback(() => {
		setCutAgain(null);
		setCutOpen(true);
	}, []);

	// Returns the pairs of objects that may overlap.
	const handleCut = useCallback(
		async (cut: CutRequest): Promise<[string, string][]> => {
			if (!modelId || !file) return [];
			const res = await cutModel(modelId, cut);
			const overlapping = await takeOver(res);
			setBefore({ madeId: res.model_id, cut, modelId, file, plateInfo, plateIndex, placement });
			return overlapping;
		},
		[modelId, file, plateInfo, plateIndex, placement, takeOver],
	);

	const backToCut = useCallback(() => {
		if (!before) return;
		setFile(before.file);
		setModelId(before.modelId);
		setPlateInfo(before.plateInfo);
		setPlateIndex(before.plateIndex);
		setPlacement(before.placement);
		setViewMode('model');
		setBefore(null);
		setCutAgain(before.cut);
		setCutOpen(true);
	}, [before, setFile, setModelId, setPlateInfo, setPlateIndex, setPlacement, setViewMode]);

	const canGoBack = before !== null && before.madeId === modelId;
	return { cutOpen, setCutOpen, cutAgain, openCut, handleCut, backToCut: canGoBack ? backToCut : null };
}
