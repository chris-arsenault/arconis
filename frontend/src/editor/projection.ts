import { Cell, Geometry, Graph, Point, type CellStyle } from "@maxgraph/core";
import type { CanvasDocument } from "../document/canvasDocument";
import { isBox, isLink, type Item, type Look } from "../document/types";
import { collapsedHeight, lockedLayerStyle, objectStyle, underlayStyle } from "./styles";
import { offsetPoints } from "../document/geometry";
import { visibleItems } from "../document/relations";
import { isPassive, underlays } from "./templates";
import { highlighted } from "../document/ink";
import { hiddenByLayers, layeredStack, lockedByLayers } from "../document/layers";
import { effectiveAppearance } from "../document/appearance";
import { pictureImage, type PictureSource } from "./pictureSource";
import { sceneImage } from "./sceneImage";

/** How the document is drawn: as a presentation or not, with these ids drawn as underlays. */
interface Drawing {
  presenting: boolean;
  underlaid: Set<string>;
  /** The ids in locked layers, which the pointer passes over. */
  layerLocked: Set<string>;
  /** The ids that stay bright while focusing; null when nothing is focused. */
  bright: Set<string> | null;
  pictures: PictureSource;
}

const projected = new WeakMap<Cell, readonly unknown[]>();

function needsProjection(cell: Cell, inputs: readonly unknown[], force: boolean) {
  const previous = projected.get(cell);
  return force || !previous || inputs.some((value, index) => value !== previous[index]);
}

function projectionInputs(
  document: CanvasDocument,
  item: Item,
  parent: Cell,
  origin: { x: number; y: number },
  drawing: Drawing
) {
  return [
    item,
    document.styles.get(item.style),
    item.scene && document.sceneRevisions.get(item.scene),
    item.scene && document.wood.parts(),
    parent,
    origin.x,
    origin.y,
    drawing.presenting,
    drawing.bright?.has(item.id) ?? true,
    drawing.underlaid.has(item.id),
    drawing.layerLocked.has(item.id),
    drawing.pictures,
  ];
}

function safeParent(item: Item, all: Map<string, Item>) {
  const visited = new Set([item.id]);
  let parent = item.inside;
  while (parent) {
    if (visited.has(parent)) return "";
    visited.add(parent);
    const ancestor = all.get(parent);
    if (!ancestor || !isBox(ancestor)) return "";
    parent = ancestor.inside;
  }
  return item.inside;
}

function syncModelCells(
  graph: Graph,
  document: CanvasDocument,
  all: Map<string, Item>,
  drawing: Drawing,
  force: boolean
) {
  const model = graph.getDataModel();
  const parent = graph.getDefaultParent();
  model.beginUpdate();
  try {
    Object.values(model.cells || {})
      .filter((cell) => cell.id && cell.id !== "0" && cell.id !== "1" && !all.has(cell.id))
      .forEach((cell) => model.remove(cell));
    all.forEach((item) => {
      let cell = model.getCell(item.id);
      if (!cell) {
        cell = new Cell(item.name, new Geometry(), {});
        cell.setId(item.id);
        cell.setVertex(isBox(item));
        cell.setEdge(!isBox(item));
        model.add(parent, cell);
      }
    });
    const boxes = [...all.values()].filter(isBox);
    const paths = [...all.values()].filter((item) => !isBox(item));
    for (const item of [...boxes, ...paths]) {
      const parentId = safeParent(item, all);
      updateCell(graph, document, item, model.getCell(parentId) || parent, all, drawing, force);
    }
    applyStacking(graph, all);
  } finally {
    model.endUpdate();
  }
}

/** `bright` names the items drawn at full strength while the rest dim; null dims nothing. */
export function projectDocument(
  graph: Graph,
  document: CanvasDocument,
  presenting = false,
  bright: Set<string> | null = null,
  force = true,
  hiddenLayers: ReadonlySet<string> = new Set(),
  pictures: PictureSource = pictureImage
) {
  const layers = document.layerList();
  // Hidden items, what collapsed ones fold away and this person's hidden layers stay in the
  // document and out of the graph.
  const shown = visibleItems(document.list());
  const offLayers = hiddenByLayers(shown, hiddenLayers, layers);
  const items = offLayers.size ? shown.filter((item) => !offLayers.has(item.id)) : shown;
  // Underlays come first, so they stack under the content placed over each slide.
  const underlaid = underlays(items);
  const targetIds = new Set(
    items.filter((item) => item.type === "highlight").map((item) => item.target)
  );
  const targets = new Map(
    items
      .filter((item) => targetIds.has(item.id))
      .map((item) => [
        item.id,
        { ...item, look: effectiveAppearance(item, document.namedStyle(item.style)) },
      ])
  );
  // Template copies beneath slides, so a click on one reaches the slide; then slides, each layer
  // bottom to top, and markup. Copies come from shown items, so a hidden layer's are gone too.
  const ordered = [...underlaid, ...layeredStack(items, layers)];
  const seenHighlights = new Set<string>();
  const all = new Map(
    ordered.map((item) => [
      item.id,
      highlighted(item, targets, seenHighlights, document.namedStyle(item.style)),
    ])
  );
  const drawing: Drawing = {
    presenting,
    underlaid: new Set(underlaid.map((item) => item.id)),
    // A presentation shows a locked layer as any other; nothing is edited there anyway.
    layerLocked: lockedByLayers(items, layers),
    bright,
    pictures,
  };
  syncModelCells(graph, document, all, drawing, force);
  // What someone locked a layer over is no longer this person's to move.
  const passive = graph.getSelectionCells().filter(isPassive);
  if (passive.length) graph.removeSelectionCells(passive);
}

