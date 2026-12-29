import { type DragEvent, type ReactNode, useRef, useState } from 'react';

interface UploaderProps {
	onFileSelected: (file: File) => void;
	fileName: string | null;
	uploadStatus: 'idle' | 'uploading' | 'done' | 'error';
	// Set when the upload-time check auto-fixed (or flagged) the mesh.
	meshNote?: string | null;
	// More about the model, after its status: its size, copies.
	summary?: string;
	children: ReactNode;
}

function statusText({ fileName, uploadStatus, meshNote }: Pick<UploaderProps, 'fileName' | 'uploadStatus' | 'meshNote'>): string {
	if (!fileName) return 'STL, 3MF, OBJ or STEP: open one, or drop it on the plate.';
	if (uploadStatus === 'uploading') return fileName.toLowerCase().endsWith('.stl') ? 'Uploading and checking the mesh…' : 'Uploading…';
	if (uploadStatus === 'error') return 'Upload failed. Open the model again to retry.';
	return meshNote ? `Ready to slice · ${meshNote}` : 'Ready to slice';
}

/** The middle of the screen: the model's name with the button to open another, over whatever shows it. A file can be dropped anywhere on it. */
export default function Uploader({ onFileSelected, fileName, uploadStatus, meshNote, summary, children }: UploaderProps) {
	const inputRef = useRef<HTMLInputElement>(null);
	const [dragOver, setDragOver] = useState(false);

	const handleFiles = (files: FileList | null) => {
		const file = files?.[0];
		if (file) onFileSelected(file);
	};
	const left = (e: DragEvent<HTMLElement>) => {
		if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragOver(false);
	};

	return (
		<section
			className={`plate uploader${dragOver ? ' drag' : ''}`}
			aria-label="Plate"
			onDragOver={(e) => {
				e.preventDefault();
				setDragOver(true);
			}}
			onDragLeave={left}
			onDrop={(e) => {
				e.preventDefault();
				setDragOver(false);
				handleFiles(e.dataTransfer.files);
			}}
		>
			<div className="plate-head">
				<div className="plate-title">
					<h1 title={fileName ?? undefined}>{fileName ?? 'No model yet'}</h1>
					<p>
						<span role="status">{statusText({ fileName, uploadStatus, meshNote })}</span>
						{summary && <span className="uploader-summary"> · {summary}</span>}
					</p>
				</div>
				{/* No `accept`: iPadOS greys out .stl and .3mf when extensions are listed, and the server checks the file anyway. */}
				<input
					ref={inputRef}
					type="file"
					data-model-input
					hidden
					onChange={(e) => {
						handleFiles(e.target.files);
						// so that opening the same file again counts as a change
						e.target.value = '';
					}}
				/>
				<button type="button" className="preview-button" onClick={() => inputRef.current?.click()}>
					Open model
				</button>
			</div>
			{children}
		</section>
	);
}
