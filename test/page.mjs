// Open the page in headless Chrome: it must start, draw, rotate on a drag and
// pick an atom on a click; then the Objects panel, its menus and the toolbar.
// Needs the wheel named in app.js in wheels/.
//   npm install && npm test        (Chrome: $CHROME, else /usr/bin/google-chrome)
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";

const root = fileURLToPath(new URL("..", import.meta.url));
const types = { ".html": "text/html", ".js": "text/javascript", ".py": "text/plain", ".whl": "application/zip" };
const server = createServer(async (req, res) => {
  const path = normalize(join(root, decodeURIComponent(new URL(req.url, "http://h").pathname)));
  try {
    if (!path.startsWith(root)) throw new Error("outside");
    const file = path.endsWith("/") ? path + "index.html" : path;
    const body = await readFile(file);
    res.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream" });
    res.end(body);
  } catch {
    res.writeHead(404).end();
  }
}).listen(0, "127.0.0.1");
await new Promise((r) => server.once("listening", r));

const browser = await puppeteer.launch({
  executablePath: process.env.CHROME ?? "/usr/bin/google-chrome",
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
});
const failures = [];
const check = (ok, what) => (ok ? console.log("ok:", what) : failures.push(what));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1100, height: 700 });
  page.on("pageerror", (e) => failures.push(`page error: ${e}`));
  await page.goto(process.env.BASE_URL ?? `http://127.0.0.1:${server.address().port}/`);
  await page.waitForFunction(
    () => /Ready in|no WebGL 2/.test(document.getElementById("log").textContent),
    { timeout: 180000 },
  );
  await wait(1000);
  const log = () => page.$eval("#log", (e) => e.textContent);
  check(!/Error|no WebGL 2/.test(await log()), "starts without errors");

  // share of the view that is not background, drawn and read in one task
  const covered = () =>
    page.evaluate(() => {
      const gl = document.getElementById("view").getContext("webgl2");
      window.pymolish.pymol.draw();
      const { width, height } = gl.canvas;
      const px = new Uint8Array(width * height * 4);
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, px);
      let n = 0;
      for (let i = 0; i < px.length; i += 4) n += px[i] + px[i + 1] + px[i + 2] > 30;
      return n / (width * height);
    });
  const share = await covered();
  check(share > 0.05, `draws the structure (${(100 * share).toFixed(0)} % of the view)`);

  const view = () => page.evaluate(() => window.pymolish.cmd.get_view().toJs());
  const before = await view();
  const box = await (await page.$("#view")).boundingBox();
  const [cx, cy] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(cx + 10 * i, cy);
  await page.mouse.up();
  const after = await view();
  check(before.some((v, i) => i < 9 && Math.abs(v - after[i]) > 0.01), "a drag rotates");

  await wait(500); // sooner after the drag, the click can count as the second of a double click
  await page.mouse.click(cx, cy);
  await wait(1000);
  check((await log()).match(/You clicked/g)?.length === 1, "a click picks an atom, said once in the log");

  for (const rep of ["spheres", "surface"]) {
    await page.evaluate((rep) => window.pymolish.cmd.show_as(rep), rep);
    const s = await covered();
    check(s > 0.05, `draws ${rep} (${(100 * s).toFixed(0)} % of the view)`);
  }

  // The panel follows the core a few times a second: settle() waits for that.
  const settle = () => wait(600);
  const py = (code) =>
    page.evaluate((code) => JSON.parse(window.pymolish.py.runPython(`import json; json.dumps(${code})`)), code);
  const shown = () => py("cmd.get_names('objects', enabled_only=1)");
  const names = () =>
    page.$$eval("#objects li:not([hidden])", (l) => l.map((li) => li.dataset.name).join(" "));
  const row = (name, button) => `#objects li[data-name="${name}"] ${button ?? ".name"}`;
  const focused = () => page.evaluate(() => document.activeElement.textContent);
  // a row of the innermost open menu, by its text
  const item = async (text) =>
    (
      await page.evaluateHandle(
        (text) => [...document.querySelectorAll(".menu:popover-open > button")].findLast((b) => b.textContent === text),
        text,
      )
    ).asElement();

  const start = await py("[cmd.count_atoms('organic'), cmd.get_chains('polymer')]");
  check(
    start[0] > 0 && start[1].length === 2,
    `the structure at the start has a ligand and two chains, for the binding presets (${JSON.stringify(start)})`,
  );

  // Objects panel
  await page.evaluate(() => {
    const { cmd } = window.pymolish;
    cmd.show_as("cartoon");
    cmd.group("grp", "1hpv");
    cmd.pseudoatom("extra");
  });
  await settle();
  check((await names()) === "all sele grp 1hpv extra", `rows in panel order (${await names()})`);
  check(
    (await page.$eval(row("1hpv"), (b) => getComputedStyle(b.parentNode).paddingLeft)) !== "0px",
    "a member of a group is indented",
  );
  await page.click(row("1hpv"));
  check(!(await shown()).includes("1hpv"), "a click on a row hides the object");
  check(await page.$eval(row("1hpv"), (b) => b.parentNode.classList.contains("off")), "and dims the row");
  await page.click(row("1hpv"), { count: 2 });
  check((await shown()).includes("1hpv"), "a double click shows it");
  await page.type("#filter", "HPV");
  check((await names()) === "grp 1hpv", `the filter keeps a match and its group (${await names()})`);
  await page.$eval("#filter", (f) => ((f.value = ""), f.dispatchEvent(new Event("input"))));

  // menus, with the mouse and with the keyboard alone
  await page.click(row("1hpv", '[data-menu="1"]'));
  await (await item("lines")).click();
  await settle();
  check((await py("cmd.count_atoms('1hpv and rep lines')")) > 0, "S > lines shows lines");
  check((await page.$$(".menu")).length === 0, "the menu closes after a choice");
  await page.focus(row("1hpv", '[data-menu="2"]'));
  await page.keyboard.press("Enter");
  const first = await focused();
  for (let i = 0; i < 12 && (await focused()) !== "lines"; i++) await page.keyboard.press("ArrowDown");
  check(first === "everything" && (await focused()) === "lines", "Enter opens a menu, the arrow keys move in it");
  await page.keyboard.press("Enter");
  await settle();
  check((await py("cmd.count_atoms('1hpv and rep lines')")) === 0, "H > lines by keyboard hides them");
  check((await focused()) === "H", "and the keyboard is back on the button");
  await page.click(row("1hpv", '[data-menu="0"]'));
  await page.hover(".menu:popover-open > button[aria-haspopup]");
  check((await page.$$(".menu .menu:popover-open > button")).length > 0, "a submenu opens under the pointer");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  check((await page.$$(".menu:popover-open")).length === 0, "Esc closes the menus");

  page.once("dialog", (dialog) => dialog.accept("renamed"));
  await page.click(row("extra", '[data-menu="0"]'));
  await (await item("rename object")).click();
  await settle();
  check((await names()) === "all sele grp 1hpv renamed", `rename asks for the name (${await names()})`);
  await page.focus(row("renamed"));
  await page.keyboard.press("Delete");
  check((await names()) === "all sele grp 1hpv", "the Delete key deletes the row");

  // toolbar
  check(
    await page.$$eval("#bar [data-icon]", (all) => all.length === 11 && all.every((e) => e.firstElementChild?.matches("svg"))),
    "the toolbar buttons have their icons",
  );
  await page.click('[data-select="polymer.protein"]');
  check(
    (await py("cmd.count_atoms('sele')")) === (await py("cmd.count_atoms('polymer.protein')")),
    "P selects the protein",
  );
  await page.click('[data-do="none"]');
  check((await py("cmd.count_atoms('sele')")) === 0, "None selects nothing");
  await page.select("#selecting", "2");
  check((await py("cmd.get_setting_int('mouse_selection_mode')")) === 2, "the list sets what a click selects");

  const atoms = "cmd.count_atoms('rep sticks or rep lines or rep spheres')";
  const plain = await py(atoms);
  await page.click('[data-do="presets"]');
  await (await item("atoms and bonds")).hover();
  await page.click(".menu .menu:popover-open > button");
  await settle();
  check((await py(atoms)) > plain, "a preset changes the look");
  await page.click('[data-do="undo"]');
  await settle();
  check((await py(atoms)) === plain, "Undo takes it back");
  // rows of 4.105.0
  await page.click('[data-do="presets"]');
  await (await item("cartoon")).hover();
  await (await item("wired cylinders")).click();
  await settle();
  check((await py("cmd.count_atoms('rep cartoon')")) > 0 && !/Error/.test(await log()), "Presets > cartoon > wired cylinders runs");
  await page.click('[data-do="presets"]');
  await (await item("theme (colors and background)")).hover();
  await (await item("forest")).click();
  await settle();
  check((await py("cmd.get_setting_int('bg_gradient')")) === 1, "Presets > theme > forest sets its background");
  // Palette and Background: the row in use is checked when the menu opens again
  const checked = async (button) => {
    await page.click(`[data-do="${button}"]`);
    const text = await page.$$eval('.menu [aria-checked="true"]', (l) => l.map((b) => b.textContent).join());
    await page.keyboard.press("Escape");
    return text;
  };
  const carbon = "cmd.get_color_tuple(cmd.get_object_color_index('1hpv'))";
  const green = await py(carbon);
  check((await checked("palette")) === "PyMOL default", "Palette marks the PyMOL order at the start");
  await page.click('[data-do="palette"]');
  await (await item("Vivid (dark background)")).click();
  await settle();
  const vivid = (await py(carbon)).map((v) => Math.round(255 * v));
  check(
    String(vivid) === "0,230,118" && String(green) !== String(await py(carbon)),
    `Palette > Vivid recolors the object with its first color (${vivid})`,
  );
  check((await checked("palette")) === "Vivid (dark background)", "and is the checked row");
  // the row of 4.108.0: one color of a palette, which need not be the active one
  await page.click(row("1hpv", '[data-menu="4"]'));
  await (await item("palettes")).hover();
  await (await item("deep")).hover();
  await (await item("03")).click();
  await settle();
  check(
    (await py("cmd.count_atoms('1hpv and color 0x2e7d32')")) === (await py("cmd.count_atoms('1hpv')")),
    "C > palettes > deep > 03 gives all atoms that color",
  );
  check((await checked("palette")) === "Vivid (dark background)", "and the active palette stays");
  await page.click('[data-do="background"]');
  await (await item("Sky")).click();
  await settle();
  const sky = await covered();
  check(
    (await py("[cmd.get_setting_int('bg_gradient'), cmd.get('bg_rgb_bottom')]")).join() === "1,0xffffff" && sky > 0.95,
    `Background > Sky draws its gradient (${(100 * sky).toFixed(0)} % of the view is light)`,
  );
  check((await checked("background")) === "Sky", "and is the checked row");
  await page.click('[data-do="background"]');
  await (await item("Black")).click();
  await settle();
  check((await py("cmd.get_setting_int('bg_gradient')")) === 0 && (await covered()) < 0.9, "Background > Black is plain black again");

  await page.click('[data-do="rock"]');
  await settle();
  check((await page.$eval('[data-do="rock"]', (b) => b.ariaPressed)) === "true", "Rock is lit while the view rocks");
  await page.click('[data-do="rock"]');

  await page.click('[data-do="zoom"]');
  await wait(2000);
  const fitted = (await view())[11];
  await page.evaluate(() => window.pymolish.cmd.move("z", -200));
  await page.click('[data-do="zoom"]');
  await wait(2000);
  const again = (await view())[11];
  check(Math.abs(again - fitted) < 1, `Zoom fits the view (${fitted.toFixed(1)}, ${again.toFixed(1)})`);

  // files: out as downloads, in through Open and Get
  await page.evaluate(() => {
    window.saved = [];
    HTMLAnchorElement.prototype.click = async function () {
      const blob = await (await fetch(this.href)).blob();
      window.saved.push(`${this.download} ${blob.size > 500}`);
    };
  });
  for (const kind of ["Session (.pse)", "Picture (.png)", "Structure (.cif)"]) {
    await page.click('[data-do="save"]');
    await (await item(kind)).click();
    await wait(1000);
  }
  await page.evaluate(() => window.pymolish.cmd.do("save typed.pdb"));
  await wait(1000);
  const saved = await page.evaluate(() => window.saved.join(", "));
  check(
    saved === "1hpv.pse true, 1hpv.png true, 1hpv.cif true, typed.pdb true",
    `Save and the save command hand files to the browser (${saved})`,
  );

  const [chooser] = await Promise.all([page.waitForFileChooser(), page.click('[data-do="open"]')]);
  await chooser.accept([fileURLToPath(new URL("water.pdb", import.meta.url))]);
  await settle();
  check((await names()).endsWith(" water"), `Open loads a file (${await names()})`);
  await page.type("#pdbid", "1crn");
  await page.keyboard.press("Enter");
  await page.waitForSelector('#objects li[data-name="1crn"]', { timeout: 30000 }).catch(() => {});
  check((await names()).endsWith(" 1crn"), `Get loads an entry of the RCSB (${await names()})`);

  await page.setViewport({ width: 480, height: 800 });
  await settle();
  const narrow = await page.evaluate(() => ({
    wide: document.documentElement.scrollWidth - innerWidth,
    view: document.getElementById("view").clientHeight,
  }));
  check(narrow.wide <= 0 && narrow.view > 150, `a narrow window keeps the view (${JSON.stringify(narrow)})`);
  check(!/Error/.test(await log()), "no errors after all that");
} finally {
  await browser.close();
  server.close();
}
if (failures.length) {
  console.log("FAILED:", failures.join("; "));
  process.exit(1);
}
