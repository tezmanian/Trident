import { useState } from 'react';
import type { AppCtx } from '../hooks/useAppController';
import AccountSettings from './AccountSettings';
import ApiKeysPanel from './ApiKeysPanel';

const SECTIONS = ['Accounts', 'API keys', 'Sample models'] as const;

// The settings of the app itself: who uses it, keys for other programs, and models to try.
export default function SettingsPage({ c }: { c: AppCtx }) {
	const [section, setSection] = useState<(typeof SECTIONS)[number]>('Accounts');
	return (
		<div className="page">
			<div className="page-split">
				<div className="page-list">
					<h1>Settings</h1>
					<nav className="page-list" aria-label="Settings">
						{SECTIONS.map((name) => (
							<button
								key={name}
								type="button"
								className="page-list-item"
								aria-current={section === name ? 'page' : undefined}
								onClick={() => setSection(name)}
							>
								{name}
							</button>
						))}
					</nav>
				</div>
				<section className="card settings-page-body" aria-label={section}>
					<h2>{section}</h2>
					{section === 'Accounts' && <AccountSettings c={c} />}
					{section === 'API keys' && <ApiKeysPanel />}
					{section === 'Sample models' && <SampleModels c={c} />}
				</section>
			</div>
		</div>
	);
}

function SampleModels({ c }: { c: AppCtx }) {
	const { sampleModels, handleLoadSample, goTo } = c;
	const [loadingId, setLoadingId] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);
	const load = (sampleId: string) => {
		setLoadingId(sampleId);
		setError(null);
		handleLoadSample(sampleId)
			.then(() => goTo('prepare'))
			.catch((err: Error) => setError(err.message))
			.finally(() => setLoadingId(null));
	};
	return (
		<>
			<p className="job-hint">No file of your own? Try one of these: it opens on the plate.</p>
			{sampleModels.map((sample) => (
				<button
					key={sample.id}
					type="button"
					className="preview-button sample-model-option"
					disabled={loadingId !== null}
					onClick={() => load(sample.id)}
				>
					<span>{loadingId === sample.id ? 'Loading…' : sample.name}</span>
					<small>{sample.description}</small>
				</button>
			))}
			{error && <div className="job-error">{error}</div>}
		</>
	);
}
