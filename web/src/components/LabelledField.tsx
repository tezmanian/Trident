import type { ReactNode } from 'react';

// A labelled input; the label sits beside the input, not around it, so that its name is just its text.
export default function LabelledField({ label, id, children }: { label: string; id: string; children: ReactNode }) {
	return (
		<div className="labelled-field">
			<label htmlFor={id}>{label}</label>
			{children}
		</div>
	);
}
