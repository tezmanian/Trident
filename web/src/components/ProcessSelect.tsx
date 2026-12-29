import { useMemo } from 'react';
import { IMPORTED_VENDOR } from '../appHelpers';
import type { ProfileSummary } from '../types';

interface ProcessSelectProps {
	profiles: ProfileSummary[];
	vendor: string;
	processName: string;
	onProcessChange: (name: string) => void;
}

// The process profile: the settings a print starts from. The printer brings its own default.
export default function ProcessSelect({ profiles, vendor, processName, onProcessChange }: ProcessSelectProps) {
	const processes = useMemo(() => {
		// One of your own printers has no processes of its own: offer those of the vendor its chosen process
		// belongs to (the printer it was copied from), plus your own.
		const mine = vendor === IMPORTED_VENDOR;
		const from = mine ? (profiles.find((p) => p.kind === 'process' && p.name === processName)?.vendor ?? vendor) : vendor;
		return profiles
			.filter((p) => p.kind === 'process' && (p.vendor === from || (mine && p.vendor === IMPORTED_VENDOR)))
			.sort((a, b) => a.name.localeCompare(b.name));
	}, [profiles, vendor, processName]);
	return (
		<label>
			Process profile
			<select value={processName} disabled={!vendor} onChange={(e) => onProcessChange(e.target.value)}>
				{!processName && <option value="">Choose a printer first</option>}
				{processes.map((p) => (
					<option key={p.name} value={p.name}>
						{p.name}
					</option>
				))}
			</select>
		</label>
	);
}
