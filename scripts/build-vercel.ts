/**
 * Vercel build step: bundles the functions into dist/ and the Activity page into public/, and makes smaller copies of the card art. The
 * originals are far over the function size limit, and the renderer never draws art wider than 640 px.
 */
import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { join, parse } from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { build } from "esbuild";
import { ASSETS_DIR, BUILD_ASSETS_DIR } from "../src/paths";
import { buildPageAssets, buildPageScript } from "./activity-page";

const WIDTH = 640;

await rm(BUILD_ASSETS_DIR, { recursive: true, force: true });
const out = join(BUILD_ASSETS_DIR, "cards");
await mkdir(out, { recursive: true });
let count = 0;
for (const file of await readdir(join(ASSETS_DIR, "cards"))) {
  const { name, ext } = parse(file);
  if (![".png", ".webp", ".jpg", ".jpeg"].includes(ext.toLowerCase())) continue;
  const image = await loadImage(join(ASSETS_DIR, "cards", file));
  const scale = Math.min(1, WIDTH / image.width);
  const canvas = createCanvas(Math.round(image.width * scale), Math.round(image.height * scale));
  canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
  await writeFile(join(out, `${name}.webp`), await canvas.encode("webp", 90));
  count++;
}

await rm("dist", { recursive: true, force: true });
const functions = {
  outdir: "dist",
  bundle: true,
  packages: "external",
  platform: "node",
  format: "esm",
  target: "node20",
} as const;
await build({ ...functions, entryPoints: ["src/serverless/vercel.ts", "src/serverless/vercel-say.ts"] });
// Split, so that the chat (and discord.js with it) is a file of its own that loads only when needed.
await build({ ...functions, entryPoints: ["src/serverless/vercel-activity.ts"], splitting: true });

await Promise.all([buildPageAssets(), buildPageScript()]);
console.log(`Built dist/, the Activity page and ${count} card images.`);
