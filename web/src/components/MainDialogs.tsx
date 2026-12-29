import { IMPORTED_VENDOR } from '../appHelpers';
import type { AppCtx } from '../hooks/useAppController';
import ExportDialog from './ExportDialog';
import MaterialDialog from './MaterialDialog';
import ObjectPicker from './ObjectPicker';
import PrinterDialog from './PrinterDialog';
import ProfileImportDialog from './ProfileImportDialog';
import RotateMoveDialog from './RotateMoveDialog';
import SplitDialog from './SplitDialog';

export default function MainDialogs({ c }: { c: AppCtx }) {
	const {
		importOpen,
		setImportOpen,
		refreshProfiles,
		exportOpen,
		setExportOpen,
		printerDialog,
		printerName,
		vendor,
		profiles,
		schema,
		setPrinterDialog,
		handlePrinterSaved,
		rotateMoveOpen,
		file,
		bedSize,
		showRotateMove,
		quickSettings,
		multiPlate,
		placement,
		objects,
		objectThumbs,
		plateIndex,
		positionBusy,
		setRotateMoveOpen,
		setPlacement,
		setViewMode,
		handleTransformModel,
		handleTransformObjects,
		runModelOp,
		materialDialog,
		setMaterialDialog,
		handleMaterialSaved,
	} = c;
	return (
		<>
			{importOpen && <ProfileImportDialog onClose={() => setImportOpen(false)} onChanged={refreshProfiles} />}
			{exportOpen && <ExportDialog onClose={() => setExportOpen(false)} />}
			{printerDialog && (
				<PrinterDialog
					mode={printerDialog.mode}
					current={
						printerDialog.mode === 'edit' || printerName
							? { vendor: printerDialog.mode === 'edit' ? IMPORTED_VENDOR : vendor, name: printerName }
							: null
					}
					profiles={profiles}
					schema={schema}
					onClose={() => setPrinterDialog(null)}
					onSaved={handlePrinterSaved}
				/>
			)}
			{rotateMoveOpen && file && bedSize && showRotateMove && (
				<RotateMoveDialog
					startView={rotateMoveOpen}
					file={file}
					bedSize={bedSize}
					supportEnabled={quickSettings.enable_support === '1'}
					placement={multiPlate ? null : placement}
					objectNames={objects.map((o) => o.name)}
					thumbnails={objectThumbs}
					plateObjects={multiPlate ? objects.filter((o) => o.plate === plateIndex).map((o) => o.index) : undefined}
					busyOp={positionBusy}
					onClose={() => setRotateMoveOpen(null)}
					onPlace={(p) => {
						setPlacement(p);
						setViewMode('model');
					}}
					onTransform={handleTransformModel}
					onTransformObjects={handleTransformObjects}
					onAutoOrient={() => runModelOp('orient')}
					onAutoArrange={() => runModelOp('arrange')}
				/>
			)}
			<ObjectsWindow c={c} />
			{c.splitOpen && c.modelId && <SplitDialog modelId={c.modelId} onClose={() => c.setSplitOpen(false)} onSplit={c.handleSplit} />}
			{materialDialog && (
				<MaterialDialog
					mode={materialDialog.mode}
					base={materialDialog.base}
					printerName={printerName}
					schema={schema}
					onClose={() => setMaterialDialog(null)}
					onSaved={(name) => handleMaterialSaved(materialDialog.slot, name)}
				/>
			)}
		</>
	);
}

// Which objects of a multi-object file to print, and how a belt printer lines them up.
function ObjectsWindow({ c }: { c: AppCtx }) {
	if (!c.objectPickerOpen || !c.hasObjectChoice) return null;
	return (
		<ObjectPicker
			objects={c.objects}
			thumbnails={c.objectThumbs}
			excluded={c.excludedObjects}
			onExcludedChange={c.setExcludedObjects}
			isBelt={c.isBeltPrinter}
			lineUp={c.beltLineUp}
			onLineUpChange={c.setBeltLineUp}
			order={c.beltOrder}
			onOrderChange={c.setBeltOrder}
			rowMode={c.beltRowMode}
			onRowModeChange={c.setBeltRowMode}
			plateNames={Object.fromEntries((c.plateInfo?.plates ?? []).map((p) => [p.index, p.name ?? `Plate ${p.index}`]))}
			gapMm={c.beltGapMm}
			onGapChange={c.setBeltGapMm}
			onClose={() => c.setObjectPickerOpen(false)}
		/>
	);
}
