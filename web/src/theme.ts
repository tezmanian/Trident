import { useSyncExternalStore } from 'react';

export type Theme = 'light' | 'dark';

/** The colours of the 3D scenes, which cannot read the CSS variables of index.css; the same tokens in both. */
export interface SceneColours {
	view: string;
	plate: string;
	grid: string;
	gridMajor: string;
	part: string;
	chosen: string;
	edge: string;
	/** What touches the belt of a belt printer, in the G-code view. */
	grounded: string;
}

/** How much light the 3D scenes get: enough for a white part to look white. */
export const SCENE_LIGHT = 2;

const SCENES: Record<Theme, SceneColours> = {
	light: {
		view: '#e8ebec',
		plate: '#f9fafa',
		grid: '#e1e5e7',
		gridMajor: '#c6cdd0',
		part: '#a9b4ba',
		chosen: '#e2b655',
		edge: '#3c464b',
		grounded: '#15191d',
	},
	dark: {
		view: '#1b1f22',
		plate: '#262b2f',
		grid: '#31383c',
		gridMajor: '#495258',
		part: '#84919a',
		chosen: '#e0aa3a',
		edge: '#0d0f11',
		grounded: '#ffffff',
	},
};

const dark = window.matchMedia('(prefers-color-scheme: dark)');

const currentTheme = (): Theme => (dark.matches ? 'dark' : 'light');
export const sceneColours = (theme: Theme = currentTheme()): SceneColours => SCENES[theme];

function subscribe(changed: () => void): () => void {
	dark.addEventListener('change', changed);
	return () => dark.removeEventListener('change', changed);
}

/** The theme the system asks for, kept up to date when it changes. */
export function useTheme(): Theme {
	return useSyncExternalStore(subscribe, currentTheme);
}
