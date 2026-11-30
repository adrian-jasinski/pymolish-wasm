// pymolish in the browser: Pyodide runs the pymolish wheel, WebGL 2 draws its view.
const PYODIDE = "https://cdn.jsdelivr.net/pyodide/v314.0.8/full/";
const WHEEL = "wheels/pymolish-4.98.2-cp314-cp314-pyemscripten_2026_0_wasm32.whl";

const canvas = document.getElementById("view");
const logEl = document.getElementById("log");
const line = document.getElementById("line");

function log(text) {
  logEl.textContent += "\n" + text;
  logEl.scrollTop = logEl.scrollHeight;
}

const t0 = performance.now();
const { loadPyodide } = await import(PYODIDE + "pyodide.mjs");
const py = await loadPyodide({ indexURL: PYODIDE, stdout: log, stderr: log });
await py.loadPackage(["numpy", new URL(WHEEL, location).href]);

// The core draws with Emscripten's GL module, into its current context.
const GL = py._module.GL;
const context = GL.createContext(canvas, { majorVersion: 2, alpha: false, antialias: false });
if (!context) {
  log("This browser gives no WebGL 2 context, which pymolish needs to draw.");
  throw new Error("no WebGL 2");
}
GL.makeContextCurrent(context);

py.runPython(`
import pymol, pymol2
pymol.invocation.options.internal_feedback = 0  # the page has its own log
_p = pymol2.SingletonPyMOL()
_p.start()
cmd = _p.cmd

def _feedback():
    return "\\n".join(cmd._get_feedback() or [])
`);
const pymol = py.globals.get("_p");
const cmd = py.globals.get("cmd");
const feedback = py.globals.get("_feedback");
window.pymolish = { py, pymol, cmd }; // for the console and tests

function resize() {
  const dpr = devicePixelRatio || 1;
  const w = Math.round(canvas.clientWidth * dpr);
  const h = Math.round(canvas.clientHeight * dpr);
  if (canvas.width === w && canvas.height === h) return;
  canvas.width = w;
  canvas.height = h;
  cmd.set("display_scale_factor", Math.max(1, Math.round(dpr)));
  pymol.reshape(w, h, 1);
}
new ResizeObserver(resize).observe(canvas);
resize();

let frames = 0;
function frame() {
  if (pymol.idle() || pymol.getRedisplay()) pymol.draw();
  if (++frames % 10 === 0) {
    const text = feedback();
    if (text) log(text);
  }
  requestAnimationFrame(frame);
}

// Mouse: PyMOL's buttons are the browser's (0 left, 1 middle, 2 right), 3 and 4 the wheel.
function xy(e) {
  const r = canvas.getBoundingClientRect();
  const dpr = devicePixelRatio || 1;
  return [Math.round((e.clientX - r.left) * dpr), Math.round((r.bottom - e.clientY) * dpr)];
}
const mods = (e) =>
  (e.shiftKey ? 1 : 0) | (e.ctrlKey || e.metaKey ? 2 : 0) | (e.altKey ? 4 : 0);
canvas.addEventListener("pointerdown", (e) => {
  canvas.setPointerCapture(e.pointerId);
  pymol.button(e.button, 0, ...xy(e), mods(e));
});
canvas.addEventListener("pointerup", (e) => pymol.button(e.button, 1, ...xy(e), mods(e)));
canvas.addEventListener("pointermove", (e) => pymol.drag(...xy(e), mods(e)));
canvas.addEventListener("contextmenu", (e) => e.preventDefault());
canvas.addEventListener(
  "wheel",
  (e) => {
    e.preventDefault();
    const button = e.deltaY < 0 ? 3 : 4;
    pymol.button(button, 0, ...xy(e), mods(e));
    pymol.button(button, 1, ...xy(e), mods(e));
  },
  { passive: false },
);

// Files dropped on the view are loaded.
canvas.addEventListener("dragover", (e) => e.preventDefault());
canvas.addEventListener("drop", async (e) => {
  e.preventDefault();
  for (const file of e.dataTransfer.files) {
    const path = "/tmp/" + file.name.replace(/[^\w.-]/g, "_");
    py.FS.writeFile(path, new Uint8Array(await file.arrayBuffer()));
    cmd.load(path);
  }
});

// Command line, with Up/Down for the earlier lines.
const history = [];
let at = 0;
document.getElementById("cmd").addEventListener("submit", (e) => {
  e.preventDefault();
  const text = line.value.trim();
  line.value = "";
  if (!text) return;
  history.push(text);
  at = history.length;
  try {
    cmd.do(text);
  } catch (err) {
    log(String(err.message ?? err).trim().split("\n").pop());
  }
});
line.addEventListener("keydown", (e) => {
  if (e.key === "ArrowUp" && at > 0) line.value = history[--at];
  else if (e.key === "ArrowDown" && at < history.length) line.value = history[++at] ?? "";
  else return;
  e.preventDefault();
});

// ?pdb=1abc fetches that entry from the RCSB; without it, a structure shipped with pymolish.
const id = new URLSearchParams(location.search).get("pdb");
if (id && /^\w{4}$/.test(id)) {
  const response = await fetch(`https://files.rcsb.org/download/${id}.cif`);
  if (response.ok) {
    py.FS.writeFile(`/tmp/${id}.cif`, new Uint8Array(await response.arrayBuffer()));
    cmd.load(`/tmp/${id}.cif`);
  } else log(`${id}: ${response.status} ${response.statusText}`);
} else {
  cmd.load("$PYMOL_DATA/demo/1tii.pdb");
}

line.disabled = false;
line.focus();
log(`Ready in ${((performance.now() - t0) / 1000).toFixed(1)} s.`);
requestAnimationFrame(frame);
