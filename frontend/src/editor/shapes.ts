import { STENCILS, typeLabel, type Item, type ItemType, type Stencil } from "../document/types";
import type { ScreenSize } from "../document/screens";
import { moduleEnabled, type ModuleId } from "../document/modules";
import type { EditorController } from "./controller";
import { creationSize, creationValues } from "./zoom";
import { defaultFields } from "./styleClipboard";
import { newClockFields } from "./clocks";

/** What a click on the canvas makes: a node of a stencil, or an item of another type. */
export type Shape = Stencil | "note" | "text" | "frame" | "slide" | "clock" | "view3d";
export type Tool = Shape | "select" | "pan" | "draw" | "markup" | "connect" | "measure";

const SHAPE_MODULES: Readonly<Partial<Record<string, ModuleId>>> = {
  view3d: "scene-3d",
  service: "architecture",
  database: "architecture",
  cloud: "architecture",
  person: "architecture",
  icon: "architecture",
};

export function shapeModule(shape: string) {
  return SHAPE_MODULES[shape] ?? null;
}

/** A collaborator or Undo can withdraw a tool between arming it and clicking the canvas. */
export function syncModuleTools(editor: EditorController) {
  let owner = shapeModule(editor.tool);
  if (editor.armedWood) owner = "woodworking";
  if (editor.armedScreen) owner = "ux";
  if (owner && !moduleEnabled(editor.document, owner)) editor.setTool("select");
  const remembered = shapeModule(editor.ui.lastShape);
  if (remembered && !moduleEnabled(editor.document, remembered)) editor.ui.lastShape = "rectangle";
}

/** The shapes the Add ring places; the last one chosen is what the Add mode returns to. */
export const RING_SHAPES = [
  "note",
  "text",
  "rectangle",
  "ellipse",
  "frame",
  "decision",
  "service",
  "database",
  "cloud",
  "person",
] as const satisfies readonly Shape[];

/** The tool as a shape the Add ring places, or null for any other tool. */
export const ringShape = (tool: Tool): Shape | null =>
  (RING_SHAPES as readonly Tool[]).includes(tool) ? (tool as Shape) : null;

/** The type and stencil a shape makes. */
export function shapeItem(shape: Shape): { type: ItemType; stencil: Stencil } {
  if ((STENCILS as readonly string[]).includes(shape))
    return { type: "node", stencil: shape as Stencil };
  // A clock is a node that shows one.
  if (shape === "clock") return { type: "node", stencil: "rectangle" };
  return { type: shape as ItemType, stencil: "rectangle" };
}

function defaultName(shape: Shape) {
  if (shape === "separator") return "";
  return shape === "note" ? "Your idea here" : typeLabel(shapeItem(shape));
}

/** What a shape adds to the item beyond its type: a clock's count and digits. */
function shapeFields(shape: Shape): Partial<Item> {
  return shape === "clock" ? newClockFields() : {};
}

/**
 * The world size of a new item made `factor` times its defaults, or of a screen when one is
 * chosen, or a slide's deck size when the deck already has one.
 */
function newItemSize(
  shape: Shape,
  factor: number,
  screen: ScreenSize | null,
  given: Partial<Pick<Item, "width" | "height">> = {}
) {
  if (given.width && given.height) return { width: given.width, height: given.height };
  const { type, stencil } = shapeItem(shape);
  if (!screen) return creationSize(type, factor, stencil);
  return { width: screen.width * factor, height: screen.height * factor };
}

/** Creation combines this person's defaults with the scale it is made at, keeping both policies. */
export function newItemFields(
  shape: Shape,
  factor: number,
  icon: { key: string; title: string } | null,
  screen: ScreenSize | null,
  slide: Partial<Item>
) {
  const { type, stencil } = shapeItem(shape);
  const defaults = defaultFields(type, stencil);
  const sizing = creationValues(type, factor, stencil);
  const extra = shapeFields(shape);
  return {
    name: screen?.name ?? icon?.title ?? defaultName(shape),
    stencil,
    ...defaults,
    ...sizing,
    ...extra,
    look: { ...defaults.look, ...extra.look, ...sizing.look },
    ...slide,
    ...newItemSize(shape, factor, screen, slide),
    ...(icon ? { icon: icon.key } : {}),
  };
}
