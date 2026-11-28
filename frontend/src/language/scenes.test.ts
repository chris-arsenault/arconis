import { expect, it } from "vitest";
import * as Y from "yjs";
import { CanvasDocument } from "../document/canvasDocument";
import { LanguageSession } from "./session";
import { BOOKSHELF, BOOKSHELF_SCENE } from "./woodworkingExample";
import { placeSolids } from "../document/solidPlacement";
import { sceneSolids } from "../document/scene3d";
import { stockBox } from "../document/woodSolid";
import { cutList } from "../document/woodworking";
import { serializeDocument, importDocument } from "../files/canvasFile";
import { sceneImage } from "../editor/sceneImage";

const rail = 'part rail board stock "2x4" length "41 in"';

function sync(from: CanvasDocument, to: CanvasDocument) {
  Y.applyUpdate(to.doc, Y.encodeStateAsUpdate(from.doc));
}

it("merges a placement racing a deleted part, remains editable, and recovers the placement on undo", () => {
  const left = new CanvasDocument(),
    right = new CanvasDocument();
  const a = new LanguageSession(left, "A"),
    b = new LanguageSession(right, "B");
  expect(a.write(rail)).toContain("Done");
  sync(left, right);
  expect(
    a.write(
      "solid shop beam part rail\nsolid shop box box 1,2,3 align top to beam bottom\nview3d front scene shop camera 0,0 zoom 1 focus beam"
    )
  ).toContain("Done");
  expect(b.write("remove-part rail")).toContain("Done");
  sync(right, left);
  sync(left, right);
  for (const doc of [left, right]) {
    expect([...doc.solids.keys()]).toEqual(["shop/box"]);
    expect(doc.get("front")?.camera.focus).toBe("");
    expect(doc.solids.get("shop/box")?.aligns).toEqual([]);
    const copy = new CanvasDocument();
    importDocument(copy, serializeDocument(doc));
    expect(copy.solids.size).toBe(1);
  }
  expect(a.write('note n "Still editable"')).toContain("Done");
  expect(a.write("solid shop missing part rail")).toContain("needs an existing board");
  b.undoLast();
  sync(right, left);
  expect(left.get("front")?.camera.focus).toBe("beam");
  expect(left.solids.get("shop/box")?.aligns).toHaveLength(1);
});

it("allows one placement per physical piece in each scene, including after a concurrent add", () => {
  const left = new CanvasDocument(),
    right = new CanvasDocument();
  const a = new LanguageSession(left, "A"),
    b = new LanguageSession(right, "B");
  expect(a.write(rail)).toContain("Done");
  sync(left, right);
  expect(a.write("solid shop second part rail at 2,0,0")).toContain("Done");
  expect(b.write("solid shop first part rail at 1,0,0")).toContain("Done");
  expect(a.write("note dropped\nsolid shop third part rail")).toContain("already placed");
  expect(left.get("dropped")).toBeNull();
  sync(right, left);
  sync(left, right);
  for (const doc of [left, right]) expect([...doc.solids.keys()]).toEqual(["shop/first"]);
  expect(a.write("solid other beam part rail\nview3d otherView scene other")).toContain("Done");
  expect(cutList(left.wood.parts()).flatMap((row) => row.pieces)).toHaveLength(1);
  expect(a.write("solid shop first remove")).toContain("Done");
  sync(left, right);
  expect([...right.solids.keys()]).toEqual(["other/beam"]);
  a.undoLast();
  expect(left.solids.has("shop/first")).toBe(true);
  expect(a.write("solid shop second box 2,2,2")).toContain("Done");
  expect(left.solids.get("shop/first")?.geometry).toEqual({ part: "rail" });
});

it("keeps old scene and camera styles usable and scene references unambiguous", () => {
  const doc = new CanvasDocument(),
    a = new LanguageSession(doc, "A");
  expect(
    a.write('style scene fill #ffff00\nstyle camera fill #fff000\nnode n "N" scene fill #ff0000')
  ).toContain("Done");
  expect(doc.get("n")?.style).toBe("scene");
  expect(a.write("edit n camera fill #0000ff")).toContain("Done");
  expect(doc.get("n")?.style).toBe("camera");
  expect(a.write("edit n scene fill #aa0000")).toContain("Done");
  expect(a.write("view3d v scene fill\nedit v scene at camera 0,0 zoom 2")).toContain("Done");
  expect(a.write("edit v scene width scene")).toContain("Done");
  expect(doc.get("v")).toMatchObject({ scene: "width", camera: { zoom: 2 } });
  const copy = new CanvasDocument();
  importDocument(copy, serializeDocument(doc));
  expect(copy.get("n")).toMatchObject({ style: "scene", look: { fill: "#aa0000" } });
  expect(copy.get("v")).toMatchObject({ scene: "width", style: "scene" });
});

