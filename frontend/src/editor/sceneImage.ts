import type { CanvasDocument } from "../document/canvasDocument";
import { sceneSolids } from "../document/scene3d";
import { placeSolids } from "../document/solidPlacement";
import { stockBox } from "../document/woodSolid";
import type { Item } from "../document/types";
import { boxFaces, paintOrder, type Face } from "./sceneGeometry";

function polygons(faces: Face[], bounds: Face[], width: number, height: number, zoom: number) {
  if (!faces.length) return "";
  let left = Infinity,
    right = -Infinity,
    bottom = Infinity,
    top = -Infinity;
  for (const { points } of bounds)
    for (const [x, y] of points) {
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.max(top, y);
      bottom = Math.min(bottom, y);
    }
  const scale = 0.84 * zoom * Math.min(width / (right - left), height / (top - bottom));
  return paintOrder(faces)
    .map(({ points, color }) => {
      const coords = points
        .map(([x, y]) =>
          [
            (width / 2 + (x - (right + left) / 2) * scale).toFixed(3),
            (height / 2 - (y - (top + bottom) / 2) * scale).toFixed(3),
          ].join(",")
        )
        .join(" ");
      return `<polygon points="${coords}" fill="${color}"/>`;
    })
    .join("");
}
function xml(value: string) {
  return Array.from(value, (c) => "&#" + c.codePointAt(0) + ";").join("");
}
export function sceneImage(doc: CanvasDocument, item: Item) {
  const faces: Face[] = [],
    missing: string[] = [];
  let focus: Face[] = [];
  const parts = doc.wood.parts();
  const solids = placeSolids(sceneSolids(doc.solids, item.scene), ({ geometry: g }) =>
    "box" in g ? g.box : stockBox(parts, g.part)
  );
  for (const { id, solid, size } of solids) {
    if (!size) {
      missing.push(id);
      continue;
    }
    const shown = boxFaces(size, solid, item.camera);
    faces.push(...shown);
    if (id === item.camera.focus) focus = shown;
  }
  const w = Math.max(1, item.width),
    h = Math.max(1, item.height);
  const font = Math.min(13, h / 9),
    header = font * 2;
  const body = polygons(
    faces,
    focus.length ? focus : faces,
    w,
    Math.max(1, h - header),
    item.camera.zoom
  );
  const message = missing.length ? "Dimensions needed: " + missing.join(", ") : "Empty scene";
  const status = missing.length || !body ? `<text x="8" y="${h - 8}">${xml(message)}</text>` : "";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" font-family="sans-serif" font-size="${font}" fill="#304655"><rect width="100%" height="100%" fill="#f1f5f6" stroke="#647a87"/><svg y="${header}" width="${w}" height="${Math.max(1, h - header)}">${body}</svg><text x="8" y="${font * 1.4}">${xml(item.name || item.scene)}</text>${status}</svg>`;
  return "data:image/svg+xml;base64," + btoa(svg);
}
