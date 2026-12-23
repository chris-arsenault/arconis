import { DEFAULT_TIDY } from "./treeLayout";
import type { Item, ItemType } from "./types";

/** The size a new item of a type takes when none is given. */
export function defaultSize(type: ItemType, stencil = "rectangle"): [number, number] {
  const sizes: Partial<Record<ItemType, [number, number]>> = {
    view3d: [360, 240],
    note: [190, 170],
    frame: [320, 220],
    slide: [1280, 720],
    card: [260, 72],
    stamp: [36, 36],
  };
  if (type === "node" && stencil === "icon") return [64, 64];
  if (type === "node" && stencil === "junction") return [10, 10];
  if (type === "node" && stencil === "separator") return [240, 16];
  return sizes[type] ?? [160, 90];
}

/** Complete ordinary item state. Authored appearance remains an override map. */
export const BLANK: Omit<Item, "id" | "type"> = {
  scene: "",
  camera: { yaw: 35, pitch: 24, zoom: 1, focus: "" },
  wood: null,
  name: "",
  subtitle: "",
  inside: "",
  x: 0,
  y: 0,
  width: 160,
  height: 90,
  order: 0,
  style: "",
  look: {},
  stencil: "rectangle",
  icon: "",
  from: "",
  to: "",
  points: [],
  onLine: "",
  fromPort: null,
  toPort: null,
  picture: null,
  arrange: { how: "free" },
  tidy: DEFAULT_TIDY,
  clock: null,
  scaleContents: false,
  panelCalibration: null,
  panelPaddingScale: 1,
  deck: "",
  slide: 1,
  markup: false,
  layer: "",
  ink: "freehand",
  target: "",
  spot: null,
  locked: false,
  collapsed: false,
  jump: false,
  numbered: false,
  tags: [],
  marker: "none",
  task: "none",
  link: "",
  sources: [],
  editedBy: "",
  editedAt: 0,
  properties: {},
};
