import { SCALE_UNSUPPORTED_MESSAGE } from '../dimensions';
import type { AppCtx } from '../hooks/useAppController';
import type { SetupWindowName } from '../hooks/useArea';
import CopiesControl from './CopiesControl';
import MaterialWindow from './MaterialWindow';
import PrinterWindow from './PrinterWindow';
import ProcessSelect from './ProcessSelect';
import ResinSection from './ResinSection';
import SavedProfilePicker from './SavedProfilePicker';
import ScaleControls from './ScaleControls';
import SetupWindow from './SetupWindow';

const TITLES: Record<SetupWindowName, string> = {
	printer: 'Printer',
	material: 'Material',
	quality: 'Quality',
	resin: 'Resin',
	scale: 'Scale',
	copies: 'Copies',
};

const CONTENTS: Record<SetupWindowName, (props: { c: AppCtx }) => React.ReactNode> = {
	printer: PrinterWindow,
	material: MaterialWindow,
	quality: QualityWindow,
	resin: ({ c }) => <ResinSection r={c.resin} />,
	scale: ScaleWindow,
	copies: CopiesWindow,
};

// The window behind the setup line or tool that was pressed.
export default function SetupWindows({ c }: { c: AppCtx }) {
	const { setupWindow, closeSetup } = c;
	if (!setupWindow) return null;
	const Content = CONTENTS[setupWindow];
	return (
		<SetupWindow title={TITLES[setupWindow]} onClose={closeSetup}>
			<Content c={c} />
		</SetupWindow>
	);
}

function QualityWindow({ c }: { c: AppCtx }) {
	return (
		<>
			<ProcessSelect profiles={c.profiles} vendor={c.vendor} processName={c.processName} onProcessChange={c.handleProcessChange} />
			{c.selectedPrinterId ? (
				<SavedProfilePicker
					label="settings profile"
					profiles={c.settingsProfiles}
					selectedId={c.selectedSettingsProfileId}
					onSelect={c.applySettingsProfile}
					onDeselect={c.handleDeselectSettingsProfile}
					onSave={c.handleSaveSettingsProfile}
					onUpdate={c.handleUpdateSettingsProfile}
					onRename={c.handleRenameSettingsProfile}
					onDuplicate={c.handleDuplicateSettingsProfile}
					onDelete={c.handleDeleteSettingsProfile}
				/>
			) : (
				<p className="job-hint">Your own settings profiles are kept with a saved printer: save the printer first.</p>
			)}
		</>
	);
}

function ScaleWindow({ c }: { c: AppCtx }) {
	if (!c.dimensions) return <p role="status">Loading the model…</p>;
	return (
		<ScaleControls
			dimensions={c.dimensions}
			onApply={c.handleApplyScale}
			applying={c.scaling}
			unsupportedReason={c.scalable ? undefined : SCALE_UNSUPPORTED_MESSAGE}
		/>
	);
}

function CopiesWindow({ c }: { c: AppCtx }) {
	const { keptObjects, beltGapMm, dimensions } = c;
	const rowLength = keptObjects.reduce((sum, o) => sum + o.depth_mm, 0) + beltGapMm * (keptObjects.length - 1);
	return (
		<CopiesControl
			copies={c.copies}
			onCopiesChange={c.setCopies}
			isBelt={c.isBeltPrinter}
			gapMm={beltGapMm}
			onGapChange={c.setBeltGapMm}
			copyLengthMm={keptObjects.length > 0 ? rowLength : (dimensions?.y ?? 0)}
		/>
	);
}
