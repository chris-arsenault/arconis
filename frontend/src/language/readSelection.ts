import type { CanvasDocument } from "../document/canvasDocument";
import { isBox, type Item } from "../document/types";
import { footprint, intersects } from "../document/layout";
import { chosenItems, quote } from "./printer";
import { LanguageError } from "./lexer";
import type { ReadSelection } from "./session";
export function selectItems(document: CanvasDocument, request: ReadSelection): Item[] {
  const all = document.list();
  if (request.items?.length) {
    const missing = request.items.filter(
      (id) =>
        !all.some((item) => item.id === id || "scene:" + item.scene === id) &&
        !(
          id.startsWith("scene:") &&
          Array.from(document.solids.keys()).some((k) => k.startsWith(id.slice(6) + "/"))
        ) &&
        !(id.startsWith("solid:") && document.solids.has(id.slice(6))) &&
        !(id.startsWith("part:") && document.wood.records.has(id.slice(5)))
    );
    const quoted = missing.map((id) => quote(id)).join(", ");
    if (missing.length)
      throw new LanguageError(
        `No item has the id ${quoted}. Use describe_canvas to discover current item ids, then read again.`
      );
    const requestedParts = new Set(
      request.items.filter((id) => id.startsWith("part:")).map((id) => id.slice(5))
    );
    return chosenItems(all, [
      ...request.items,
      ...all.filter((i) => i.scene && request.items.includes("scene:" + i.scene)).map((i) => i.id),
      ...all
        .filter((item) => item.wood && requestedParts.has(item.wood.part))
        .map((item) => item.id),
    ]);
  }
  if (request.inside) {
    if (!all.some((item) => item.id === request.inside))
      throw new LanguageError(
        `No item has the id "${request.inside}". Use describe_canvas to discover current holders, then read again.`
      );
    return chosenItems(all, [request.inside]);
  }
  if (request.area) {
    const area = request.area;
    const ids = all
      .filter((item) => isBox(item) && intersects(footprint(item), area))
      .map((item) => item.id);
    return chosenItems(all, ids);
  }
  return all;
}
