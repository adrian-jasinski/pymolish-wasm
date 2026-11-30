// Open the page in headless Chrome: it must start, draw, rotate on a drag and
// pick an atom on a click. Needs the wheel named in app.js in wheels/.
//   npm install && npm test        (Chrome: $CHROME, else /usr/bin/google-chrome)
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";

const root = fileURLToPath(new URL("..", import.meta.url));
const types = { ".html": "text/html", ".js": "text/javascript", ".whl": "application/zip" };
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
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 800, height: 600 });
  await page.goto(process.env.BASE_URL ?? `http://127.0.0.1:${server.address().port}/`);
  await page.waitForFunction(
    () => /Ready in|no WebGL 2/.test(document.getElementById("log").textContent),
    { timeout: 180000 },
  );
  await new Promise((r) => setTimeout(r, 1000));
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

  const view = () => page.evaluate(() => window.pymolish.cmd.get_view().toJs().slice(0, 9));
  const before = await view();
  await page.mouse.move(400, 250);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(400 + 10 * i, 250);
  await page.mouse.up();
  const after = await view();
  check(before.some((v, i) => Math.abs(v - after[i]) > 0.01), "a drag rotates");

  await page.mouse.click(400, 250);
  await new Promise((r) => setTimeout(r, 1000));
  check(/You clicked/.test(await log()), "a click picks an atom");

  for (const rep of ["spheres", "surface"]) {
    await page.evaluate((rep) => window.pymolish.cmd.show_as(rep), rep);
    const s = await covered();
    check(s > 0.05, `draws ${rep} (${(100 * s).toFixed(0)} % of the view)`);
  }
  check(!/Error/.test(await log()), "no errors after all that");
} finally {
  await browser.close();
  server.close();
}
if (failures.length) {
  console.log("FAILED:", failures.join("; "));
  process.exit(1);
}