it("pastes views of the current scene without restoring stale solids or losing selected 2D pieces", () => {
  const doc = new CanvasDocument(),
    a = new LanguageSession(doc, "A");
  expect(
    a.write(
      rail +
        '\npart top panel thickness "3/4 in" length "48 in" width "16 in"\nsolid shop beam part rail\nview3d v scene shop camera 0,0 zoom 1 focus beam\nnode elevation depicts top face'
    )
  ).toContain("Done");
  const snapshot = serializeDocument(doc, ["v", "elevation"]);
  expect(
    a.write("solid shop beam remove\nremove-part rail\ndelete v, elevation\nremove-part top")
  ).toContain("Done");
  importDocument(doc, snapshot, { stamp: true, linkSceneViews: true });
  expect(doc.get("v")).toMatchObject({ scene: "shop", camera: { focus: "" } });
  expect(doc.solids.size).toBe(0);
  expect([...doc.wood.parts().keys()]).toEqual(["top"]);
  expect(doc.get("elevation")?.wood?.part).toBe("top");
});

it("rejects physical depictions on 3D panels before they resize or serialize", () => {
  const doc = new CanvasDocument(),
    a = new LanguageSession(doc, "A");
  expect(a.write(rail + "\nsolid shop beam part rail\nview3d v scene shop size 400,200")).toContain(
    "Done"
  );
  const before = serializeDocument(doc);
  for (const statement of [
    "view3d invalid scene shop depicts rail face",
    "edit v depicts rail edge",
  ])
    expect(a.write("note dropped\n" + statement)).toContain("Place the physical part as a solid");
  expect(serializeDocument(doc)).toBe(before);
  const copy = new CanvasDocument();
  importDocument(copy, before);
  expect(copy.get("v")).toMatchObject({ wood: null, width: 400, height: 200, scene: "shop" });
  expect(copy.solids.get("shop/beam")?.geometry).toEqual({ part: "rail" });
});

it("fits the shelf between two uprights and keeps a portable assembly shared across views", () => {
  const doc = new CanvasDocument(),
    agent = new LanguageSession(doc, "Designer");
  expect(agent.write(BOOKSHELF)).toContain("Done");
  const before = cutList(doc.wood.parts());
  expect(agent.write(BOOKSHELF_SCENE)).toContain("Done");
  const placed = () =>
    placeSolids(sceneSolids(doc.solids, "shelf"), ({ geometry: g }) =>
      "box" in g ? g.box : stockBox(doc.wood.parts(), g.part)
    );
  expect(placed().find((s) => s.id === "beam")?.size).toEqual([41, 1.5, 3.5]);
  expect(placed().find((s) => s.id === "left")?.solid.position[0]).toBeCloseTo(-22.25);
  const pictures = () => ["overview", "joint"].map((id) => sceneImage(doc, doc.get(id)!));
  const original = pictures();
  expect(agent.write('part top panel length "52 in"')).toContain("Done");
  expect(placed().find((s) => s.id === "beam")?.size?.[0]).toBe(45);
  expect(placed().find((s) => s.id === "right")?.solid.position[0]).toBeCloseTo(24.25);
  expect(pictures().every((img, i) => img !== original[i])).toBe(true);
  expect(doc.get("rail_end")?.wood?.part).toBe("rail");
  expect(cutList(doc.wood.parts()).flatMap((r) => r.pieces).length).toBe(
    before.flatMap((r) => r.pieces).length
  );
  const file = serializeDocument(doc, ["overview", "joint"]);
  const copy = new CanvasDocument();
  importDocument(copy, file);
  importDocument(copy, file);
  const views = copy.list().filter((i) => i.type === "view3d");
  expect(new Set(views.map((i) => i.scene)).size).toBe(2);
  expect(copy.solids.size).toBe(8);
  for (const scene of new Set(views.map((i) => i.scene)))
    expect(views.filter((i) => i.scene === scene)).toHaveLength(2);
  const read = agent.read({ items: ["overview"] });
  expect(read).toContain("part top panel");
  expect(read).toContain("align front to left front");
  const beam = agent.read({ items: ["solid:shelf/beam"] });
  expect(beam).toContain("solid shelf beam part rail");
  expect(beam).not.toContain("solid shelf lid");
});
it("keeps rejected and stale edits atomic and includes independent solids in undo", () => {
  const doc = new CanvasDocument(),
    a = new LanguageSession(doc, "A"),
    b = new LanguageSession(doc, "B");
  expect(a.write("solid work base box 1,2,3\nview3d v scene work")).toContain("Done");
  b.read({ items: ["v"] });
  expect(a.write("solid work base box 4,5,6")).toContain("Done");
  expect(b.write("solid work base remove")).toContain("Since you last saw");
  const before = serializeDocument(doc);
  expect(
    a.write(
      "solid work new box 1,2,3 align top to base bottom\nsolid work base box 1,2,3 align bottom to new top"
    )
  ).toContain("circular");
  expect(serializeDocument(doc)).toBe(before);
  a.undoLast();
  expect(a.read({ items: ["scene:work"] })).toContain("box 1,2,3");
});
