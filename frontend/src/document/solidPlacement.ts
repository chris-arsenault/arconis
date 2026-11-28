import { FACE_AXES, type Solid, type Vec3, type FaceName } from "./scene3d";
export function turn(a: number, b: number, angle: number) {
  const r = (angle * Math.PI) / 180,
    c = Math.cos(r),
    s = Math.sin(r);
  return [c * a - s * b, s * a + c * b];
}
export function rotate(p: Vec3, r: Vec3): Vec3 {
  let [x, y, z] = p;
  [y, z] = turn(y, z, r[0]);
  [z, x] = turn(z, x, r[1]);
  [x, y] = turn(x, y, r[2]);
  return [x, y, z];
}
function extent(size: Vec3, rotation: Vec3): Vec3 {
  const axes = size.map((n, i) =>
    rotate([i === 0 ? n : 0, i === 1 ? n : 0, i === 2 ? n : 0], rotation)
  );
  return [0, 1, 2].map((i) => axes.reduce((sum, axis) => sum + Math.abs(axis[i]) / 2, 0)) as Vec3;
}
function sign(face: FaceName) {
  return ["left", "bottom", "back"].includes(face) ? -1 : 1;
}

/** Each axis can follow a different solid. An unresolved dimension propagates to dependents. */
export function placeSolids(
  entries: { id: string; solid: Solid }[],
  sizeOf: (s: Solid) => Vec3 | null
) {
  const records = new Map(
    entries.map(({ id, solid }) => {
      const size = sizeOf(solid);
      return [id, { solid, size, extent: size && extent(size, solid.rotation) }];
    })
  );
  const memo = new Map<string, number | null>();
  function coordinate(id: string, axis: number, visiting: Set<string>): number | null {
    const key = id + "/" + axis;
    if (memo.has(key)) return memo.get(key)!;
    const part = records.get(id);
    if (!part?.extent || visiting.has(id)) return null;
    const align = part.solid.aligns.find((a) => FACE_AXES[a.face] === axis);
    let pos: number | null = part.solid.position[axis];
    if (align) {
      visiting.add(id);
      const target = coordinate(align.target, axis, visiting),
        half = records.get(align.target)?.extent;
      pos =
        target === null || !half
          ? null
          : target + sign(align.to) * half[axis] - sign(align.face) * part.extent[axis] + pos;
      visiting.delete(id);
    }
    memo.set(key, pos);
    return pos;
  }
  return entries.map(({ id, solid }) => {
    const position = [0, 1, 2].map((i) => coordinate(id, i, new Set()));
    if (!position.every((value) => value !== null)) return { id, solid, size: null };
    const center: Vec3 = [position[0], position[1], position[2]];
    return { id, solid: { ...solid, position: center }, size: records.get(id)!.size };
  });
}
