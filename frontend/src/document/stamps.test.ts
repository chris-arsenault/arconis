import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { CanvasDocument } from "./canvasDocument";
import { spotAt, stampPlace, stampTallies } from "./stamps";
import { addStamp } from "../editor/inkCommands";
import { LanguageSession } from "../language/session";
import { exportItems } from "./exportItems";

function board() {
  const canvas = new CanvasDocument();
  canvas.create("note", 100, 100, { id: "idea", width: 200, height: 100 });
  return canvas;
}
const centre = (canvas: CanvasDocument, id: string) => {
  const { x, y, width, height } = canvas.get(id)!;
  return [x + width / 2, y + height / 2];
};

describe("stamps", () => {
  it("sticks where it was clicked and follows its object through moves, resizes and undo", () => {
    const canvas = board();
    const id = addStamp(canvas, "👍", [150, 125], 36, "idea");
    expect(canvas.get(id)).toMatchObject({ markup: true, target: "idea", spot: [0.25, 0.25] });
    expect(centre(canvas, id)).toEqual([150, 125]);
    canvas.list();
    canvas.patch("idea", { x: 500 });
    expect(centre(canvas, id)).toEqual([550, 125]);
    expect(canvas.list().find((item) => item.id === id)!.x).toBe(532);
    canvas.patch("idea", { width: 400 });
    expect(centre(canvas, id)).toEqual([600, 125]);
    // Both edits are one undo step, and undoing the object's move brings its stamp back with it.
    canvas.undo.undo();
    expect(centre(canvas, id)).toEqual([150, 125]);
  });

  it("ignores a move aimed at an attached stamp, so moving both never moves it twice", () => {
    const canvas = board();
    const id = addStamp(canvas, "👍", [200, 150], 36, "idea");
    const { x } = canvas.get(id)!;
    canvas.patch(id, { x: x + 50 });
    canvas.patch("idea", { x: 150 });
    expect(canvas.get(id)!.x).toBe(x + 50);
  });

  it("places and finds a spot on a turned object as inverses", () => {
    const canvas = board();
    canvas.patchLook("idea", { rotation: 30 });
    const target = canvas.get("idea")!;
    const spot = spotAt([170, 140], target, 30);
    const place = stampPlace({ spot, width: 0, height: 0 }, target);
    expect(place.x).toBeCloseTo(170, 1);
    expect(place.y).toBeCloseTo(140, 1);
  });

  it("leaves a stamp on empty canvas free, and never attaches one to a slide or another stamp", () => {
    const canvas = board();
    canvas.create("slide", 0, 0, { id: "page" });
    const free = addStamp(canvas, "⭐", [20, 20], 36);
    expect(canvas.get(addStamp(canvas, "⭐", [20, 20], 36, "page"))!.target).toBe("");
    expect(canvas.get(addStamp(canvas, "⭐", [20, 20], 36, free))!.target).toBe("");
    canvas.patch(free, { x: 70 });
    expect(canvas.get(free)!.x).toBe(70);
  });

  it("survives peers' stamps that point at each other", () => {
    const canvas = board();
    canvas.create("stamp", 0, 0, { id: "a", name: "👍", target: "b" });
    canvas.create("stamp", 0, 0, { id: "b", name: "👍", target: "a" });
    expect(canvas.list().map((item) => item.id)).toEqual(expect.arrayContaining(["a", "b"]));
  });

  it("counts stamps by emoji from every peer, most used first", () => {
    const canvas = board();
    const peer = new CanvasDocument();
    Y.applyUpdate(peer.doc, Y.encodeStateAsUpdate(canvas.doc));
    addStamp(canvas, "❤️", [150, 125], 36, "idea");
    addStamp(canvas, "👍", [150, 125], 36, "idea");
    addStamp(peer, "👍", [160, 125], 36, "idea");
    Y.applyUpdate(canvas.doc, Y.encodeStateAsUpdate(peer.doc));
    expect(stampTallies(canvas.list()).get("idea")).toEqual([
      ["👍", 2],
      ["❤️", 1],
    ]);
  });

  it("leaves with its object, and travels with it into an export", () => {
    const canvas = board();
    const id = addStamp(canvas, "👍", [150, 125], 36, "idea");
    expect(exportItems(canvas.list(), ["idea"]).map((item) => item.id)).toContain(id);
    expect(exportItems(canvas.list(), ["idea"], false).map((item) => item.id)).toEqual(["idea"]);
    canvas.remove(["idea"]);
    expect(canvas.list()).toEqual([]);
  });
});

describe("stamps in the canvas language", () => {
  const session = (canvas: CanvasDocument) => new LanguageSession(canvas, "Agent");

  it("round trips attached and free stamps", () => {
    const canvas = board();
    session(canvas).write(`stamp yes "👍" target idea spot 0.25,0.75 size 24,24
stamp loose "⭐" at 10,20`);
    expect(centre(canvas, "yes")).toEqual([150, 175]);
    expect(canvas.get("loose")).toMatchObject({ x: 10, y: 20, markup: true, target: "" });
    const text = session(canvas).read();
    expect(text).toContain('stamp yes "👍" target idea spot 0.25,0.75 z');
    const copy = new CanvasDocument();
    session(copy).write(text);
    expect(copy.get("yes")).toMatchObject({ x: 138, y: 163, target: "idea", spot: [0.25, 0.75] });
  });

  it("lets go of an object, and refuses what cannot carry or be a stamp", () => {
    const canvas = board();
    const agent = session(canvas);
    agent.write('stamp yes "👍" target idea');
    agent.write("edit yes target none at 5,6");
    expect(canvas.get("yes")).toMatchObject({ target: "", x: 5, y: 6 });
    canvas.create("slide", 0, 0, { id: "page" });
    const refused = [
      'stamp no "👍" target page',
      "stamp blank target idea",
      "edit yes workspace",
      "edit idea spot 0,0",
    ];
    for (const text of refused) expect(agent.write(text)).toContain("Nothing was changed");
  });
});
