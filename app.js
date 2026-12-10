// pymolish in the browser: Pyodide runs the pymolish wheel, WebGL 2 draws its view.
const PYODIDE = "https://cdn.jsdelivr.net/pyodide/v314.0.8/full/";
const WHEEL = "wheels/pymolish-4.106.0-cp314-cp314-pyemscripten_2026_0_wasm32.whl";

const $ = (id) => document.getElementById(id);
const canvas = $("view");
const logEl = $("log");
const line = $("line");

function log(text) {
  if (text.startsWith(" WebGL 2 has no")) return console.debug(text); // one line per old GL call
  logEl.textContent += "\n" + text;
  logEl.scrollTop = logEl.scrollHeight;
}

const t0 = performance.now();
const { loadPyodide } = await import(PYODIDE + "pyodide.mjs");
const py = await loadPyodide({ indexURL: PYODIDE, stdout: log, stderr: log });
await py.loadPackage(["numpy", new URL(WHEEL, location).href]);
py.FS.writeFile("ui.py", await (await fetch("ui.py")).text());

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

import ui
ui.cmd = cmd
`);
const pymol = py.globals.get("_p");
const cmd = py.globals.get("cmd");
const feedback = py.globals.get("_feedback");
const ui = py.globals.get("ui");
window.pymolish = { py, pymol, cmd, ui }; // for the console and tests

// Run a Python call; an error becomes its last line in the log.
function call(fn, ...args) {
  try {
    return fn(...args);
  } catch (err) {
    log(String(err.message ?? err).trim().split("\n").pop());
  }
}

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
    feedback(); // the same text came through stdout: only empty the core's queue
    refresh();
    downloads();
    $("selecting").value = cmd.get_setting_int("mouse_selection_mode");
    rock.ariaPressed = !!cmd.get_setting_int("rock");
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

// Files: dropped on the view, picked with Open, or an entry of the RCSB by its ID.
async function load(name, data) {
  const path = "/tmp/" + name.replace(/[^\w.-]/g, "_");
  py.FS.writeFile(path, new Uint8Array(await data.arrayBuffer()));
  call(cmd.load, path);
}
async function loadFiles(files) {
  for (const file of files) await load(file.name, file);
}
async function getPDB(id) {
  const response = await fetch(`https://files.rcsb.org/download/${id}.cif`);
  if (response.ok) await load(`${id}.cif`, response);
  else log(`${id}: ${response.status} ${response.statusText}`);
}
canvas.addEventListener("dragover", (e) => e.preventDefault());
canvas.addEventListener("drop", (e) => {
  e.preventDefault();
  loadFiles(e.dataTransfer.files);
});
$("files").addEventListener("change", (e) => loadFiles(e.target.files).then(() => (e.target.value = "")));
$("get").addEventListener("submit", (e) => {
  e.preventDefault();
  getPDB($("pdbid").value).catch((err) => log(String(err)));
  $("pdbid").value = "";
});

// What commands write to the working directory (save, png) goes to the browser's downloads.
const cwd = py.FS.cwd();
const saved = new Map(); // name -> time written
function downloads(quiet) {
  for (const name of py.FS.readdir(cwd)) {
    const stat = py.FS.stat(`${cwd}/${name}`);
    if (!py.FS.isFile(stat.mode) || saved.get(name) === +stat.mtime) continue;
    saved.set(name, +stat.mtime);
    if (quiet) continue;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([py.FS.readFile(`${cwd}/${name}`)]));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    log(` Saved ${name} to the browser's downloads.`);
  }
}
downloads(true); // what is there at the start is not the user's

