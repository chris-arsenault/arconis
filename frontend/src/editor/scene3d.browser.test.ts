import { expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import type { Page } from "playwright";
import { browser, open, exportPng, exported, railPanel, openSettings } from "./browserHarness";
import { BOOKSHELF, BOOKSHELF_SCENE } from "../language/woodworkingExample";
import { connectAgent } from "./browserMcp";
import { createRoomId } from "../collaboration/room";

it("drops a 3D view on the sheet and binds a second panel to its scene", async () => {
  const room = createRoomId(),
    options = { viewport: { width: 1600, height: 1000 } };
  const page = await open(await browser.newContext(options), room),
    peer = await open(await browser.newContext(options), room);
  await openSettings(page);
  const settings = page.getByRole("dialog", { name: "Settings", exact: true });
  await settings.getByRole("checkbox", { name: "3D", exact: true }).check();
  await settings.getByRole("button", { name: "Done", exact: true }).click();
  await railPanel(page, "Shapes");
  const stencil = page.getByRole("button", { name: "3D view", exact: true });
  const canvas = page.getByTestId("canvas"),
    panel = page.getByRole("region", { name: "3D view properties" });
  await stencil.dragTo(canvas, { targetPosition: { x: 240, y: 200 } });
  await panel.getByRole("button", { name: "Add solid" }).click();
  const scene = await panel.getByLabel("Scene", { exact: true }).inputValue();
  await stencil.click();
  await canvas.click({ position: { x: 560, y: 350 } });
  await panel.getByLabel("Scene", { exact: true }).fill(scene);
  await panel.getByRole("button", { name: "Set scene" }).click();
  await panel.getByLabel("Size (in) Z", { exact: true }).fill("14");
  await panel.getByRole("button", { name: "Apply solid" }).click();
  const agent = await connectAgent();
  try {
    expect(await agent.call("open_room", { room })).toMatch(/"session_id":"[a-f0-9-]+"/);
    const read = await agent.call("read", { items: ["scene:" + scene] });
    expect(read).toContain("box 12,4,14");
    expect(read.match(/view3d /g)?.length).toBeGreaterThanOrEqual(2);
    await expect.poll(() => images(peer).count()).toBe(2);
  } finally {
    await agent.close();
  }
});

it("updates the bookshelf elevation, overview, joint detail and fitted cut through MCP", async () => {
  const room = createRoomId(),
    page = await open(await browser.newContext(), room);
  const peer = await open(await browser.newContext(), room),
    agent = await connectAgent();
  try {
    expect(await agent.call("open_room", { room })).toMatch(/"session_id":"[a-f0-9-]+"/);
    expect(await agent.call("write", { statements: BOOKSHELF + "\n" + BOOKSHELF_SCENE })).toContain(
      "Done"
    );
    await expect.poll(() => images(page).count()).toBe(2);
    await expect.poll(() => images(peer).count()).toBe(2);
    const overview = await source(page, 0),
      detail = await source(peer, 1);
    const width = (items: Awaited<ReturnType<typeof exported>>["objects"]) =>
      items.find((i) => i.id === "rail_view")?.width;
    expect(width((await exported(peer)).objects)).toBe(41 * 12);
    expect(await agent.call("write", { statements: 'part top panel length "52 in"' })).toContain(
      "Done"
    );
    await expect.poll(() => source(page, 0)).not.toBe(overview);
    await expect.poll(() => source(peer, 1)).not.toBe(detail);
    expect(width((await exported(peer)).objects)).toBe(45 * 12);
    const report = await agent.call("read", { items: ["overview"] });
    expect(report).toMatch(/Cut · qty 1 · 2x4[^\n]*?45 in/);
  } finally {
    await agent.close();
  }
});

it("cuts and copies cameras within a room and imports an independent assembly across rooms", async () => {
  const room = createRoomId();
  const options = {
    viewport: { width: 1500, height: 1000 },
    permissions: ["clipboard-read", "clipboard-write"],
  };
  const page = await open(await browser.newContext(options), room);
  const peer = await open(await browser.newContext(options), room);
  const agent = await connectAgent();
  try {
    await agent.call("open_room", { room });
    expect(
      await agent.call("write", {
        statements: `module scene-3d on
module woodworking on
part rail board stock "2x4" length "41 in"
solid shop beam part rail
view3d front "Assembly" scene shop at 40,40 size 320,200`,
      })
    ).toContain("Done");

    await page.bringToFront();
    await images(page).first().click();
    const panel = page.getByRole("region", { name: "3D view properties" });
    await panel.getByRole("combobox", { name: /Geometry/ }).selectOption("rail");
    await panel.getByRole("button", { name: "Select placement" }).click();
    const canvas = page.getByTestId("canvas");
    await canvas.press("ControlOrMeta+x");
    await expect.poll(() => images(peer).count()).toBe(0);
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied).toContain("solid shop beam part rail");
    expect(copied).not.toContain(room);

    // A peer changes the board while the panel is on the clipboard.
    expect(await agent.call("write", { statements: 'part rail board length "45 in"' })).toContain(
      "Done"
    );
    await peer.bringToFront();
    await peer.evaluate((text) => navigator.clipboard.writeText(text), copied);
    await peer.getByTestId("canvas").press("ControlOrMeta+v");
    await expect.poll(() => images(peer).count()).toBe(1);
    await images(peer).first().click();
    await peer.getByTestId("canvas").press("ControlOrMeta+c");
    await peer.getByTestId("canvas").press("ControlOrMeta+v");
    await expect.poll(() => images(page).count()).toBe(2);
    const local = await exported(peer);
    expect(local.objects.map((view) => view.scene)).toEqual(["shop", "shop"]);
    expect(local.text.match(/^solid /gm)).toHaveLength(1);
    expect(local.text.match(/^part /gm)).toHaveLength(1);
    const cuts = await agent.call("read", {});
    expect(cuts).toMatch(/Cut · qty 1 · 2x4[^\n]*45 in/);

    const other = await open(await browser.newContext(options), createRoomId());
    await other.bringToFront();
    await other.evaluate((text) => navigator.clipboard.writeText(text), copied);
    const otherCanvas = other.getByTestId("canvas");
    await otherCanvas.press("ControlOrMeta+v");
    await expect.poll(() => images(other).count()).toBe(1);
    await otherCanvas.press("ControlOrMeta+v");
    await expect.poll(() => images(other).count()).toBe(2);
    const imported = await exported(other);
    expect(new Set(imported.objects.map((view) => view.scene)).size).toBe(2);
    expect(imported.text.match(/^part /gm)).toHaveLength(2);
    expect(imported.text.match(/length "41 in"/g)).toHaveLength(2);
  } finally {
    await agent.close();
  }
});

