import { useState } from 'react';
import type { AppCtx } from '../hooks/useAppController';
import CredentialFields from './CredentialFields';

type Form = 'switch' | 'add' | 'downgrade';

// Runs what a form does: busy while it runs, closed once it worked, and what went wrong when it did not.
function useFormAction(onDone: () => void) {
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const run = (action: () => Promise<unknown>) => {
		setBusy(true);
		setError(null);
		action()
			.then(onDone)
			.catch((err: Error) => setError(err.message))
			.finally(() => setBusy(false));
	};
	return { busy, error, run };
}

/** Who uses this Trident: one person without a login, or several with accounts, and changing between the two. */
export default function AccountSettings({ c }: { c: AppCtx }) {
	const { authStatus, onSwitchToMulti, onCreateUser, onSwitchToSingle, onLogout } = c;
	const [form, setForm] = useState<Form | null>(null);
	const close = () => setForm(null);
	if (form === 'downgrade') return <Downgrade onConfirm={onSwitchToSingle} onClose={close} />;
	if (form) {
		return <NewAccount first={form === 'switch'} onSubmit={form === 'switch' ? onSwitchToMulti : onCreateUser} onClose={close} />;
	}
	if (authStatus.mode === 'single') {
		return (
			<>
				<p>Just you, without a login. Anyone on your network can open Trident.</p>
				<div className="button-row">
					<button type="button" className="preview-button" onClick={() => setForm('switch')}>
						Switch to multi-user…
					</button>
				</div>
			</>
		);
	}
	return (
		<>
			<p>Signed in as {authStatus.username}. Everyone has their own printers and jobs.</p>
			<div className="button-row">
				<button type="button" className="preview-button" onClick={() => setForm('add')}>
					Add another user…
				</button>
				<button type="button" className="preview-button" onClick={() => onLogout()}>
					Log out
				</button>
				<button type="button" className="preview-button danger-text" onClick={() => setForm('downgrade')}>
					Switch back to single-user…
				</button>
			</div>
		</>
	);
}

interface NewAccountProps {
	first: boolean;
	onSubmit: (username: string, password: string) => Promise<unknown>;
	onClose: () => void;
}

function NewAccount({ first, onSubmit, onClose }: NewAccountProps) {
	const [username, setUsername] = useState('');
	const [password, setPassword] = useState('');
	const { busy, error, run } = useFormAction(onClose);
	const submit = (e: React.FormEvent) => {
		e.preventDefault();
		run(() => onSubmit(username, password));
	};
	return (
		<form className="auth-form" onSubmit={submit}>
			{first && <p>Your printers and job history go to this first account. Everyone signs in from then on.</p>}
			<CredentialFields username={username} password={password} onUsername={setUsername} onPassword={setPassword} autoFocus newPassword />
			<div className="auth-form-actions">
				<button type="submit" disabled={busy || !username || !password}>
					{busy ? 'Saving…' : first ? 'Switch to multi-user' : 'Create user'}
				</button>
				<button type="button" className="preview-button" disabled={busy} onClick={onClose}>
					Cancel
				</button>
			</div>
			{error && <div className="job-error">{error}</div>}
		</form>
	);
}

function Downgrade({ onConfirm, onClose }: { onConfirm: () => Promise<unknown>; onClose: () => void }) {
	const { busy, error, run } = useFormAction(onClose);
	return (
		<>
			<p>
				This deletes every account (usernames and passwords) and merges everyone&rsquo;s printers and job history into one shared,
				login-free setup. Nothing is lost, but accounts and who-owned-what can&rsquo;t be split apart again afterward.
			</p>
			<div className="button-row">
				<button type="button" className="danger-button" disabled={busy} onClick={() => run(onConfirm)}>
					{busy ? 'Merging…' : 'Yes, switch back to single-user'}
				</button>
				<button type="button" className="preview-button" disabled={busy} onClick={onClose}>
					Cancel
				</button>
			</div>
			{error && <div className="job-error">{error}</div>}
		</>
	);
}