// Menus: rows from ui.py (pymol.menu) as nested popovers. A click outside or Esc closes;
// the arrow keys move, Right opens a submenu, Left leaves it.
let rootMenu;
function showMenu(rows, anchor, parent) {
  const menu = document.createElement("div");
  menu.className = "menu";
  menu.popover = "auto";
  menu.setAttribute("role", "menu");
  let sub; // the open submenu; sub.anchor is its row
  for (const row of rows) {
    if (!row) {
      menu.append(document.createElement("hr"));
      continue;
    }
    if (row.title) {
      const title = document.createElement("div");
      title.className = "title";
      title.textContent = row.text;
      menu.append(title);
      continue;
    }
    const item = document.createElement("button");
    item.setAttribute("role", "menuitem");
    item.textContent = row.text;
    if (row.color) {
      item.className = row.strip ? "swatch strip" : "swatch";
      item.style.setProperty("--swatch", row.color);
    }
    if (row.checked !== undefined) {
      item.setAttribute("role", "menuitemradio");
      item.ariaChecked = row.checked;
    }
    const hasSub = row.sub !== undefined;
    if (hasSub) item.setAttribute("aria-haspopup", "menu");
    item.open = () => {
      if (sub?.matches(":popover-open")) {
        if (sub.anchor === item) return sub;
        sub.hidePopover();
      }
      if (!hasSub) return;
      sub = showMenu(typeof row.sub === "number" ? JSON.parse(ui.submenu(row.sub)) : row.sub, item, menu);
      sub.anchor = item;
      return sub;
    };
    item.addEventListener("pointerenter", () => call(item.open));
    item.addEventListener("click", () => {
      if (row.run === undefined) return call(item.open)?.querySelector("button")?.focus();
      rootMenu.hidePopover();
      if (typeof row.run === "function") call(row.run);
      else call(() => cmd.do.callKwargs(row.run, { echo: 0 }));
    });
    menu.append(item);
  }
  menu.addEventListener("keydown", (e) => {
    const items = [...menu.querySelectorAll(":scope > button")];
    const at = items.indexOf(document.activeElement);
    if (at < 0) return; // the key belongs to a submenu
    if (e.key === "ArrowDown") items[(at + 1) % items.length].focus();
    else if (e.key === "ArrowUp") items[(at - 1 + items.length) % items.length].focus();
    else if (e.key === "ArrowRight") call(items[at].open)?.querySelector("button")?.focus();
    else if (e.key === "ArrowLeft" && parent) {
      menu.hidePopover();
      anchor.focus();
    } else return;
    e.preventDefault();
  });
  menu.addEventListener("toggle", (e) => {
    if (e.newState !== "closed") return;
    menu.remove();
    if (parent) anchor.ariaExpanded = "false";
  });
  (parent ?? document.body).append(menu);
  menu.showPopover();
  if (parent) anchor.ariaExpanded = "true"; // the row stays lit while its submenu is open
  // under the button, or beside the row of the parent menu, on the side with room
  const a = anchor.getBoundingClientRect();
  const { offsetWidth: w, offsetHeight: h } = menu;
  let x = parent ? a.right : a.left;
  if (parent && x + w > innerWidth) x = parent.getBoundingClientRect().left - w;
  menu.style.left = Math.max(0, Math.min(x, innerWidth - w)) + "px";
  menu.style.top = Math.max(0, Math.min(parent ? a.top : a.bottom, innerHeight - h)) + "px";
  if (!parent) {
    rootMenu = menu;
    menu.querySelector("button")?.focus();
  }
  return menu;
}
const pyMenu = (json, anchor) => json && showMenu(JSON.parse(json), anchor);

// Toolbar. Its icons are the desktop's, from the wheel; they take the color of the text.
for (const el of document.querySelectorAll("[data-icon]")) el.insertAdjacentHTML("afterbegin", ui.icon(el.dataset.icon));
const rock = document.querySelector('[data-do="rock"]');
const SAVE = ["Session (.pse)", "Picture (.png)", "Structure (.cif)", "Structure (.pdb)"].map(
  (text) => ({ text, run: () => ui.save(text.match(/\.(\w+)/)[1]) }),
);
const actions = {
  open: () => $("files").click(),
  save: (button) => showMenu(SAVE, button),
  none: () => ui.select_nothing(),
  undo: () => cmd.undo(),
  redo: () => cmd.redo(),
  zoom: () => ui.zoom(),
  orient: () => ui.orient(),
  rock: () => cmd.rock(),
  presets: (button) => pyMenu(ui.presets(), button),
  palette: (button) => pyMenu(ui.palettes(), button),
  background: (button) => pyMenu(ui.backgrounds(), button),
};
$("bar").addEventListener("click", (e) => {
  const button = e.target.closest("button");
  if (button?.dataset.do) call(actions[button.dataset.do], button);
  else if (button?.dataset.select)
    call(ui.quick_select, button.dataset.select, button.dataset.what, e.shiftKey, e.ctrlKey || e.metaKey);
});
$("selecting").addEventListener("change", (e) => call(cmd.set, "mouse_selection_mode", +e.target.value));

