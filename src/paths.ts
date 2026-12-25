import { fileURLToPath } from "node:url";

/**
 * Folders of the project, found from this file. It sits one level below the root, as does the bundle
 * built for Vercel (`dist/`), so the same relative paths work in both.
 */
export const ASSETS_DIR = fileURLToPath(new URL("../assets", import.meta.url));
export const DATA_DIR = fileURLToPath(new URL("../src/data", import.meta.url));
export const BUILD_ASSETS_DIR = fileURLToPath(new URL("../build-assets", import.meta.url));