function applyStacking(graph: Graph, visible: Map<string, Item>) {
  const model = graph.getDataModel();
  const nextIndex = new Map<Cell, number>();
  // `visible` follows document stacking order, so each parent's children arrive in order.
  for (const id of visible.keys()) {
    const cell = model.getCell(id)!;
    const parent = cell.parent!;
    const index = nextIndex.get(parent) ?? 0;
    nextIndex.set(parent, index + 1);
    if (parent.getChildAt(index) !== cell) model.add(parent, cell, index);
  }
}

function updateCell(
  graph: Graph,
  document: CanvasDocument,
  item: Item,
  parent: Cell,
  all: Map<string, Item>,
  drawing: Drawing,
  force: boolean
) {
  const model = graph.getDataModel();
  const cell = model.getCell(item.id)!;
  const origin = all.get(parent.id!) || { x: 0, y: 0 };
  const inputs = projectionInputs(document, item, parent, origin, drawing);
  if (!needsProjection(cell, inputs, force)) return;
  if (cell.parent !== parent) model.add(parent, cell);
  if (cell.value !== item.name) model.setValue(cell, item.name);
  const style = cellStyle(item, document, drawing);
  if (!stylesEqual(style, cell.getStyle())) model.setStyle(cell, style);
  if (isLink(item)) attachTerminals(graph, item, cell);
  const geometry = cell.isEdge()
    ? edgeGeometry(item, origin)
    : boxGeometry(item, origin, document.namedStyle(item.style));
  if (!cell.geometry?.equals(geometry)) model.setGeometry(cell, geometry);
  projected.set(cell, inputs);
}

/** An item's style as drawn now: its own look, dimmed outside a focus, faint as an underlay. */
function cellStyle(item: Item, document: CanvasDocument, drawing: Drawing) {
  const dimmed = drawing.bright !== null && !drawing.bright.has(item.id);
  const image = item.type === "view3d" ? sceneImage(document, item) : undefined;
  const own = objectStyle(
    item,
    document.namedStyle(item.style),
    drawing.presenting,
    dimmed,
    image,
    drawing.pictures
  );
  if (drawing.underlaid.has(item.id)) return underlayStyle(own, drawing.presenting);
  return drawing.layerLocked.has(item.id) ? lockedLayerStyle(own) : own;
}

/** A box's geometry within its holder; a collapsed frame is drawn as its title bar alone. */
function boxGeometry(item: Item, origin: { x: number; y: number }, named: Look) {
  const height = collapsedHeight(item, named) ?? item.height;
  return new Geometry(item.x - origin.x, item.y - origin.y, item.width, height);
}

/** A line's x and y place its label along it, as maxGraph's relative edge geometry does. */
function edgeGeometry(item: Item, origin: { x: number; y: number }) {
  const geometry = new Geometry(item.x, item.y, item.width, item.height);
  geometry.relative = true;
  const points = offsetPoints(item.points, -origin.x, -origin.y);
  if (item.type === "drawing" && points.length) {
    geometry.sourcePoint = new Point(...points[0]);
    geometry.targetPoint = new Point(...points[points.length - 1]);
    geometry.points = points.slice(1, -1).map((p) => new Point(...p));
  } else geometry.points = points.map((p) => new Point(...p));
  return geometry;
}

function attachTerminals(graph: Graph, item: Item, cell: Cell) {
  const model = graph.getDataModel();
  const source = model.getCell(item.from);
  const target = model.getCell(item.to);
  if (cell.source !== source) model.setTerminal(cell, source, true);
  if (cell.target !== target) model.setTerminal(cell, target, false);
}

function stylesEqual(style: CellStyle, current: CellStyle) {
  return (
    Object.keys(style).length === Object.keys(current).length &&
    Object.entries(style).every(([key, value]) => current[key as keyof CellStyle] === value)
  );
}
