import type { ResinState } from '../hooks/useResin';
import { uniqueVendors } from '../resinSettings';
import LabelledField from './LabelledField';
import MyPrinterControls from './MyPrinterControls';

// The resin printers of the catalog (and your own), with what is known of the chosen one.
export default function ResinPrinterSection({ r }: { r: ResinState }) {
	const { printers, printer, printerName, setPrinterName, catalogError } = r;
	const vendor = printer?.vendor ?? '';
	const models = printers.filter((p) => p.vendor === vendor);
	return (
		<div className="field-group">
			{catalogError && <div className="job-error">{catalogError}</div>}
			<LabelledField label="Printer vendor" id="resin-printer-vendor">
				<select
					id="resin-printer-vendor"
					value={vendor}
					onChange={(e) => setPrinterName(printers.find((p) => p.vendor === e.target.value)?.name ?? '')}
				>
					<option value="">Select a vendor</option>
					{uniqueVendors(printers).map((v) => (
						<option key={v} value={v}>
							{v}
						</option>
					))}
				</select>
			</LabelledField>
			<LabelledField label="Printer" id="resin-printer">
				<select id="resin-printer" value={printerName} disabled={!vendor} onChange={(e) => setPrinterName(e.target.value)}>
					<option value="">Select a printer</option>
					{models.map((p) => (
						<option key={p.name} value={p.name}>
							{p.model}
							{p.supported ? '' : ` (.${p.extension} not supported yet)`}
						</option>
					))}
				</select>
			</LabelledField>
			{printer && <PrinterFacts printer={printer} />}
			<MyPrinterControls r={r} />
		</div>
	);
}

function PrinterFacts({ printer }: { printer: NonNullable<ResinState['printer']> }) {
	const { pixels_x, pixels_y, display_width_mm, display_height_mm, pixel_size_mm, build_height_mm } = printer;
	return (
		<div className="resin-facts">
			{pixels_x && pixels_y && display_width_mm && display_height_mm && (
				<p>
					<strong>Screen</strong> {pixels_x} × {pixels_y} px over {display_width_mm} × {display_height_mm} mm
					{pixel_size_mm ? ` (${pixel_size_mm} mm per pixel)` : ''}
				</p>
			)}
			{build_height_mm && (
				<p>
					<strong>Build height</strong> {build_height_mm} mm
				</p>
			)}
			<p>
				<strong>Writes</strong> .{printer.extension} for the {printer.model}
				{printer.supported ? '' : ', which the slicer cannot write yet'}
			</p>
		</div>
	);
}
