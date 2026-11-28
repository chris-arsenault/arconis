import type { Cursor } from "./cursor";
import type { Statement } from "./syntax";
import type { Solid, Vec3 } from "../document/scene3d";
import { isId } from "../document/ids";
import { FACE_AXES, isFace, type FaceAlignment, type Camera } from "../document/scene3d";

export function cameraWords(c: Camera) {
  return `camera ${c.yaw},${c.pitch} zoom ${c.zoom}` + (c.focus ? " focus " + c.focus : "");
}
function alignments(cursor: Cursor) {
  const aligns: FaceAlignment[] = [];
  while (cursor.word("align")) {
    const face = cursor.expectWord("a bounding face");
    cursor.keyword("to");
    const target = cursor.ref("a solid id"),
      to = cursor.expectWord("a target face");
    if (!isFace(face) || !isFace(to))
      return cursor.fail("Use left, right, bottom, top, back or front.");
    if (
      FACE_AXES[face] !== FACE_AXES[to] ||
      aligns.some((a) => FACE_AXES[a.face] === FACE_AXES[face])
    )
      cursor.fail("Align parallel faces once per axis.");
    aligns.push({ face, target, to });
  }
  return aligns;
}

function vector(cursor: Cursor, what: string): Vec3 {
  const [x, y] = cursor.point(what);
  if (!cursor.isPunct(",")) cursor.fail("Expected " + what + " as x,y,z.");
  cursor.next();
  const z = cursor.number(what);
  if (![x, y, z].every(Number.isFinite)) cursor.fail("Expected finite " + what + ".");
  return [x, y, z];
}

export function readSolid(cursor: Cursor, line: number): Extract<Statement, { kind: "solid" }> {
  const scene = cursor.ref("a scene id"),
    id = cursor.ref("a solid id");
  if (![scene, id].every(isId)) cursor.fail("Choose a valid scene and solid id.");
  if (cursor.word("remove")) return { kind: "solid", scene, id, solid: null, line };
  let geometry: Solid["geometry"];
  if (cursor.word("part")) geometry = { part: cursor.ref("a physical part id") };
  else {
    cursor.keyword("box");
    const box = vector(cursor, "box dimensions");
    if (box.some((n) => n <= 0)) cursor.fail("Box dimensions must be positive.");
    geometry = { box };
  }
  const position: Vec3 = cursor.word("at") ? vector(cursor, "center") : [0, 0, 0];
  const rotation: Vec3 = cursor.word("rotate") ? vector(cursor, "rotation") : [0, 0, 0];
  return {
    kind: "solid",
    scene,
    id,
    solid: { geometry, position, rotation, aligns: alignments(cursor) },
    line,
  };
}

export function solidStatement(key: string, solid: Solid) {
  const g = solid.geometry;
  const align = solid.aligns.map((a) => ` align ${a.face} to ${a.target} ${a.to}`).join("");
  return (
    `solid ${key.replace("/", " ")} ${"box" in g ? "box " + g.box.join(",") : "part " + g.part} at ${solid.position.join(",")} rotate ${solid.rotation.join(",")}` +
    align
  );
}
