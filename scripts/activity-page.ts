/** Builds what the Activity page needs into public/activity: the script, and small copies of art, frames and fonts. */
import { createHash } from "node:crypto";
import { copyFile, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, parse } from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { build } from "esbuild";
import { COLLECTIBLE_CARDS } from "../src/data/cards";
import { ASSETS_DIR } from "../src/paths";

const PAGE = "public/activity";
const GEN = join(PAGE, "gen");
const IMAGES = [".png", ".webp", ".jpg", ".jpeg"];
const isImage = (file: string) => IMAGES.includes(parse(file).ext.toLowerCase());

async function shrink(from: string, to: string, width: number, quality: number): Promise<void> {
  const image = await loadImage(from);
  const scale = Math.min(1, width / image.width);
  const canvas = createCanvas(Math.round(image.width * scale), Math.round(image.height * scale));
  canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
  await writeFile(to, await canvas.encode("webp", quality));
}

export async function buildPageAssets(): Promise<void> {
  await rm(GEN, { recursive: true, force: true });
  for (const folder of ["cards", "frames", "portraits", "fonts"]) await mkdir(join(GEN, folder), { recursive: true });
  for (const file of (await readdir(join(ASSETS_DIR, "cards"))).filter(isImage))
    await shrink(join(ASSETS_DIR, "cards", file), join(GEN, "cards", `${parse(file).name}.webp`), 480, 82);
  for (const file of (await readdir(join(ASSETS_DIR, "portraits"))).filter(isImage))
    await shrink(join(ASSETS_DIR, "portraits", file), join(GEN, "portraits", `${parse(file).name}.webp`), 256, 85);
  for (const file of await readdir(join(ASSETS_DIR, "frames"))) {
    const variant = /^variant-(.+)\.png$/.exec(file)?.[1];
    if (variant) await shrink(join(ASSETS_DIR, "frames", file), join(GEN, "frames", `${variant}.webp`), 480, 90);
  }
  await shrink(join(ASSETS_DIR, "frames", "botuoi", "frame.png"), join(GEN, "frames", "botuoi.webp"), 480, 90);
  for (const font of ["Philosopher-Bold.ttf", "Aleo-Bold.ttf", "Aleo-Regular.ttf"])
    await copyFile(join(ASSETS_DIR, "fonts", font), join(GEN, "fonts", font));
}

/**
 * Puts a fingerprint of the script and the styles in their addresses. Discord lets browsers keep both for four
 * hours, whatever Vercel says, and an old script cannot talk to a newer server. It never keeps the page itself.
 */
export function withVersions(html: string, files: Record<string, string | Buffer>): string {
  for (const [address, content] of Object.entries(files)) {
    if (!html.includes(`"${address}"`)) throw new Error(`The page does not load ${address}`);
    const version = createHash("sha256").update(content).digest("hex").slice(0, 12);
    html = html.replace(`"${address}"`, `"${address}?v=${version}"`);
  }
  return html;
}

/** `dev` leaves out Discord's sign-in, for scripts/dev-activity.ts. */
export async function buildPageScript({ dev = false } = {}): Promise<void> {
  const art = (await readdir(join(ASSETS_DIR, "cards"))).filter(isImage).map((file) => parse(file).name);
  await build({
    entryPoints: ["src/activity/main.ts"],
    outfile: join(PAGE, "main.js"),
    bundle: true,
    minify: !dev,
    sourcemap: dev && "inline",
    platform: "browser",
    format: "esm",
    target: "es2022",
    define: { __ART__: JSON.stringify(art), __CARDS__: JSON.stringify(COLLECTIBLE_CARDS), __DEV__: String(dev) },
  });
  const html = withVersions(await readFile("src/activity/index.html", "utf8"), {
    "/activity/main.js": await readFile(join(PAGE, "main.js")),
    "/activity/style.css": await readFile(join(PAGE, "style.css")),
  });
  await writeFile("public/index.html", html);
}
