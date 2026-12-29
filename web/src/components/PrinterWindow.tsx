import { deleteImportedProfile, listPrinters } from '../api';
import type { AppCtx } from '../hooks/useAppController';
import PrinterSelect from './PrinterSelect';
import ResinPrinterSection from './ResinPrinterSection';
import SavedPrinters from './SavedPrinters';

// Whether the current setup can be saved as a printer: a resin printer is enough in resin mode, a filament one needs its profiles.
function canSaveCurrent(c: AppCtx): boolean {
	if (c.resin.technology === 'resin') return Boolean(c.resin.printerName);
	return Boolean(c.vendor && c.printerName && c.processName && c.filamentSlotsFilled);
}

// The Printer window: the printers you saved, and the catalog to choose another from.
export default function PrinterWindow({ c }: { c: AppCtx }) {
	const { resin } = c;
	return (
		<>
			<SavedPrinters
				printers={c.printers}
				selectedPrinterId={c.selectedPrinterId}
				onSelectPrinter={c.applySavedPrinter}
				canSaveCurrent={canSaveCurrent(c)}
				onSavePrinter={c.handleSavePrinter}
				onUpdatePrinter={c.handleUpdatePrinter}
				onDeletePrinter={c.handleDeletePrinter}
				onPrintersAdded={() => {
					listPrinters()
						.then(c.setPrinters)
						.catch(() => undefined);
				}}
				technology={resin.technology}
			/>
			{resin.technology === 'resin' ? <ResinPrinterSection r={resin} /> : <FilamentPrinter c={c} />}
		</>
	);
}

function FilamentPrinter({ c }: { c: AppCtx }) {
	const { vendor, printerName, handleVendorChange, refreshProfiles } = c;
	const deleteImported = () => {
		if (!printerName) return;
		deleteImportedProfile('machine', printerName)
			.then(() => {
				handleVendorChange(vendor);
				refreshProfiles();
			})
			.catch((err: Error) => alert(`Failed to delete the imported printer: ${err.message}`));
	};
	return (
		<PrinterSelect
			profiles={c.profiles}
			vendor={vendor}
			printerName={printerName}
			onVendorChange={handleVendorChange}
			onPrinterChange={c.handlePrinterChange}
			onImportClick={() => c.setImportOpen(true)}
			onExportClick={() => c.setExportOpen(true)}
			onNewPrinter={() => c.setPrinterDialog({ mode: 'create' })}
			onEditPrinter={() => c.setPrinterDialog({ mode: 'edit' })}
			onDeleteImportedPrinter={deleteImported}
		/>
	);
}
