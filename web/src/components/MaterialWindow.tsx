import { useState } from 'react';
import { COLOR_PRESETS, FALLBACK_NOZZLE_TYPES, MAX_FILAMENT_SLOTS, nozzleTypeLabel } from '../appHelpers';
import type { AppCtx } from '../hooks/useAppController';
import { shortProfileName } from '../settingValues';
import FilamentSelect from './FilamentSelect';
import MixedColours from './MixedColours';
import SavedProfilePicker from './SavedProfilePicker';

// The Material window: the slots of the printer, the filament and colour of the chosen one, your material profiles and mixed colours.
export default function MaterialWindow({ c }: { c: AppCtx }) {
	const { filamentSlots, addFilamentSlot, removeFilamentSlot, isMultiHeadPrinter } = c;
	const [wanted, setWanted] = useState(0);
	// a slot that has gone leaves the last one chosen
	const chosen = Math.min(wanted, filamentSlots.length - 1);
	return (
		<>
			<div className="section">
				<div className="slot-list">
					{filamentSlots.map((slot, i) => (
						// biome-ignore lint/suspicious/noArrayIndexKey: a fixed, position-ordered list that is never reordered
						<button key={i} type="button" aria-pressed={i === chosen} title={slot.profile} onClick={() => setWanted(i)}>
							<span className="colour-dot" style={{ background: slot.color }} />
							<span>
								Slot {i + 1}: {shortProfileName(slot.profile) || 'nothing chosen'}
							</span>
						</button>
					))}
				</div>
				<div className="button-row">
					<button
						type="button"
						className="link-button"
						disabled={filamentSlots.length >= MAX_FILAMENT_SLOTS}
						onClick={() => {
							addFilamentSlot();
							setWanted(filamentSlots.length);
						}}
					>
						+ Add material slot
					</button>
					{filamentSlots.length > 1 && (
						<button type="button" className="link-button danger-text" onClick={() => removeFilamentSlot(chosen)}>
							Remove slot {chosen + 1}
						</button>
					)}
				</div>
			</div>
			<Slot key={chosen} c={c} index={chosen} />
			{!isMultiHeadPrinter && <SharedNozzle c={c} />}
			{c.selectedPrinterId && (
				<SavedProfilePicker
					label="material profile"
					profiles={c.materials}
					selectedId={c.selectedMaterialId}
					onSelect={c.applyMaterialProfile}
					onDeselect={c.handleDeselectMaterial}
					onSave={c.handleSaveMaterial}
					onUpdate={c.handleUpdateMaterial}
					onRename={c.handleRenameMaterial}
					onDuplicate={c.handleDuplicateMaterial}
					onDelete={c.handleDeleteMaterial}
				/>
			)}
			<MixedColours c={c} />
		</>
	);
}

function Slot({ c, index }: { c: AppCtx; index: number }) {
	const { filamentSlots, handleFilamentSlotChange, setMaterialDialog } = c;
	const slot = filamentSlots[index];
	if (!slot) return null;
	return (
		<div className="filament-slot-row">
			<FilamentSelect
				profiles={c.profiles}
				vendor={c.vendor}
				printerName={c.printerName}
				filamentName={slot.profile}
				onFilamentChange={(name) => handleFilamentSlotChange(index, { profile: name })}
				onNewMaterial={(base) => setMaterialDialog({ mode: 'create', slot: index, base: { vendor: base.vendor, name: base.name } })}
				onEditMaterial={(m) => setMaterialDialog({ mode: 'edit', slot: index, base: { vendor: m.vendor, name: m.name } })}
				onDeleteMaterial={(m) => void c.handleDeleteCustomFilament(index, m.name)}
				label={filamentSlots.length > 1 ? `Slot ${index + 1} material` : 'Material'}
				accessory={
					<input
						type="color"
						className="filament-slot-color-input"
						value={slot.color}
						onChange={(e) => handleFilamentSlotChange(index, { color: e.target.value })}
						aria-label={`Slot ${index + 1} color`}
					/>
				}
				belowLabel={<Presets colour={slot.color} onChange={(color) => handleFilamentSlotChange(index, { color })} />}
			/>
			{c.isMultiHeadPrinter && (
				<NozzleFields
					c={c}
					prefix={`Slot ${index + 1} nozzle`}
					diameter={slot.nozzleDiameter}
					type={slot.nozzleType}
					onDiameter={(v) => handleFilamentSlotChange(index, { nozzleDiameter: Number(v) })}
					onType={(nozzleType) => handleFilamentSlotChange(index, { nozzleType })}
				/>
			)}
		</div>
	);
}

function Presets({ colour, onChange }: { colour: string; onChange: (hex: string) => void }) {
	return (
		<div className="color-preset-row">
			{COLOR_PRESETS.map(({ hex, name }) => (
				<button
					key={hex}
					type="button"
					className={`color-preset-swatch${colour === hex ? ' selected' : ''}`}
					style={{ background: hex }}
					aria-label={name}
					title={name}
					onClick={() => onChange(hex)}
				/>
			))}
		</div>
	);
}

function SharedNozzle({ c }: { c: AppCtx }) {
	return (
		<NozzleFields
			c={c}
			prefix="Nozzle"
			diameter={c.globalNozzleDiameter}
			type={c.globalNozzleType}
			onDiameter={c.setGlobalNozzleDiameter}
			onType={c.setGlobalNozzleType}
		/>
	);
}

interface NozzleFieldsProps {
	c: AppCtx;
	prefix: string;
	diameter: string | number;
	type: string;
	onDiameter: (value: string) => void;
	onType: (value: string) => void;
}

function NozzleFields({ c, prefix, diameter, type, onDiameter, onType }: NozzleFieldsProps) {
	const types = c.schema.find((s) => s.key === 'nozzle_type')?.enum_values ?? FALLBACK_NOZZLE_TYPES;
	return (
		<div className="field-group nozzle-diameter-global">
			<label>
				{prefix} diameter (mm)
				<input type="number" step="0.1" min="0" placeholder="e.g. 0.4" value={diameter} onChange={(e) => onDiameter(e.target.value)} />
			</label>
			<label>
				{prefix} type
				<select value={type} onChange={(e) => onType(e.target.value)}>
					{types.map((t) => (
						<option key={t} value={t}>
							{nozzleTypeLabel(t)}
						</option>
					))}
				</select>
			</label>
		</div>
	);
}
