import type { AppCtx } from '../hooks/useAppController';
import SplitDialog from './SplitDialog';

// The Split into objects button. Not for resin, where a model can carry hand-placed supports that belong to its one mesh.
export default function SplitSection({ c }: { c: AppCtx }) {
	if (!c.modelId || !c.plateInfo || c.resin.technology === 'resin') return null;
	return (
		<div className="field-group objects-button-row">
			<button type="button" className="link-button" onClick={() => c.setSplitOpen(true)}>
				Split into objects
			</button>
			{c.splitOpen && <SplitDialog modelId={c.modelId} onClose={() => c.setSplitOpen(false)} onSplit={c.handleSplit} />}
		</div>
	);
}
