# pymolish-wasm

[pymolish-studio](https://github.com/adrian-jasinski/pymolish-studio) in a
web browser. The C++ core and the Python `cmd` layer run as WebAssembly in
[Pyodide](https://pyodide.org); WebGL 2 draws the view. It is a static
page: no server does any work, and nothing is installed.

The page has the view, a toolbar, the Objects panel and the command line
with its log, laid out like the desktop window (plan 40c in
pymolish-studio, first part). The other panels of the desktop window
(sequence, scenes, movie, builder) are not here yet.

## Run it

The page needs the pymolish wheel for Pyodide, which pymolish-studio's CI
builds (`build-Pyodide` job, file
`pymolish-<version>-cp314-cp314-pyemscripten_2026_0_wasm32.whl`). Put it
in `wheels/` under the name `app.js` asks for, then serve the folder:

```sh
python3 -m http.server 8000
```

and open <http://localhost:8000/>. Pyodide 314.0.8 and numpy come from
the jsDelivr CDN.

- `?pdb=1abc` fetches that entry from the RCSB; without it the page shows
  1hpv, which comes with pymolish: HIV protease, two chains with an
  inhibitor between them, so the rows of **Presets > binding** (ligands,
  ligand sites, protein interface, protein-protein interaction) have
  something to show.
- **Open** picks files from your computer (PDB, mmCIF, SDF, sessions); you
  can also drop them on the view. **PDB ID** and **Get** fetch an entry
  from the RCSB.
- **Save** gives the session, a picture or the structure to the browser's
  downloads. So does every file a command writes to the working directory:
  `save my.pdb`, `png my.png, 800, 600`.
- **Residues** (the list) sets what a click in the view selects; **P**,
  **L**, **S**, **All** select the protein, the ligands, the water or
  everything in the objects that are shown (Shift adds, Ctrl takes away),
  **None** selects nothing.
- **Undo**, **Redo**, **Zoom**, **Orient**, **Rock**, and **Presets** with
  the ready-made looks of the desktop, as the wheel has them (4.108.0:
  wired cylinders, contour cartoon, the themes graphite and forest).
- **Palette** (the painter's palette) sets the colors that objects and
  chains get, and recolors what is loaded: the PyMOL order or one of the
  eleven palettes of the desktop, each row with its first ten colors.
  **Background** (the paint roller) sets a plain color or a gradient. The
  row in use has a check mark. Both are forgotten when the page is loaded
  again.
- The toolbar has the desktop's line icons. Open, None, Undo, Redo, Zoom,
  Orient, Rock, Palette and Background show only the icon; the name is
  the tooltip. Rock's icon is blue while the view rocks.
- **Objects** panel: one row per object and selection. Click a name to
  hide or show it, double-click to zoom on it, press Delete to delete it.
  **A S H L C** open the same Action, Show, Hide, Label and Color menus as
  the desktop (they are `pymol.menu`). The last row of the Color menu,
  **palettes**, gives one color of any palette: pick the palette, then
  the color by its place (01, 02, ...). The field above filters by name.
- Everything works from the keyboard: Tab moves between controls, Enter
  opens a menu, the arrow keys move in it (Right opens a submenu, Left
  leaves it), Esc closes it.
- Mouse: left drag rotates, right drag zooms, middle drag moves, the wheel
  moves the clipping planes, a click picks an atom.
- Type PyMOL commands in the line at the bottom (Up and Down recall them).
  `window.pymolish` gives the console `py`, `pymol` and `cmd`.

## Test

```sh
npm install
npm test
```

opens the page in headless Chrome (software WebGL) and checks that it
starts without errors, draws the structure, rotates on a drag and picks
an atom on a click; then the rows of the Objects panel, its menus with the
mouse and with the keyboard alone, the toolbar, saving, Open and Get (this
one fetches 1crn from the RCSB). `CHROME` names another Chrome binary.

To check the published page, run:

```sh
BASE_URL=https://adrian-jasinski.github.io/pymolish-wasm/ npm test
```

## Publish

GitHub Pages deploys on a push to `main`, or a manual run of the
**GitHub Pages** workflow. It downloads the wheel named in `app.js` from
the matching pymolish-studio release, verifies its published SHA-256,
runs `npm test`, then deploys the static page and wheel. A failed check
keeps the previous deployment in place. Publish the core release before
updating the page's wheel version.

In the repository's **Settings > Pages**, the source is **GitHub Actions**.
Only `index.html`, `app.js`, `ui.py`, `LICENSE` and the wheel are published.

## Limits

No threads in the browser: surfaces and ray tracing use one core. Volumes
and anything PyMOL draws with old fixed-function OpenGL are not drawn (the
browser console says which call was skipped). No Qt panels, plugins,
Chat or subprocesses; `fetch` inside PyMOL has no network, use **Get** or
`?pdb=`. `png` without a size writes no file (wheels 4.98.2 to 4.108.0): give a
size (`png my.png, 800, 600`), add `ray=1`, or use Save. Menu rows that
need a wizard, a dialog of the desktop or a program outside the browser do
nothing useful here. Groups cannot be folded, rows cannot be dragged, and
a right click has no menu.

`ui.py` is the page's Python side (what the panel and the menus show);
`app.js` loads it into Pyodide. The toolbar's icons are Lucide drawings
(ISC license) that come inside the wheel.

Building the wheel and the core's changes for the browser live in
pymolish-studio (`setup.py`, `layer0/WebGLStubs.*`, `layer0/ShaderMgr.cpp`,
`testing/pyodide/smoke.mjs`).

pymolish-studio contains PyMOL(TM) source code. PyMOL is a trademark of
Schrodinger, LLC; pymolish is an independent fork, not a Schrodinger
product. The page's own code is under the MIT license in `LICENSE`; the
wheel carries pymolish's licenses.
