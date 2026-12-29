import { useState } from 'react';
import CredentialFields from './CredentialFields';

interface SetupGateProps {
	onChooseSingle: () => Promise<unknown>;
	onChooseMulti: (username: string, password: string) => Promise<unknown>;
}

// First-run only: shown once, while auth mode is still "unset". Several people also need the first account's
// name and password, since /auth/setup creates that account atomically with picking the mode.
export default function SetupGate({ onChooseSingle, onChooseMulti }: SetupGateProps) {
	const [several, setSeveral] = useState(false);
	const [username, setUsername] = useState('');
	const [password, setPassword] = useState('');
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);

	const submit = (e: React.FormEvent) => {
		e.preventDefault();
		setBusy(true);
		setError(null);
		(several ? onChooseMulti(username, password) : onChooseSingle()).catch((err: Error) => {
			setError(err.message);
			setBusy(false);
		});
	};

	return (
		<main className="auth-gate">
			<form className="auth-card" onSubmit={submit}>
				<div className="auth-brand">
					<img src="/icon-192.png" alt="" width={36} height={36} />
					Trident Studio
				</div>
				<div>
					<h1 id="who">Who will use it?</h1>
					<p className="job-hint">You can change this later in the settings.</p>
				</div>
				<div className="section" role="radiogroup" aria-labelledby="who">
					<label className="radio-card">
						<input type="radio" name="who" checked={!several} onChange={() => setSeveral(false)} />
						<strong>Just me</strong>
						<small>No login. Anyone on your network can open it.</small>
					</label>
					<label className="radio-card">
						<input type="radio" name="who" checked={several} onChange={() => setSeveral(true)} />
						<strong>Several people</strong>
						<small>Everyone signs in and has their own printers and jobs.</small>
					</label>
				</div>
				{several && (
					<CredentialFields username={username} password={password} onUsername={setUsername} onPassword={setPassword} newPassword />
				)}
				<button type="submit" className="wide-button" disabled={busy || (several && (!username || !password))}>
					{several ? 'Create account and start' : 'Start'}
				</button>
				{error && <div className="job-error">{error}</div>}
			</form>
		</main>
	);
}
