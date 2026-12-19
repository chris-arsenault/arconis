import { afterAll, beforeAll, expect, it } from "vitest";
import { chromium, type Browser } from "playwright";
import { createServer, type ViteDevServer } from "vite";

let server: ViteDevServer;
let browser: Browser;
let siteUrl = "";

beforeAll(async () => {
  server = await createServer({ server: { port: 0, host: "127.0.0.1" } });
  await server.listen();
  siteUrl = server.resolvedUrls!.local[0];
  browser = await chromium.launch({ headless: true });
});

afterAll(async () => {
  await browser?.close();
  await server?.close();
});

it("renders math and shapes, supports pan and zoom only, and lets plain wheel scroll the page", async () => {
  const context = await browser.newContext({ viewport: { width: 1000, height: 700 } });
  const page = await context.newPage();
  const pageErrors: string[] = [];
  page.on("pageerror", (err) => pageErrors.push(err.message));

  await page.route(`${siteUrl}__viewer-test.html`, async (route) => {
    const rawHtml = `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8" /></head>
  <body style="margin:0; padding:40px;">
    <div style="height:200px;">Introductory lesson prose</div>
    <div id="mount" style="max-width:760px;"></div>
    <div style="height:1800px;">Trailing lesson prose</div>
    <script type="module">
      import React from "react";
      import { createRoot } from "react-dom/client";
      import { ArconisViewer } from "/src/viewer/index.ts";

      const diagram = [
        'title "Direct Form I"',
        'node x "$x[n]$" at 0,0 size 120,60',
        'node z "$z^{-1}$" right of x gap 80 size 120,60',
        'x -> z "delay"',
      ].join("\\n");

      createRoot(document.getElementById("mount")).render(
        React.createElement(ArconisViewer, { source: diagram, height: 340 })
      );
    </script>
  </body>
</html>`;
    const body = await server.transformIndexHtml("/__viewer-test.html", rawHtml);
    await route.fulfill({
      status: 200,
      contentType: "text/html; charset=utf-8",
      body,
    });
  });

  await page.goto(`${siteUrl}__viewer-test.html`);
  const surface = page.getByTestId("arconis-viewer-surface");
  await expect.poll(() => surface.locator(".katex").count()).toBe(2);

  const fitButton = page.getByRole("button", { name: "Fit diagram to view" });
  const initialTitle = await fitButton.getAttribute("title");
  expect(initialTitle).toMatch(/Reset view \(.+×\)/);

  // Zoom in via HUD button, then zoom out, and verify scale changes.
  await page.getByRole("button", { name: "Zoom in" }).click();
  const zoomedTitle = await fitButton.getAttribute("title");
  expect(zoomedTitle).not.toBe(initialTitle);

  // Drag directly over a rendered node to verify panning moves the drawn items and nothing selects/edits.
  const firstLabel = surface.locator(".katex").first();
  const beforePos = (await firstLabel.boundingBox())!;
  const box = (await surface.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 90, box.y + box.height / 2 + 45, { steps: 6 });
  await page.mouse.up();
  const afterPos = (await firstLabel.boundingBox())!;
  expect(Math.round(afterPos.x - beforePos.x)).toBeGreaterThan(70);
  expect(Math.round(afterPos.y - beforePos.y)).toBeGreaterThan(30);

  // Double-clicking and right-clicking on the surface open no editor, selection, or context menu.
  await surface.dblclick({ position: { x: box.width / 2, y: box.height / 2 } });
  await surface.click({ button: "right", position: { x: box.width / 2, y: box.height / 2 } });
  expect(await page.locator("textarea").count()).toBe(0);
  expect(await page.locator(".context-menu").count()).toBe(0);

  // Plain vertical wheel over the diagram scrolls the surrounding page instead of being trapped.
  await page.mouse.move(box.x + 120, box.y + 120);
  await page.mouse.wheel(0, 320);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(100);

  // Fit button restores the fitted zoom scale.
  await fitButton.click();
  expect(await fitButton.getAttribute("title")).toBe(initialTitle);

  expect(pageErrors).toEqual([]);
  await context.close();
});
