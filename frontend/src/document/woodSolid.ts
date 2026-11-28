import { woodDimension, type Parts } from "./woodworking";
import type { Vec3 } from "./scene3d";

/** Wood dimensions stay on the physical part, including fitted lengths. */
export function stockBox(parts: Parts, id: string): Vec3 | null {
  const [length, thickness, width] = (["length", "thickness", "width"] as const).map(
    (axis) => woodDimension(parts, id, axis).inches
  );
  return length && thickness && width ? [length, thickness, width] : null;
}
