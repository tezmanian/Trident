import { defaultPlacement } from '../dimensions';
import type { AppCtx } from '../hooks/useAppController';
import Icon, { type IconName } from './Icon';

interface Tool {
	name: string;
	icon: IconName;
	// Why it cannot be used now, or null.
	blocked: string | null;
	run: () => void;
	filamentOnly?: boolean;
}

// Why the model cannot be turned or moved now, or null when it can.
function blockedTurn(c: AppCtx): string | null {
	if (!c.modelId) return 'Open a model first';
	if (!c.printerName) {
		return c.resin.technology === 'resin'
			? 'Choose a filament printer first: its plate is used to turn the model'
			: 'Choose a printer first';
	}
	if (c.beltRowActive) return 'The objects are lined up along the belt';
	if (c.copies > 1) return 'Go back to one copy first';
	return c.showRotateMove ? null : 'The model is still loading';
}

function layFlat(c: AppCtx) {
	const { bedSize, placement, quickSettings, objects } = c;
	// several objects are laid flat one by one, in the window
	if (!bedSize || objects.length > 1) c.setRotateMoveOpen('3d');
	else void c.handleTransformModel([{ op: 'lay_flat' }], placement ?? defaultPlacement(bedSize, quickSettings.enable_support === '1'));
}

function toolsOf(c: AppCtx): Tool[] {
	const noModel = c.modelId && c.plateInfo ? null : 'Open a model first';
	const turn = blockedTurn(c);
	const arrange = turn ?? (c.multiPlate ? 'A file with several plates is arranged already' : null);
	const copies = noModel ?? (c.printerName ? null : 'Choose a printer first');
	return [
		{ name: 'Move', icon: 'move', blocked: turn, run: () => c.setRotateMoveOpen('top') },
		{ name: 'Rotate', icon: 'rotate', blocked: turn, run: () => c.setRotateMoveOpen('3d') },
		{ name: 'Scale', icon: 'scale', blocked: c.dimensions ? null : noModel, run: () => c.openSetup('scale') },
		{ name: 'Lay flat', icon: 'flat', blocked: turn, run: () => layFlat(c) },
		{ name: 'Arrange', icon: 'arrange', blocked: arrange, run: () => c.runModelOp('arrange'), filamentOnly: true },
		{ name: 'Split', icon: 'split', blocked: noModel, run: () => c.setSplitOpen(true), filamentOnly: true },
		{ name: 'Copies', icon: 'copies', blocked: copies, run: () => c.openSetup('copies'), filamentOnly: true },
	];
}

export default function ToolRail({ c }: { c: AppCtx }) {
	const resin = c.resin.technology === 'resin';
	return (
		<div className="tool-rail" role="toolbar" aria-label="Tools" aria-orientation="vertical">
			{toolsOf(c)
				.filter((t) => !(resin && t.filamentOnly))
				.map((t) => (
					<button
						key={t.name}
						type="button"
						className={t.name === 'Copies' && c.copies > 1 ? 'on' : undefined}
						disabled={t.blocked !== null || c.positionBusy !== null}
						title={t.blocked ?? undefined}
						onClick={t.run}
					>
						<Icon name={t.icon} />
						{t.name}
					</button>
				))}
		</div>
	);
}
