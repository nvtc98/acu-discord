import { readFile } from "node:fs/promises";
import { expect, test } from "vitest";
import { withVersions } from "../scripts/activity-page";

const addresses = (html: string) => [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]);

test("the page asks for its script and styles under a new address whenever they change", async () => {
  const html = await readFile("src/activity/index.html", "utf8");
  const build = (script: string) =>
    addresses(withVersions(html, { "/activity/main.js": script, "/activity/style.css": "body {}" }));

  const [style, script] = build("one");
  // Everything the page loads is versioned, or Discord's four-hour cache could serve an old copy.
  for (const address of [style, script]) expect(address).toMatch(/^\/activity\/[\w.]+\?v=[0-9a-f]{12}$/);
  expect(build("one")).toEqual([style, script]);
  expect(build("two")).toEqual([style, expect.not.stringContaining(script)]);
});

test("a page that no longer loads a built file stops the build", () => {
  expect(() => withVersions("<html></html>", { "/activity/main.js": "" })).toThrow("/activity/main.js");
});
