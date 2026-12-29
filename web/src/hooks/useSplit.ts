import { useCallback, useState } from 'react';
import { downloadModelFile, getModelPlates, splitModel } from '../api';
import { defaultPlacement } from '../dimensions';
import type { AppState, MainAppProps } from './useAppState';
import type { useModelUpload } from './useModelUpload';

// Splitting a model into its separate parts (SplitDialog): the server writes a new model, which takes the loaded one's place.
export function useSplit(c: AppState & Pick<MainAppProps, never> & ReturnType<typeof useModelUpload>) {
	const {
		modelId,
		file,
		bedSize,
		quickSettings,
		plateIndex,
		applyInspection,
		setPlateIndex,
		setFile,
		setModelId,
		setViewMode,
		setPlacement,
	} = c;
	const [splitOpen, setSplitOpen] = useState(false);
	const supportEnabled = quickSettings.enable_support === '1';

	// Returns the pairs of objects that may overlap.
	const handleSplit = useCallback(
		async (objects: number[], setDown: boolean): Promise<[string, string][]> => {
			if (!modelId) return [];
			const res = await splitModel(modelId, objects, setDown);
			const [downloaded, inspection] = await Promise.all([downloadModelFile(res.model_id), getModelPlates(res.model_id)]);
			applyInspection(inspection);
			// applyInspection goes back to the first plate; the user is still working on this one.
			if (plateIndex !== null && inspection.plates.some((p) => p.index === plateIndex)) setPlateIndex(plateIndex);
			// The parts together cover what the model covered, so a chosen position still holds. Without one the slicer puts a
			// lone mesh in the middle, but keeps the objects of a 3mf where the file has them.
			if (bedSize && !file?.name.toLowerCase().endsWith('.3mf')) setPlacement((was) => was ?? defaultPlacement(bedSize, supportEnabled));
			setFile(downloaded);
			setModelId(res.model_id);
			setViewMode('model');
			return res.overlapping;
		},
		[modelId, file, bedSize, supportEnabled, plateIndex, applyInspection, setPlateIndex, setFile, setModelId, setViewMode, setPlacement],
	);
	return { splitOpen, setSplitOpen, handleSplit };
}
