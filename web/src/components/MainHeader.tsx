import type { AppCtx } from '../hooks/useAppController';
import type { Area } from '../hooks/useArea';
import { usePrinterStatus } from '../hooks/usePrinterStatus';
import { livePrinters, stateLabel, stateTone } from '../printerStatus';
import type { PrinterRecord } from '../types';
import Icon, { type IconName } from './Icon';

const AREAS: { area: Area; label: string; icon: IconName }[] = [
	{ area: 'prepare', label: 'Prepare', icon: 'cube' },
	{ area: 'preview', label: 'Preview', icon: 'layers' },
	{ area: 'printers', label: 'Printers', icon: 'printer' },
];
// The header is on screen all day, so it asks a printer far less often than its card does.
const HEADER_POLL_MS = 15000;

export default function MainHeader({ c }: { c: AppCtx }) {
	const { area, goTo, selectedPrinter } = c;
	return (
		<header className="app-header" inert={c.setupWindow !== null}>
			<div className="app-brand">
				<img src="/icon-192.png" alt="" width={30} height={30} />
				<strong>Trident Studio</strong>
			</div>
			<nav className="app-nav" aria-label="Main">
				{AREAS.map((a) => (
					<button
						key={a.area}
						type="button"
						// all settings are part of preparing a print
						aria-current={area === a.area || (a.area === 'prepare' && area === 'all-settings') ? 'page' : undefined}
						onClick={() => goTo(a.area)}
					>
						<Icon name={a.icon} />
						{a.label}
					</button>
				))}
			</nav>
			<div className="header-end">
				{selectedPrinter && <HeaderPrinter key={selectedPrinter.id} printer={selectedPrinter} onOpen={() => goTo('printers')} />}
				<button
					type="button"
					className="header-gear"
					aria-label="Settings"
					title="Settings"
					aria-current={area === 'settings' ? 'page' : undefined}
					onClick={() => goTo('settings')}
				>
					<Icon name="gear" />
				</button>
			</div>
		</header>
	);
}

// The chosen printer, with what it is doing when it has a connection.
function HeaderPrinter({ printer, onOpen }: { printer: PrinterRecord; onOpen: () => void }) {
	const live = livePrinters([printer]).length > 0;
	return (
		<button type="button" className="header-printer" onClick={onOpen}>
			{live ? <LivePrinter printer={printer} /> : <span>{printer.name}</span>}
		</button>
	);
}

function LivePrinter({ printer }: { printer: PrinterRecord }) {
	const { status, loaded } = usePrinterStatus(printer.id, HEADER_POLL_MS);
	const state = status?.state ?? 'offline';
	return (
		<>
			<span className={`dot ${loaded ? stateTone(state) : ''}`} />
			<span>
				{printer.name} {loaded && <small>{stateLabel(state)}</small>}
			</span>
		</>
	);
}
