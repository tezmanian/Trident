import type { AppCtx } from '../hooks/useAppController';

// The Cut button, and the way back to the last cut. Not for resin, where a model can carry hand-placed supports that belong to its one mesh.
export default function CutSection({ c }: { c: AppCtx }) {
	if (!c.modelId || !c.plateInfo || !c.bedSize || c.resin.technology === 'resin') return null;
	return (
		<div className="field-group objects-button-row">
			<button type="button" className="link-button" onClick={c.openCut}>
				Cut…
			</button>
			{c.backToCut && (
				<button type="button" className="link-button" onClick={c.backToCut}>
					Back to the cut
				</button>
			)}
		</div>
	);
}
