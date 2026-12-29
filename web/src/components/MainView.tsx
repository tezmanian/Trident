import type { AppCtx } from '../hooks/useAppController';
import AllSettingsPage from './AllSettingsPage';
import MainDialogs from './MainDialogs';
import MainHeader from './MainHeader';
import MainLineUpDialog from './MainLineUpDialog';
import MainToasts from './MainToasts';
import PrepareArea from './PrepareArea';
import PreviewArea from './PreviewArea';
import PrintersPage from './PrintersPage';
import SettingsPage from './SettingsPage';
import SetupWindows from './SetupWindows';

// The main screen: the header with the three areas, the plate as Prepare or Preview, the pages over it, and the windows over everything.
export default function MainView({ c }: { c: AppCtx }) {
	const { area, plateArea } = c;
	// The plate stays under a page (so its model is there to go back to), but nobody can reach it there.
	const covered = area !== plateArea;
	return (
		<div className="app">
			<MainHeader c={c} />
			<div className="app-body" inert={c.setupWindow !== null}>
				{c.catalogError && <div className="banner-error">Failed to load printer/settings catalog: {c.catalogError}</div>}
				<main className={`workspace ${plateArea}`} inert={covered}>
					{plateArea === 'preview' ? <PreviewArea c={c} /> : <PrepareArea c={c} />}
				</main>
				{area === 'printers' && <PrintersPage c={c} />}
				{area === 'settings' && <SettingsPage c={c} />}
				{area === 'all-settings' && <AllSettingsPage c={c} />}
			</div>
			<SetupWindows c={c} />
			<MainLineUpDialog c={c} />
			<MainDialogs c={c} />
			<MainToasts c={c} />
		</div>
	);
}
