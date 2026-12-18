// Crops the partner logos out of a screenshot of iLead Climate Action's partner list and saves them to
// public/partners/. Usage:  node scripts/extract-partner-logos.mjs "<path to the screenshot>"
//
// The tile positions below were measured on the 2014 x 212 px screenshot (five white tiles in one row). If you
// use a different screenshot, adjust TILES, or better, save the organisations' official logo files into
// public/partners/ under the same names and skip this script.
// sharp is already installed by Next.js, so this needs nothing extra.

import { mkdir } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

const input = process.argv[2];
if (!input) {
  console.error('Usage: node scripts/extract-partner-logos.mjs "<path to the screenshot>"');
  process.exit(1);
}

// name, left edge and right edge of each white tile, in pixels
const TILES = [
  ["fridays-for-future", 76, 410],
  ["care", 448, 783],
  ["350", 821, 1155],
  ["one", 1193, 1528],
  ["eleven-eleven-twelve", 1566, 1900],
];
const TOP = 33;
const HEIGHT = 135;
const INSET = 3; // stay inside the tile, away from its grey edge

const meta = await sharp(input).metadata();
if (meta.width !== 2014 || meta.height !== 212) {
  console.warn(`Warning: expected a 2014 x 212 screenshot, got ${meta.width} x ${meta.height}. The crops may be off.`);
}

const outDir = path.join("public", "partners");
await mkdir(outDir, { recursive: true });

for (const [name, left, right] of TILES) {
  const file = path.join(outDir, `${name}.png`);
  // Two passes: crop the tile, then trim its white margins (sharp cannot do both in one pipeline).
  const tile = await sharp(input)
    .extract({ left: left + INSET, top: TOP + INSET, width: right - left - 2 * INSET, height: HEIGHT - 2 * INSET })
    .png()
    .toBuffer();
  const info = await sharp(tile)
    .trim({ background: "#ffffff", threshold: 25 })
    .png({ compressionLevel: 9, palette: true, colours: 64 })
    .toFile(file);
  console.log(`${file}  ${info.width} x ${info.height}  ${Math.round(info.size / 1024)} KB`);
}
