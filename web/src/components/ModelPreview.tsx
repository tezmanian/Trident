import type { AppCtx } from '../hooks/useAppController';
import Uploader from './Uploader';
import Viewer from './Viewer';

// "80.0 × 60.0 × 40.0 mm · 2 copies"
function summaryOf(c: AppCtx): string | undefined {
	const { dimensions, copies } = c;
	const parts: string[] = [];
	if (dimensions) parts.push(`${dimensions.x.toFixed(1)} × ${dimensions.y.toFixed(1)} × ${dimensions.z.toFixed(1)} mm`);
	if (copies > 1) parts.push(`${copies} copies`);
	return parts.join(' · ') || undefined;
}

function plateText(c: AppCtx): string {
	const { bedSize } = c;
	if (!bedSize) return 'No printer chosen yet';
	const size = [bedSize.width, bedSize.depth, bedSize.height].map((v) => Math.round(v));
	return bedSize.beltPrinterInfiniteY ? `Belt ${size[0]} mm wide, ${size[2]} mm high` : `Plate ${size.join(' × ')} mm`;
}

// The plate with the model on it, its name, and a line about both.
export default function ModelPreview({ c }: { c: AppCtx }) {
	const { meshReport, hasObjectChoice, copies, objects, showPositionPanel } = c;
	return (
		<Uploader
			onFileSelected={c.handleFileSelected}
			fileName={c.file?.name ?? null}
			uploadStatus={c.uploadStatus}
			meshNote={meshReport?.fixed.length ? 'auto-fixed' : meshReport?.warnings.length ? 'mesh not watertight' : null}
			summary={summaryOf(c)}
		>
			<div className="plate-stage">
				<Viewer
					ref={c.viewerRef}
					file={c.file}
					onDimensions={c.handleDimensions}
					bedSize={c.bedSize}
					colorTree={c.renderColorTree}
					supportEnabled={c.quickSettings.enable_support === '1'}
					excludedObjects={hasObjectChoice ? [...c.excludedObjects] : undefined}
					placement={showPositionPanel ? c.placement : null}
					shownObjects={c.shownObjects}
					rowShifts={copies === 1 ? (c.rowLayout?.shifts ?? null) : null}
					onObjectThumbnails={c.setObjectThumbs}
					chosenObject={hasObjectChoice ? objects[c.chosenObject]?.index : undefined}
				/>
			</div>
			<div className="plate-foot">
				<span>{plateText(c)}</span>
				<span>Drag to turn the view, scroll to zoom</span>
			</div>
		</Uploader>
	);
}
