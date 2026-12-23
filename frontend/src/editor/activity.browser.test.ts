import { expect, it } from "vitest";
import { createRoomId } from "../collaboration/room";
import { add, browser, errors, open, row } from "./browserHarness";

const viewport = { width: 1440, height: 1000 };

it("shows which object someone is on, and what a comment says, with nothing selected", async () => {
  const room = createRoomId();
  const page = await open(await browser.newContext({ viewport }), room);
  await add(page, "Rectangle (R)", "Payments", 300, 250);
  await page.getByTestId("canvas").click({ position: { x: 800, y: 700 } });
  const peer = await open(await browser.newContext({ viewport }), room);
  await row(peer, "Payments").waitFor();
  const activity = page.getByTestId("peer-activity");
  expect(await activity.count()).toBe(0);

  await row(peer, "Payments").click();
  await expect.poll(() => activity.textContent()).toBe("Guest");
  await peer.keyboard.press("Enter");
  await expect.poll(() => activity.textContent()).toBe("Guest · editing");
  await page.getByRole("button", { name: "Participants", exact: true }).click();
  await page.getByRole("dialog", { name: "Participants" }).getByText("Editing Payments").waitFor();
  await page.getByRole("button", { name: "Participants", exact: true }).click();
  await peer.getByLabel("Edit canvas text", { exact: true }).press("Escape");

  await row(peer, "Payments").click();
  await peer.getByTestId("canvas").press("Shift+c");
  await expect.poll(() => activity.textContent()).toBe("Guest · commenting");
  await peer.getByLabel("Add a comment", { exact: true }).fill("Who owns <b>refunds</b>?");
  await peer.getByRole("button", { name: "Post comment", exact: true }).click();
  await expect
    .poll(() =>
      page.getByRole("button", { name: "1 open comment on Payments", exact: true }).textContent()
    )
    .toBe("Guest: Who owns <b>refunds</b>?");
  // The outline lies on the object it is about, and never takes the pointer from it.
  const outline = (await activity.boundingBox())!;
  const label = (await row(page, "Payments").boundingBox())!;
  expect(outline.x).toBeLessThan(label.x);
  expect(outline.x + outline.width).toBeGreaterThan(label.x + label.width);
  await page.screenshot({ path: "test-results/peer-activity.png" });

  await peer.getByRole("button", { name: "Close comments", exact: true }).click();
  await peer.getByTestId("canvas").click({ position: { x: 800, y: 700 } });
  await expect.poll(() => activity.count()).toBe(0);
  await row(page, "Payments").click();
  expect(errors).toEqual([]);
});
