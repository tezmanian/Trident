import type { AppCtx } from '../hooks/useAppController';
import ModelPreview from './ModelPreview';
import SetupPanel from './SetupPanel';
import ToolRail from './ToolRail';

// Prepare: the tools on the left, the plate in the middle and how to print it on the right.
export default function PrepareArea({ c }: { c: AppCtx }) {
	return (
		<>
			<ToolRail c={c} />
			<ModelPreview c={c} />
			<SetupPanel c={c} />
		</>
	);
}
