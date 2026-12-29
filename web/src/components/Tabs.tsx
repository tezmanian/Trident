import { type KeyboardEvent, type ReactNode, useId, useState } from 'react';

export interface Tab {
	name: string;
	content: ReactNode;
}

/** Tabs of which one is open; the arrow keys go from one to the next. */
export default function Tabs({ label, tabs }: { label: string; tabs: Tab[] }) {
	const [open, setOpen] = useState(0);
	const id = useId();
	const moved = (e: KeyboardEvent<HTMLDivElement>) => {
		const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
		if (step === 0) return;
		const next = (open + step + tabs.length) % tabs.length;
		setOpen(next);
		e.currentTarget.querySelectorAll('button')[next]?.focus();
	};
	return (
		<div className="section">
			<div className="tabs" role="tablist" aria-label={label} onKeyDown={moved}>
				{tabs.map((t, i) => (
					<button
						key={t.name}
						type="button"
						role="tab"
						id={`${id}-${i}`}
						aria-selected={i === open}
						aria-controls={`${id}-panel`}
						tabIndex={i === open ? 0 : -1}
						onClick={() => setOpen(i)}
					>
						{t.name}
					</button>
				))}
			</div>
			<div role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${open}`}>
				{tabs[open].content}
			</div>
		</div>
	);
}
