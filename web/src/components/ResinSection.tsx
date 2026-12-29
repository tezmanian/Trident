import type { ResinState } from '../hooks/useResin';
import { choiceNote, MY_RESINS, resinDisplayName, uniqueVendors } from '../resinSettings';
import LabelledField from './LabelledField';
import MyResinForm from './MyResinForm';
import ResinImport from './ResinImport';

// The resin of the print, and making or importing one of your own.
export default function ResinSection({ r }: { r: ResinState }) {
	const { resins, resinName, setResinName, printer, choice, choiceError, showAll, setShowAll } = r;
	const current = resins.find((x) => x.name === resinName);
	const vendor = current?.vendor ?? '';
	const names = resins.filter((x) => x.vendor === vendor);
	return (
		<div className="field-group">
			<LabelledField label="Resin vendor" id="resin-resin-vendor">
				<select
					id="resin-resin-vendor"
					value={vendor}
					onChange={(e) => setResinName(resins.find((x) => x.vendor === e.target.value)?.name ?? '')}
				>
					<option value="">Select a vendor</option>
					{uniqueVendors(resins).map((v) => (
						<option key={v} value={v}>
							{v}
						</option>
					))}
				</select>
			</LabelledField>
			<LabelledField label="Resin" id="resin-resin">
				<select id="resin-resin" value={resinName} disabled={!vendor} onChange={(e) => setResinName(e.target.value)}>
					<option value="">Select a resin</option>
					{names.map((x) => (
						<option key={x.name} value={x.name}>
							{resinDisplayName(x)}
							{x.family ? ` (${x.family})` : ''}
						</option>
					))}
				</select>
			</LabelledField>
			<label className="resin-show-all">
				<input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} /> Also show resins with no settings for
				this printer
			</label>
			<ResinImport printerName={r.printerName} onImport={r.importResinFile} />
			{choiceError && <div className="job-error">{choiceError}</div>}
			{choice && printer && (
				<div
					className={`resin-note${choice.match === 'exact' && choice.exact_layer_height ? ' good' : ''}${choice.match === 'other' ? ' starting' : ''}`}
				>
					{choiceNote(choice, vendor, printer)}{' '}
					{choice.source.startsWith('http') && (
						<a href={choice.source} target="_blank" rel="noreferrer">
							Source
						</a>
					)}
				</div>
			)}
			{current && (
				<MyResinForm
					chosenIsMine={current.vendor === MY_RESINS}
					canSave={Boolean(printer)}
					onSave={r.makeMyResin}
					onDelete={r.removeMyResin}
				/>
			)}
		</div>
	);
}
