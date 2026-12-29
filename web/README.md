# headless-orca web UI

React + Vite + TypeScript frontend for headless-orca: upload a model, pick a
printer/nozzle/material, adjust the common slicing settings, slice, and
download the G-code. See `../docs/ARCHITECTURE.md` for the overall project.

In production this is built to static files and served by the FastAPI app
itself (`api/app/main.py`'s `StaticFiles` mount, wired up in `docker/Dockerfile`'s
`frontend` build stage) — same origin as the API, no CORS, and installable as
a PWA ("Add to Home Screen") on Android.

## Development

```bash
npm install
npm run dev        # Vite dev server on :5173, talking to the API on :8000
                    # (see src/api.ts -- CORS on the API side covers this)
```

The API needs to be running separately (e.g. the deployed `headless-orca`
Docker container, or `cd ../api && uvicorn app.main:app --reload`).

## How the main screen is put together

The screen is `src/App.tsx` (the login gates) around `components/MainView.tsx`: the header (`MainHeader`) with the three areas, and
below it the area that is open.

- **Prepare** (`PrepareArea`): the tools on the left (`ToolRail`), the plate in the middle (`ModelPreview`, a drop zone around `Viewer`) and
  the print setup on the right (`SetupPanel`): one line each for printer, material and quality, the objects (`ObjectsPanel`), the common
  settings in tabs (`QuickSettings`), and Slice, always in view, in `SliceFoot`.
- **Preview** (`PreviewArea`): the layers (`GcodeViewer`, or the exposure pictures in `ResinPreview`), and beside them the result,
  `SendToPrinterControl`, the download and the job history. A finished slice opens it.
- **Printers** (`PrintersPage`), the app's settings behind the cog (`SettingsPage`) and **All settings** (`AllSettingsPage`) are pages laid
  over the plate, which stays mounted (and `inert`) under them.

A setup line or tool opens a window (`SetupWindows`, with `SetupWindow` as its frame: it takes the keyboard, closes with Done or Escape and
gives the focus back). Which area and window are open is in `hooks/useArea.ts`. Bigger dialogs belong in `MainDialogs`, so that nothing on
the page can cover them.

All other state lives in `hooks/useAppState.ts`; each hook next to it
(`usePrinterChoice`, `useSlice`, `useProfileLists`, ...) holds the logic for one job and is called, in order, by
`hooks/useAppController.ts`. The panels get the controller's result as `c` and read what they need from it. Plain logic that does not
need React (building the slicer's settings, naming a default profile, what was changed for a print, where an object is) is in
`appHelpers.ts`, `sliceRequest.ts`, `settingValues.ts` and `objectPlaces.ts`; `npm run test:setup` checks the last two.
Biome holds every function to a cognitive complexity of 15, so a new feature goes in its own small hook or component.

### Colours and themes

The app follows the system's light or dark theme. The colours are CSS variables in `src/index.css` (neutral greys; gold is only for what is
chosen or active, and the one main button of the dark theme): use those, not colours of your own. `App.css` has the screens, `dialogs.css` the
dialogs. The 3D scenes cannot read CSS variables and take theirs from `src/theme.ts`. The small picture put into the G-code is always drawn
in the same colours, whatever the theme (`captureModelSquare` in `Viewer.tsx`).
Under 900 px (a phone) the areas move to the bottom of the screen and Slice stays above them.

`npm run smoke:look` (`look-test.mjs`) goes through all of it in a browser: names, keyboard, contrast of every text in both themes and the
phone layout. Set `LOOK_SHOTS=<folder>` to keep the screenshots. `test-app.mjs` holds what the browser tests share.

Resin printing is a second mode of the same screen: `TechnologyToggle` switches the setup between the filament settings and `ResinSettings`, whose state is in `hooks/useResin.ts` (a saved resin printer is a saved printer with `technology: "resin"`, its resin in `filament_profiles` and its slice settings in `resin_settings`; `useSavedPrinterApply` switches mode when one is chosen) and whose request-building is in `resinSettings.ts`. `npm run smoke:resin` (`resin-test.mjs`) checks it in a browser against a running container.

Mixed colours are a section of the Material window (`components/MixedColours.tsx`, with `MixEditor`, `MixMatch` and `MixLayerStrip`). Their state (`mixes`, `mixSublayers`) is in `useAppState`, `hooks/useMixedColours.ts` adds, edits and removes them and asks the server for each mix's colour, and the plain logic (recipes, which slot number a mix has, how assignments follow a removed mix or a changed filament count) is in `mixedColours.ts`. A mix is slot number (filaments + its position); `NozzleAssignment` offers it after the physical slots, and a slice with a mix always sends the full list of physical materials. `npm run test:mixing` checks the logic and `npm run smoke:mixing` (`mixing-test.mjs`) the screen against a running container.

Splitting a model into its separate parts is the Split tool and the button under Objects (not in resin mode) with `SplitDialog`, which asks the server for the parts; `hooks/useSplit.ts` splits and puts the new model in the old one's place. `npm run smoke:split` (`split-test.mjs`) checks it in a browser against a running container with the real slicer.

`npm run smoke:viewer` (`viewer-test.mjs`) checks that the model preview draws a whole solid, also for a file whose triangles are wound inward; the preview materials are double-sided for that reason, so keep them so.

## Known limitation: G-code preview's "Solid" mode is GPU-heavy

The G-code preview (`src/components/GcodeViewer.tsx`) has two render modes.
"Lines" (the default) is cheap -- one `LineSegments` draw call. "Solid"
renders every extruded move as its own lit, shadow-casting box via an
`InstancedMesh`, which is a lot more per-pixel work (shadow map pass + real
lighting), all done client-side in the browser's WebGL context -- nothing
runs server-side for this, so there's nothing to move off-device. It's tuned
down some (device pixel ratio capped at 2x, no MSAA, a smaller shadow map)
but a large/detailed model can still be genuinely heavy on a phone, especially
high-resolution/high-DPR devices (e.g. foldables). If it's sluggish, switch
back to "Lines" -- there isn't currently a way to make "Solid" itself lighter
beyond what's already applied without changing what it looks like (e.g.
decimating the toolpath, which would need a real quality tier of its own).

## Build

```bash
npm run build       # -> dist/
```

## End-to-end smoke test

`smoke-test.mjs` drives a real browser (Playwright) against a *running*
headless-orca instance: uploads `fixtures/test-cube.stl`, picks a printer and
material, slices, and waits for success. It needs Playwright's browser
binaries; the simplest way to get them is to run it in a container that
already has them:

```bash
docker run --rm --network host -v "$(pwd):/work" -w /work \
  mcr.microsoft.com/playwright:v1.63.0-jammy npm run smoke
```

(Keep the image tag in sync with the `playwright` version in `package.json`.)
