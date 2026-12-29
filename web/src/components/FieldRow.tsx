import type { ReactNode } from 'react';

/** One setting: its name on the left and its control on the right. */
export default function FieldRow({ label, children }: { label: string; children: ReactNode }) {
	return (
		// biome-ignore lint/a11y/noLabelWithoutControl: the control is the child
		<label className="field-row">
			<span>{label}</span>
			{children}
		</label>
	);
}