// Objects panel: one row per object and selection, members of a group indented. A click on
// the name shows or hides, a double click zooms, Delete deletes; A S H L C open pymol.menu.
const list = $("objects");
const LETTERS = ["Action", "Show", "Hide", "Label", "Color"];
let drawn = ""; // the rows as drawn
function refresh() {
  const json = call(ui.rows);
  if (!json || json === drawn) return;
  const rows = JSON.parse(json);
  const same = (a, b) => a.length === b.length && a.every((r, i) => r[0] === b[i][0] && r[1] === b[i][1] && r[3] === b[i][3]);
  if (!same(rows, JSON.parse(drawn || "[]"))) {
    // a new list would lose the keyboard's place: find it again by row and button
    const active = document.activeElement;
    const place = list.contains(active) && [active.closest("li").dataset.name, active.dataset.menu];
    list.replaceChildren(
      ...rows.map(([name, kind, , depth, buttons]) => {
        const li = document.createElement("li");
        Object.assign(li.dataset, { name, kind });
        li.style.setProperty("--depth", depth);
        const row = document.createElement("button");
        row.className = "name";
        row.textContent = kind === "selection" ? `(${name})` : name;
        row.title = "Click to show or hide, double-click to zoom";
        li.append(row);
        buttons.forEach((on, i) => {
          const b = document.createElement(on ? "button" : "span");
          if (on) Object.assign(b, { textContent: LETTERS[i][0], title: LETTERS[i] }).dataset.menu = i;
          li.append(b);
        });
        return li;
      }),
    );
    if (place)
      [...list.children]
        .find((li) => li.dataset.name === place[0])
        ?.querySelector(place[1] ? `[data-menu="${place[1]}"]` : ".name")
        ?.focus();
  }
  rows.forEach(([, , enabled], i) => {
    list.children[i].classList.toggle("off", !enabled);
    list.children[i].firstChild.ariaPressed = enabled;
  });
  drawn = json;
  applyFilter();
}
function applyFilter() {
  // a group stays while a member matches: rows come parents first, so walk back
  const text = $("filter").value.toLowerCase();
  let keep = 0; // a row above with less depth than this is a group of a row that stays
  for (const li of [...list.children].reverse()) {
    const depth = +li.style.getPropertyValue("--depth");
    li.hidden = !(li.dataset.name.toLowerCase().includes(text) || depth < keep);
    if (!li.hidden) keep = depth;
  }
}
$("filter").addEventListener("input", applyFilter);
const rowOf = (e) => e.target.closest("li")?.dataset;
list.addEventListener("click", (e) => {
  const { name, kind } = rowOf(e) ?? {};
  const button = e.target.closest("button");
  if (!button) return;
  if (button.dataset.menu) pyMenu(call(ui.menu, name, kind, +button.dataset.menu), button);
  else call(ui.toggle, name);
  refresh();
});
list.addEventListener("dblclick", (e) => {
  if (!e.target.closest(".name")) return;
  call(ui.zoom_row, rowOf(e).name); // its first click hid the row: show it, then zoom
  refresh();
});
list.addEventListener("keydown", (e) => {
  const { name, kind } = rowOf(e) ?? {};
  if (e.key !== "Delete" || !name || kind === "all") return;
  if (kind === "object:group" && !confirm(`Delete the group "${name}" and everything inside it?`)) return;
  call(cmd.delete, name);
  refresh();
});
// "rename" in the A menus: asked here instead of typed into the view
py.pyimport("pymol.menu").rename_hook = (name) => {
  const to = prompt(`New name for ${name}`, name);
  if (to && to !== name) call(cmd.set_name, name, to);
  return true;
};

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
  call(cmd.do, text);
});
line.addEventListener("keydown", (e) => {
  if (e.key === "ArrowUp" && at > 0) line.value = history[--at];
  else if (e.key === "ArrowDown" && at < history.length) line.value = history[++at] ?? "";
  else return;
  e.preventDefault();
});

// ?pdb=1abc fetches that entry from the RCSB; without it, a structure shipped with pymolish:
// HIV protease, two chains with an inhibitor between them, for the binding presets.
const id = new URLSearchParams(location.search).get("pdb");
if (id && /^\w{4}$/.test(id)) {
  await getPDB(id);
} else {
  cmd.load("$PYMOL_DATA/tut/1hpv.pdb");
}

line.disabled = false;
line.focus();
log(`Ready in ${((performance.now() - t0) / 1000).toFixed(1)} s.`);
requestAnimationFrame(frame);
