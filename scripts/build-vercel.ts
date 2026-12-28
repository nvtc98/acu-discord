/**
 * Vercel build step: bundles the functions into dist/ and the Activity page into public/, and makes smaller copies of the card art. The
 * originals are far over the function size limit, and the renderer never draws art wider than 640 px.
 */
import { copyFile, mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { join, parse } from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { build } from "esbuild";
import { ASSETS_DIR, BUILD_ASSETS_DIR } from "../src/paths";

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

await build({
  entryPoints: ["src/serverless/vercel.ts", "src/serverless/vercel-say.ts", "src/serverless/vercel-activity.ts"],
  outdir: "dist",
  bundle: true,
  packages: "external",
  platform: "node",
  format: "esm",
  target: "node20",
});

const page = "public/activity";
await build({
  entryPoints: ["src/activity/main.ts"],
  outfile: join(page, "main.js"),
  bundle: true,
  minify: true,
  platform: "browser",
  format: "esm",
  target: "es2022",
});
await copyFile(join(ASSETS_DIR, "fonts", "Philosopher-Bold.ttf"), join(page, "Philosopher-Bold.ttf"));
console.log(`Built dist/, the Activity page and ${count} card images.`);
