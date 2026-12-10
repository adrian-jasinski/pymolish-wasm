import puppeteer from "puppeteer-core";
const lines = process.argv.slice(2);
const browser = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome", args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const page = await browser.newPage();
await page.setViewport({ width: 600, height: 520 });
await page.evaluateOnNewDocument(() => {
  for (const name of Object.getOwnPropertyNames(WebGL2RenderingContext.prototype).filter((n) => typeof Object.getOwnPropertyDescriptor(WebGL2RenderingContext.prototype, n).value === "function" && n !== "getError")) {
    const orig = WebGL2RenderingContext.prototype[name];
    WebGL2RenderingContext.prototype[name] = function (...a) {
      const r = orig.apply(this, a);
      const e = orig === WebGL2RenderingContext.prototype.getError ? 0 : this.getError();
      if (e) console.log(`BAD ${name}(${a.slice(0, 4).map((x) => typeof x === "number" ? "0x" + x.toString(16) : typeof x).join(",")}) -> 0x${e.toString(16)}\n` + new Error().stack.split("\n").slice(2, 7).join("\n"));
      return r;
    };
  }
});
const logs = [];
page.on("console", (m) => logs.push(m.text()));
await page.goto("http://127.0.0.1:8765/?pdb=1crn");
await page.waitForFunction(() => /Ready in/.test(document.getElementById("log").textContent), { timeout: 180000 });
await new Promise((r) => setTimeout(r, 1000));
const n0 = logs.length;
console.log("startup:", [...new Set(logs.filter((l) => l.startsWith("BAD")).map((l) => l.split("\n")[0]))].join(" ; "));
await page.evaluate((lines) => { for (const l of lines) window.pymolish.cmd.do(l); }, lines);
await new Promise((r) => setTimeout(r, 2000));
for (const l of [...new Set(logs.slice(n0).filter((l) => l.startsWith("BAD")))].slice(0, 4)) console.log(l);
await browser.close();
