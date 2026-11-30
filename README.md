# pymolish-wasm

[pymolish-studio](https://github.com/adrian-jasinski/pymolish-studio) in a
web browser. The C++ core and the Python `cmd` layer run as WebAssembly in
[Pyodide](https://pyodide.org); WebGL 2 draws the view. It is a static
page: no server does any work, and nothing is installed.

This is the first step (plan 40b in pymolish-studio): one view that loads
a structure, draws it, rotates, zooms and picks atoms, and a command line
for PyMOL commands. The panels of the desktop window come later (40c).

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
  1tii, which comes with pymolish.
- Drop a PDB, mmCIF, SDF or session file on the view to load it.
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
an atom on a click. `CHROME` names another Chrome binary.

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
Only `index.html`, `app.js`, `LICENSE` and the wheel are published.

## Limits

No threads in the browser: surfaces and ray tracing use one core. Volumes
and anything PyMOL draws with old fixed-function OpenGL are not drawn (the
browser console says which call was skipped). No Qt panels, plugins,
Chat or subprocesses; `fetch` inside PyMOL has no network, use `?pdb=`.

Building the wheel and the core's changes for the browser live in
pymolish-studio (`setup.py`, `layer0/WebGLStubs.*`, `layer0/ShaderMgr.cpp`,
`testing/pyodide/smoke.mjs`).

pymolish-studio contains PyMOL(TM) source code. PyMOL is a trademark of
Schrodinger, LLC; pymolish is an independent fork, not a Schrodinger
product. The page's own code is under the MIT license in `LICENSE`; the
wheel carries pymolish's licenses.
