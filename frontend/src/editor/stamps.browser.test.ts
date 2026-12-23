import { expect, it } from "vitest";
import type { Page } from "playwright";
import { createRoomId } from "../collaboration/room";
import { add, browser, drawInto, errors, exported, markupBar, open, row } from "./browserHarness";

const viewport = { width: 1440, height: 1000 };
const stamps = async (page: Page) =>
  (await exported(page)).objects.filter((item) => item.type === "stamp");
const tally = (page: Page) => page.getByTestId("stamp-tally");

async function clickAt(page: Page, x: number, y: number) {
  const box = (await page.getByTestId("canvas").boundingBox())!;
  await page.mouse.click(box.x + x, box.y + y);
}
async function drag(page: Page, from: [number, number], to: [number, number]) {
  const box = (await page.getByTestId("canvas").boundingBox())!;
  await page.mouse.move(box.x + from[0], box.y + from[1]);
  await page.mouse.down();
  await page.mouse.move(box.x + to[0], box.y + to[1], { steps: 8 });
  await page.mouse.up();
}
async function armStamp(page: Page, name: string) {
  await drawInto(page, "markup");
  await markupBar(page).getByRole("button", { name: "Stamp", exact: true }).click();
  await markupBar(page).getByRole("button", { name, exact: true }).click();
}

it("lets two people vote with stamps that are counted, follow their object and erase", async () => {
  const room = createRoomId();
  const page = await open(await browser.newContext({ viewport }), room);
  await add(page, "Sticky note (N)", "Idea", 300, 300);
  const peer = await open(await browser.newContext({ viewport }), room);
  await row(peer, "Idea").waitFor();
  const note = (await exported(page)).objects.find((item) => item.type === "note")!;
  // The note sits where it was dropped at 1×, so its world box is also its place on screen.
  const label = (await row(page, "Idea").boundingBox())!;
  const area = (await page.getByTestId("canvas").boundingBox())!;
  const at: [number, number] = [label.x - area.x + 60, label.y - area.y + 90];

  await armStamp(page, "Thumbs up");
  await clickAt(page, ...at);
  await clickAt(page, at[0] + 45, at[1]);
  await armStamp(peer, "Thumbs up");
  await clickAt(peer, at[0], at[1] + 40);
  await markupBar(peer).getByRole("button", { name: "Heart", exact: true }).click();
  await clickAt(peer, at[0] + 45, at[1] + 40);
  await expect
    .poll(() => tally(page).getAttribute("aria-label"))
    .toBe("Stamps: 3 Thumbs up, 1 Heart");
  await expect
    .poll(() => tally(peer).getAttribute("aria-label"))
    .toBe("Stamps: 3 Thumbs up, 1 Heart");
  await page.screenshot({ path: "test-results/stamps-voted.png" });

  // Moving the note carries its votes.
  const before = await stamps(page);
  expect(before.every((item) => item.target === note.id && item.markup)).toBe(true);
  await page.keyboard.press("v");
  await drag(page, [at[0], at[1] + 60], [at[0] + 200, at[1] + 110]);
  await expect
    .poll(async () => (await exported(peer)).objects.find((item) => item.id === note.id)!.x)
    .toBeGreaterThan(note.x + 150);
  const moved = (await exported(peer)).objects.find((item) => item.id === note.id)!;
  for (const stamp of await stamps(peer)) {
    const old = before.find((item) => item.id === stamp.id)!;
    expect(stamp.x - old.x).toBeCloseTo(moved.x - note.x, 3);
    expect(stamp.y - old.y).toBeCloseTo(moved.y - note.y, 3);
  }

  // Hiding annotations hides the count; erasing one takes it off for everyone.
  await drawInto(page, "markup");
  await markupBar(page).getByRole("button", { name: "Show annotations", exact: true }).click();
  await expect.poll(() => tally(page).count()).toBe(0);
  await markupBar(page).getByRole("button", { name: "Show annotations", exact: true }).click();
  await markupBar(page).getByRole("button", { name: "Erase", exact: true }).click();
  const heart = (await stamps(page)).find((item) => item.name === "❤️")!;
  const dx = moved.x - note.x;
  const dy = moved.y - note.y;
  await clickAt(page, at[0] + 45 + dx, at[1] + 40 + dy);
  await expect
    .poll(async () => (await stamps(peer)).map((item) => item.id))
    .not.toContain(heart.id);
  await expect.poll(() => tally(peer).getAttribute("aria-label")).toBe("Stamps: 3 Thumbs up");
  expect(errors).toEqual([]);
});

it("moves one stamp to a new spot on its object with Select annotations", async () => {
  const page = await open(await browser.newContext({ viewport }), createRoomId());
  await add(page, "Frame (F)", "Screen", 200, 200);
  const frame = (await exported(page)).objects.find((item) => item.type === "frame")!;
  const box = (await row(page, "Screen").boundingBox())!;
  const area = (await page.getByTestId("canvas").boundingBox())!;
  const at: [number, number] = [box.x - area.x + 60, box.y - area.y + 100];
  await armStamp(page, "Question");
  await clickAt(page, ...at);
  const [before] = await stamps(page);
  expect(before.target).toBe(frame.id);
  await markupBar(page).getByRole("button", { name: "Select annotations", exact: true }).click();
  const canvas = page.getByTestId("canvas");
  await canvas.hover({ position: { x: at[0] - 30, y: at[1] - 30 } });
  await page.mouse.down();
  for (const [x, y] of [
    [30, -30],
    [30, 30],
    [-30, 30],
    [-30, -30],
  ])
    await canvas.hover({ position: { x: at[0] + x, y: at[1] + y } });
  await page.mouse.up();
  await drag(page, at, [at[0] + 80, at[1] + 40]);
  await expect.poll(async () => (await stamps(page))[0].x).toBeGreaterThan(before.x + 60);
  const [after] = await stamps(page);
  expect(after.target).toBe(frame.id);
  expect(after.spot![0]).toBeGreaterThan(before.spot![0]);
  expect(after.spot![1]).toBeGreaterThan(before.spot![1]);
  expect(errors).toEqual([]);
});
