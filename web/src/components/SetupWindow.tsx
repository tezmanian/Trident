import { type ReactNode, useEffect, useLayoutEffect, useRef } from 'react';

// Whether no other window has been opened over this one (they come later in the page).
const isOnTop = (window: HTMLElement | null) => [...document.querySelectorAll('[role="dialog"], [role="alertdialog"]')].at(-1) === window;

/** A window over the plate for one thing: it takes the keyboard, closes with Done or Escape, and gives the keyboard back to what opened it. */
export default function SetupWindow({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
	const ref = useRef<HTMLDivElement>(null);
	const opener = useRef<Element | null>(null);
	// before the browser takes the focus off the page behind, which cannot be reached while this is open
	useLayoutEffect(() => {
		opener.current = document.activeElement;
	}, []);
	useEffect(() => {
		ref.current?.focus();
		return () => {
			if (opener.current instanceof HTMLElement) opener.current.focus();
		};
	}, []);
	useEffect(() => {
		const pressed = (e: KeyboardEvent) => {
			if (e.key === 'Escape' && isOnTop(ref.current)) onClose();
		};
		window.addEventListener('keydown', pressed);
		return () => window.removeEventListener('keydown', pressed);
	}, [onClose]);
	return (
		<div className="window-backdrop">
			<div className="window" role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={ref}>
				<div className="window-head">
					<h2>{title}</h2>
					<button type="button" onClick={onClose}>
						Done
					</button>
				</div>
				<div className="window-body">{children}</div>
			</div>
		</div>
	);
}
