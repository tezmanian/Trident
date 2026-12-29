interface CredentialFieldsProps {
	username: string;
	password: string;
	onUsername: (value: string) => void;
	onPassword: (value: string) => void;
	autoFocus?: boolean;
	newPassword?: boolean;
}

export default function CredentialFields({ username, password, onUsername, onPassword, autoFocus, newPassword }: CredentialFieldsProps) {
	return (
		<>
			<label>
				Username
				<input autoComplete="username" value={username} onChange={(e) => onUsername(e.target.value)} autoFocus={autoFocus} />
			</label>
			<label>
				Password
				<input
					type="password"
					autoComplete={newPassword ? 'new-password' : 'current-password'}
					value={password}
					onChange={(e) => onPassword(e.target.value)}
				/>
			</label>
		</>
	);
}
