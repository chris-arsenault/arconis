/** Inch coordinates locate a solid's center. Y is up and positive Z faces the viewer. */
export type Vec3 = [number, number, number];
export interface Camera {
  yaw: number;
  pitch: number;
  zoom: number;
  focus: string;
}
export type Geometry = { box: Vec3 } | { part: string };
export interface Solid {
  geometry: Geometry;
  position: Vec3;
  rotation: Vec3;
  aligns: FaceAlignment[];
}

export const FACE_AXES = { left: 0, right: 0, bottom: 1, top: 1, back: 2, front: 2 } as const;
export type FaceName = keyof typeof FACE_AXES;
export interface FaceAlignment {
  face: FaceName;
  target: string;
  to: FaceName;
}
export function isFace(value: string): value is FaceName {
  return Object.hasOwn(FACE_AXES, value);
}

export function placementKey(key: string, solid: Solid) {
  return "part" in solid.geometry ? key.split("/")[0] + "/" + solid.geometry.part : null;
}

/** Concurrent writes can delete a part or place it twice. Every reader sees the same assembly. */
export function visibleSolids(
  records: Iterable<[string, Solid]>,
  hasPart: (id: string) => boolean
) {
  const result = new Map<string, Solid>();
  const placements = new Map<string, string>();
  for (const [key, solid] of records) {
    if ("part" in solid.geometry) {
      const placement = placementKey(key, solid)!;
      if (!hasPart(solid.geometry.part)) continue;
      const previous = placements.get(placement);
      if (previous && previous < key) continue;
      if (previous) result.delete(previous);
      placements.set(placement, key);
    }
    result.set(key, solid);
  }
  dropMissingAlignments(result);
  return result;
}

function dropMissingAlignments(result: Map<string, Solid>) {
  for (const [key, solid] of result) {
    const scene = key.split("/")[0];
    const aligns = solid.aligns.filter((a) => result.has(scene + "/" + a.target));
    if (aligns.length !== solid.aligns.length) result.set(key, { ...solid, aligns });
  }
}

/** Independent keys allow collaborators to add solids to the same scene concurrently. */
export function selectedSolids(
  records: Iterable<[string, Solid]>,
  views?: { scene: string }[],
  keys: ReadonlySet<string> = new Set()
) {
  const scenes = views && new Set(views.map((i) => i.scene));
  return [...records]
    .filter(([key]) => !scenes || keys.has(key) || scenes.has(key.split("/")[0]))
    .sort(([a], [b]) => a.localeCompare(b));
}
export function solidParts(records: Iterable<[string, Solid]>) {
  return Array.from(records).flatMap(([, s]) => ("part" in s.geometry ? [s.geometry.part] : []));
}
export function sceneSolids(records: Iterable<[string, Solid]>, scene: string) {
  const prefix = scene + "/";
  return [...records]
    .filter(([key]) => key.startsWith(prefix))
    .map(([key, solid]) => ({ id: key.slice(prefix.length), solid }));
}
