// Renders the logo SVGs in public/brand/ to every PNG the site, Google and Word need.
// Run from web/ after scripts/brand.py:  node scripts/render-brand.mjs
// Uses Playwright's Chromium (set CHROMIUM_PATH to use a specific browser).
import { readFileSync, writeFileSync } from "node:fs";
import { chromium } from "playwright-core";

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const page = await browser.newPage({ deviceScaleFactor: 1 });
const svg = (name) => readFileSync(`public/brand/${name}`, "utf8");

/** Draws `html` on a transparent (or given) background at w×h and saves a PNG. */
async function shoot(html, w, h, out, background = "transparent") {
  await page.setViewportSize({ width: w, height: h });
  await page.setContent(
    `<!doctype html><html><head><style>
      html,body{margin:0;width:${w}px;height:${h}px;background:${background};overflow:hidden}
      svg{display:block;width:100%;height:100%}
    </style></head><body>${html}</body></html>`,
  );
  await page.screenshot({ path: out, omitBackground: background === "transparent" });
  console.log("wrote", out);
}

// The mark, for anywhere a square icon is needed.
for (const size of [16, 32, 48, 64, 128, 192, 256, 512, 1024]) {
  await shoot(svg(size <= 48 ? "mark-small.svg" : "mark.svg"), size, size, `public/brand/mark-${size}.png`);
}
// ICO containers can embed PNG frames, keeping the browser favicon in sync too.
const faviconSizes = [16, 32, 48];
const faviconFrames = faviconSizes.map(size => readFileSync(`public/brand/mark-${size}.png`));
const faviconHeader = Buffer.alloc(6 + 16 * faviconFrames.length);
faviconHeader.writeUInt16LE(1, 2);
faviconHeader.writeUInt16LE(faviconFrames.length, 4);
let frameOffset = faviconHeader.length;
for (let i = 0; i < faviconFrames.length; i++) {
  const entry = 6 + 16 * i;
  faviconHeader[entry] = faviconSizes[i];
  faviconHeader[entry + 1] = faviconSizes[i];
  faviconHeader.writeUInt16LE(1, entry + 4);
  faviconHeader.writeUInt16LE(32, entry + 6);
  faviconHeader.writeUInt32LE(faviconFrames[i].length, entry + 8);
  faviconHeader.writeUInt32LE(frameOffset, entry + 12);
  frameOffset += faviconFrames[i].length;
}
writeFileSync("app/favicon.ico", Buffer.concat([faviconHeader, ...faviconFrames]));
console.log("wrote app/favicon.ico");

// Site icons (Next.js picks these up from app/). Apple rounds the corners itself, so it gets the square.
await shoot(svg("mark.svg"), 512, 512, "app/icon.png");
await shoot(svg("mark-square.svg"), 180, 180, "app/apple-icon.png");
// Word add-in icons.
for (const size of [16, 32, 64, 80]) await shoot(svg(size <= 32 ? "mark-small.svg" : "mark.svg"), size, size, `public/word/icon-${size}.png`);

// Google OAuth consent screen: square, 120×120 px, under 1 MB. Google may show it in a circle,
// so this is the full-bleed version with the glyph inside the circle.
await shoot(svg("mark-square.svg"), 120, 120, "public/brand/google-oauth-logo-120.png");
await shoot(svg("mark-square.svg"), 1024, 1024, "public/brand/mark-square-1024.png");

// Horizontal logos.
const logoRatio = (name) => {
  const [, , w, h] = svg(name).match(/viewBox="([^"]+)"/)[1].split(" ").map(Number);
  return w / h;
};
for (const [name, bg] of [["logo.svg", "transparent"], ["logo-white.svg", "transparent"], ["logo-black.svg", "transparent"]]) {
  const h = 160;
  await shoot(svg(name), Math.round(h * logoRatio(name)), h, `public/brand/${name.replace(".svg", ".png")}`, bg);
}

// Social share image (1200×630), in the site's colours and heading font.
const fraunces = readFileSync("node_modules/@fontsource-variable/fraunces/files/fraunces-latin-full-normal.woff2").toString("base64");
const og = `
  <style>@font-face{font-family:F;src:url(data:font/woff2;base64,${fraunces}) format("woff2");font-weight:100 900}</style>
  <div style="box-sizing:border-box;width:1200px;height:630px;padding:96px;display:flex;flex-direction:column;justify-content:space-between;
              background:#fbf9f5;font-family:'Inter',system-ui,sans-serif;color:#15202e;border-bottom:12px solid #1d3f6e">
    <div style="height:112px">${svg("logo.svg").replace("<svg ", '<svg style="height:112px;width:auto" ')}</div>
    <div>
      <div style="font-family:F;font-variation-settings:'opsz' 72,'SOFT' 0,'WONK' 0;font-size:66px;font-weight:600;letter-spacing:-0.02em;line-height:1.08">The auto typer for<br>Google Docs and Word</div>
      <div style="font-size:30px;color:#4d5562;margin-top:24px">Your writing, typed in at the pace you choose.</div>
    </div>
  </div>`;
await page.setViewportSize({ width: 1200, height: 630 });
await page.setContent(`<!doctype html><html><body style="margin:0">${og}</body></html>`);
await page.screenshot({ path: "app/opengraph-image.png" });
writeFileSync("app/twitter-image.png", readFileSync("app/opengraph-image.png"));
console.log("wrote app/opengraph-image.png, app/twitter-image.png");

await browser.close();
