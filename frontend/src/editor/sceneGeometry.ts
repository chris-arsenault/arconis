import type { Camera, Vec3, Solid } from "../document/scene3d";

export type Face = { points: Vec3[]; color: string; normal: Vec3 };
import { rotate, turn } from "../document/solidPlacement";
function vertex(point: Vec3, s: Solid, c: Camera): Vec3 {
  let [x, y, z] = rotate(point, s.rotation);
  x += s.position[0];
  y += s.position[1];
  z += s.position[2];
  [z, x] = turn(z, x, -c.yaw);
  [y, z] = turn(y, z, c.pitch);
  return [x, y, z];
}
export function boxFaces(size: Vec3, solid: Solid, camera: Camera): Face[] {
  const corners = Array.from({ length: 8 }, (_, i) =>
    vertex(size.map((n, axis) => (((i >> axis) & 1 ? 1 : -1) * n) / 2) as Vec3, solid, camera)
  );
  const sides = [
    [0, 4, 6, 2],
    [1, 3, 7, 5],
    [0, 1, 5, 4],
    [2, 6, 7, 3],
    [0, 2, 3, 1],
    [4, 5, 7, 6],
  ];
  return sides.flatMap((side) => {
    const points = side.map((i) => corners[i]);
    const a = minus(points[1], points[0]),
      b = minus(points[2], points[0]);
    const cross: Vec3 = [
      a[1] * b[2] - a[2] * b[1],
      a[2] * b[0] - a[0] * b[2],
      a[0] * b[1] - a[1] * b[0],
    ];
    const normal = cross.map((n) => n / Math.hypot(...cross)) as Vec3;
    if (normal[2] <= 1e-10) return [];
    const shade = Math.round(52 + 19 * dot(normal, [-0.35, 0.72, 0.5]));
    const color = "part" in solid.geometry ? `hsl(33,45%,${shade}%)` : `hsl(199,37%,${shade}%)`;
    return [{ points, normal, color }];
  });
}
function minus(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}
function dot(a: Vec3, b: Vec3) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

/** Split crossing faces at a partition plane so a long shelf occludes each upright correctly. */
function partition(face: Face, plane: Face, back: Face[], front: Face[]) {
  const distances = face.points.map((p) => dot(plane.normal, minus(p, plane.points[0])));
  if (Math.min(...distances) >= -1e-8) {
    front.push(face);
    return;
  }
  if (Math.max(...distances) <= 1e-8) {
    back.push(face);
    return;
  }
  const near: Vec3[] = [],
    far: Vec3[] = [];
  face.points.forEach((p, i) => {
    const j = (i + 1) % face.points.length,
      d = distances[i],
      e = distances[j];
    if (d >= 0) near.push(p);
    if (d <= 0) far.push(p);
    if (d * e < 0) {
      const q = p.map((n, k) => n + ((face.points[j][k] - n) * d) / (d - e)) as Vec3;
      near.push(q);
      far.push(q);
    }
  });
  back.push({ ...face, points: far });
  front.push({ ...face, points: near });
}
export function paintOrder(faces: Face[]): Face[] {
  const ordered: Face[] = [];
  const pending: (Face | Face[])[] = [faces];
  while (pending.length) {
    const next = pending.pop()!;
    if (!Array.isArray(next)) {
      ordered.push(next);
      continue;
    }
    if (!next.length) continue;
    const index = Math.floor(next.length / 2),
      plane = next[index],
      back: Face[] = [],
      front: Face[] = [];
    next.forEach((f, i) => {
      if (i !== index) partition(f, plane, back, front);
    });
    pending.push(front, plane, back);
  }
  return ordered;
}