function images(page: Page) {
  return page.getByTestId("canvas").locator('image[*|href^="data:image/svg+xml;base64,"]');
}
async function source(page: Page, index: number) {
  return images(page)
    .nth(index)
    .evaluate((el) => el.getAttribute("href") ?? el.getAttribute("xlink:href"));
}
async function bluePixels(page: Page, bytes: Buffer) {
  return page.evaluate(async (data) => {
    const image = new Image();
    image.src = "data:image/png;base64," + data;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(image, 0, 0);
    const pixels = ctx.getImageData(0, 0, image.width, image.height).data;
    let blue = 0;
    for (let i = 0; i < pixels.length; i += 4) if (pixels[i + 2] - pixels[i] > 40) blue++;
    return blue;
  }, bytes.toString("base64"));
}
it("shares generic and physical scenes between HTTP MCP and two browser views and paints the exported picture", async () => {
  const room = createRoomId(),
    options = { viewport: { width: 1500, height: 1000 } };
  const page = await open(await browser.newContext(options), room),
    peer = await open(await browser.newContext(options), room);
  const agent = await connectAgent();
  try {
    expect(await agent.call("open_room", { room })).toMatch(/"session_id":"[a-f0-9-]+"/);
    const write = (statements: string) => agent.call("write", { statements });
    expect(
      await write(`module scene-3d on
solid shop block box 12,4,6
view3d iso "Assembly" scene shop at 50,80 size 240,180
view3d front "Front" scene shop camera 0,0 zoom 1 at 330,80 size 240,180`)
    ).toContain("Done");
    await expect.poll(() => images(peer).count()).toBe(2);
    const original = await source(peer, 0),
      front = await source(peer, 1);
    expect(original).not.toBe(front);
    await images(page).first().dblclick();
    const orbit = page.getByRole("application", { name: "Orbit 3D view" });
    await orbit.waitFor();
    const rect = (await orbit.boundingBox())!;
    await page.mouse.move(rect.x + 55, rect.y + 50);
    await page.mouse.down();
    await page.mouse.move(rect.x + 99, rect.y + 60, { steps: 5 });
    await page.mouse.up();
    await orbit.getByRole("button", { name: "Done" }).click();
    await expect.poll(() => source(peer, 0)).not.toBe(original);
    expect(await source(peer, 1)).toBe(front);
    expect(await agent.call("read", { items: ["iso"] })).toContain("camera 57,29 zoom 1");
    await images(page).first().click();
    const panel = page.getByRole("region", { name: "3D view properties" });
    await panel.getByLabel("Size (in) X", { exact: true }).fill("24");
    await panel.getByRole("button", { name: "Apply solid" }).click();
    await expect.poll(() => agent.call("read", { items: ["front"] })).toContain("box 24,4,6");
    const pending = page.waitForEvent("download");
    await exportPng(page);
    expect(await bluePixels(page, await readFile(await (await pending).path()))).toBeGreaterThan(
      500
    );
    const before = await source(peer, 0);
    expect(
      await write(`module woodworking on
part rail board stock "2x4" length "41 in"
node rail2d depicts rail face at 50,320
solid shop block part rail`)
    ).toContain("Done");
    await expect.poll(() => source(peer, 0)).not.toBe(before);
    const detail = await source(peer, 1);
    expect(await write('part rail board length "45 in"')).toContain("Done");
    await expect.poll(() => source(peer, 1)).not.toBe(detail);
    expect(await agent.call("read", { items: ["front"] })).toContain("qty 1");
    expect(await write("module scene-3d off")).toContain("Done");
    expect(await images(peer).count()).toBe(2);
  } finally {
    await agent.close();
  }
});
