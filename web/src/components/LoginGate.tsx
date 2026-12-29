import { useState } from 'react';
import CredentialFields from './CredentialFields';

interface LoginGateProps {
	onLogin: (username: string, password: string) => Promise<unknown>;
}

export default function LoginGate({ onLogin }: LoginGateProps) {
	const [username, setUsername] = useState('');
	const [password, setPassword] = useState('');
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);

	const submit = (e: React.FormEvent) => {
		e.preventDefault();
		setBusy(true);
		setError(null);
		onLogin(username, password).catch((err: Error) => {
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
				<h1>Sign in</h1>
				<CredentialFields username={username} password={password} onUsername={setUsername} onPassword={setPassword} autoFocus />
				<button type="submit" className="wide-button" disabled={busy || !username || !password}>
					{busy ? 'Signing in…' : 'Sign in'}
				</button>
				{error && <div className="job-error">{error}</div>}
			</form>
		</main>
	);
}
