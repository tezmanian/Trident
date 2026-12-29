import { useEffect, useState } from 'react';
import { listPrinters } from '../api';
import type { AppCtx } from '../hooks/useAppController';
import { livePrinters } from '../printerStatus';
import PrinterCard from './PrinterCard';

/**
 * "Your printers": every saved printer in a list, and a card for each one with a Klipper (Moonraker) or Bambu connection, with what it is
 * doing now, kept up to date while the page is open. Pause, resume and cancel are all it can do to a printer.
 */
export default function PrintersPage({ c }: { c: AppCtx }) {
	const { printers, setPrinters } = c;
	const [error, setError] = useState<string | null>(null);
	useEffect(() => {
		listPrinters()
			.then(setPrinters)
			.catch((err: Error) => setError(err.message));
	}, [setPrinters]);
	const live = livePrinters(printers);

	return (
		<div className="page">
			<div className="page-split">
				<div className="page-list">
					<h1>Your printers</h1>
					<ul>
						{printers.map((p) => (
							<li key={p.id}>
								<button
									type="button"
									className="page-list-item"
									disabled={!live.includes(p)}
									onClick={() => document.getElementById(`printer-${p.id}`)?.focus()}
								>
									{p.name}
									<small>{live.includes(p) ? p.print_host : 'No connection'}</small>
								</button>
							</li>
						))}
					</ul>
					<button type="button" className="preview-button" onClick={() => c.openSetup('printer')}>
						Add printer
					</button>
				</div>
				<div>
					{error && <p className="banner-error">{error}</p>}
					{live.length === 0 && (
						<div className="empty card">
							<h2>No printer to watch yet</h2>
							<p>
								No saved printer has a Klipper (Moonraker) address or a Bambu (LAN mode) connection yet. Save a printer with its connection
								and it appears here.
							</p>
						</div>
					)}
					<div className="printers-grid">
						{live.map((p) => (
							<PrinterCard key={p.id} printer={p} />
						))}
					</div>
					{live.length > 0 && (
						<p className="job-hint">Pause, resume and cancel are all this page can do to a printer. Cancelling asks first.</p>
					)}
				</div>
			</div>
		</div>
	);
}
