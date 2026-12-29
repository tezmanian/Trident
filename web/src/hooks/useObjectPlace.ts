import { useCallback, useEffect, useMemo, useState } from 'react';
import { defaultPlacement } from '../dimensions';
import { editsFor, placesOf } from '../objectPlaces';
import type { Placement } from '../types';
import type { AppState } from './useAppState';
import type { useModelOps } from './useModelOps';
import type { useObjectsView } from './useObjectsView';

/** The object chosen in the Objects list, where it is on the bed, and moving or turning it by a number typed there. */
export function useObjectPlace(c: AppState & ReturnType<typeof useObjectsView> & ReturnType<typeof useModelOps>) {
	const { objects, bedSize, placement, quickSettings, showPositionPanel, setPlacement, handleTransformModel, handleTransformObjects } = c;
	const [chosenObject, setChosenObject] = useState(0);
	const [placing, setPlacing] = useState(false);
	const count = objects.length;
	// biome-ignore lint/correctness/useExhaustiveDependencies: another number of objects is another set of them
	useEffect(() => setChosenObject(0), [count]);

	const target = useMemo(
		() => placement ?? (bedSize ? defaultPlacement(bedSize, quickSettings.enable_support === '1') : null),
		[placement, bedSize, quickSettings.enable_support],
	);
	const places = useMemo(() => (target && count > 1 ? placesOf(objects, target) : []), [objects, count, target]);
	// The place typed and shown, from the front left corner of the bed. Several plates are placed in the Rotate and move window only.
	const at = count > 1 ? places[chosenObject] : target;
	const chosenPlace = showPositionPanel && bedSize && at ? { x: at.x - bedSize.minX, y: at.y - bedSize.minY } : null;

	const changePlace = useCallback(
		(change: Partial<Placement> & { turn?: number }) => {
			if (!bedSize || !target) return;
			const onBed = { ...change };
			if (change.x !== undefined) onBed.x = change.x + bedSize.minX;
			if (change.y !== undefined) onBed.y = change.y + bedSize.minY;
			if (count <= 1 && change.turn === undefined) {
				setPlacement({ ...target, ...onBed });
				return;
			}
			setPlacing(true);
			const done =
				count > 1
					? handleTransformObjects(editsFor(objects, places, chosenObject, onBed), target)
					: handleTransformModel([{ op: 'rotate_z', degrees: change.turn ?? 0 }], target);
			void done.finally(() => setPlacing(false));
		},
		[bedSize, target, count, objects, places, chosenObject, setPlacement, handleTransformModel, handleTransformObjects],
	);
	return { chosenObject, setChosenObject, chosenPlace, changePlace, placing };
}
