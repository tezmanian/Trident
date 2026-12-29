const PATHS = {
	move: 'M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3',
	rotate: 'M20 12a8 8 0 1 1-2.5-5.8M20 3v5h-5',
	scale: 'M4 14v6h6M20 10V4h-6M4 20l7-7M20 4l-7 7',
	flat: 'M3 20h18M7 15h10V6H7z',
	arrange: 'M4 4h7v7H4zM13 13h7v7h-7zM15 4h5v5h-5zM4 15h5v5H4z',
	split: 'M12 3v18M9 7H4v10h5M15 7h5v10h-5',
	copies: 'M8 8h12v12H8zM4 16V4h12',
	gear: 'M4 7h8M18 7h2M4 17h2M12 17h8M15 4a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM9 14a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
	down: 'M6 9l6 6 6-6',
	printer: 'M4 4h16v4H4zM12 8v4M9 12h6l-3 4zM4 20h16',
	layers: 'M12 4l9 5-9 5-9-5zM3 14l9 5 9-5',
	cube: 'M12 3l8 4.5v9L12 21l-8-4.5v-9zM12 12l8-4.5M12 12v9M12 12L4 7.5',
};

export type IconName = keyof typeof PATHS;

export default function Icon({ name }: { name: IconName }) {
	return (
		<svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
			<path d={PATHS[name]} />
		</svg>
	);
}
