import type { CanvasDocument } from "../document/canvasDocument";
import { selectedSolids, solidParts } from "../document/scene3d";
import { cameraWords, solidStatement } from "./scenes";
import { listComments, type CanvasComment } from "../document/comments";
import { deckOf } from "../document/slides";
import { BASE_LAYER, BASE_LAYER_NAME, type Layer } from "../document/layers";
import {
  FLAGS,
  isLink,
  type FlowArrangement,
  type Item,
  type Look,
  type Port,
} from "../document/types";
import { SIDES, DRAWING_WORDS } from "./syntax";
import { isDefaultTidy, type TreeLayoutOptions } from "../document/treeLayout";
import { lookEntries } from "./look";
import { exportItems } from "../document/exportItems";
import { selectedItems } from "../document/relations";
import { renamePictures } from "../document/pictures";
import { isAttachedStamp } from "../document/stamps";
import { isWebLink } from "./fields";
import type { Clock } from "../document/clock";
import type { Calibration } from "../document/units";
import { spatialOrder } from "./spatial";
import { canonicalSources } from "../document/sourceReferences";
import { assemblySelection, partClosure, type Parts, type WoodPart } from "../document/woodworking";
import { MODULE_IDS, moduleEnabled } from "../document/modules";

/**
 * Writes canvas items as statements of the canvas language. The printed form is canonical: an item
 * that has not changed always prints the same, so comparing printed items finds changes.
 */
export const LANGUAGE_VERSION = 1;

const INDENT = "  ";
const BARE = /^[A-Za-z_][A-Za-z0-9_:/-]*$/;

export function quote(text: string) {
  if (text.includes("\n")) return rawQuote(text);
  return `"${text.replaceAll("\\", "\\\\").replaceAll('"', '\\"').replaceAll("\n", "\\n").replaceAll("\t", "\\t")}"`;
}

/** Raw strings frame, rather than escape, Markdown and LaTeX. Pick a collision-free delimiter. */
function rawQuote(text: string) {
  const longest = Math.max(2, ...[...text.matchAll(/"+/g)].map((match) => match[0].length));
  const delimiter = '"'.repeat(longest + 1);
  return `${delimiter}\n${text}\n${delimiter}`;
}

/** A word as written: bare when the language reads it as one word, quoted otherwise. */
function word(text: string) {
  return BARE.test(text) && !text.includes("--") && !text.includes("->") ? text : quote(text);
}

/** How a topic remembers to be tidied, written only when it differs from the default. */
function tidyWords(tidy: TreeLayoutOptions) {
  if (isDefaultTidy(tidy)) return [];
  const words = ["tidy"];
  if (tidy.direction !== "sides") words.push(tidy.direction);
  if (tidy.compact) words.push("compact");
  if (tidy.sorted) words.push("sorted");
  return words;
}

/** A node's clock: its kind, a timer's length, and what it has counted and when it started. */
function clockWords(clock: Clock | null) {
  if (!clock) return [];
  const words = ["clock", clock.kind];
  if (clock.kind === "timer") words.push(String(clock.duration));
  if (clock.elapsed) words.push("elapsed", String(clock.elapsed));
  if (clock.started) words.push("started", String(clock.started));
  return words;
}

/** Shared item fields in their canonical printed order. */
function fieldWords(item: Item) {
  const parts: string[] = [
    "z",
    number(item.order),
    ...FLAGS.filter((flag) => item[flag]),
    ...layerWords(item),
  ];
  parts.push(...panelWords(item));
  parts.push(...depictionWords(item));
  parts.push(...tidyWords(item.tidy), ...clockWords(item.clock));
  if (item.tags.length) parts.push("tags", item.tags.join(", "));
  if (item.marker !== "none") parts.push("marker", item.marker);
  if (item.task !== "none") parts.push("task", item.task);
  if (item.link) parts.push("link", isWebLink(item.link) ? quote(item.link) : item.link);
  for (const { path, anchor } of canonicalSources(item.sources)) {
    parts.push("source", quote(path));
    if (anchor) parts.push("anchor", quote(anchor));
  }
  for (const [key, value] of Object.entries(item.properties).sort(([a], [b]) => a.localeCompare(b)))
    parts.push("property", key, quote(value));
  return parts;
}

function depictionWords(item: Item) {
  if (item.type === "view3d") return ["scene", item.scene, cameraWords(item.camera)];
  return item.wood ? ["depicts", item.wood.part, item.wood.projection] : [];
}
function panelWords(item: Item) {
  const words = item.scaleContents ? ["scale-contents"] : [];
  if (item.panelCalibration) words.push(scaleStatement(item.panelCalibration, "panel-scale"));
  if (item.panelPaddingScale !== 1)
    words.push("panel-padding-scale", number(item.panelPaddingScale));
  return words;
}
function layerWords(item: Item) {
  return !item.inside && item.layer && item.layer !== BASE_LAYER ? ["in-layer", item.layer] : [];
}

function editedWords(item: Item) {
  if (!item.editedBy) return [];
  return ["edited", quote(item.editedBy), "at", String(Math.round(item.editedAt))];
}

export function number(value: number) {
  return String(value).replace("e+", "e");
}
export function scaleStatement(calibration: Calibration | null, keyword = "scale") {
  if (!calibration) return keyword === "scale" ? "scale none" : keyword + " inherit";
  return `${keyword} ${number(calibration.world)} represents ${number(calibration.distance)} ${quote(calibration.unit)}`;
}
function pair(x: number, y: number) {
  return `${number(x)},${number(y)}`;
}

/** Look properties as attributes. `skip` leaves out ones the statement already says another way. */
export function lookWords(look: Look, skip: (keyof Look)[] = []) {
  const parts: string[] = [];
  for (const [key, definition] of lookEntries) {
    const value = look[key];
    if (value === undefined || skip.includes(key)) continue;
    const name = definition.word;
    if (typeof value === "boolean") parts.push(value ? name : `${name} off`);
    else if (typeof value === "number") parts.push(`${name} ${number(value)}`);
    else if (key === "badge") parts.push(`${name} ${value ? word(value) : "none"}`);
    else parts.push(`${name} ${value}`);
  }
  return parts;
}

function names(item: Item) {
  const parts: string[] = [];
  if (item.name || item.subtitle || DRAWING_WORDS.has(item.id)) parts.push(quote(item.name));
  if (item.subtitle) parts.push("/", quote(item.subtitle));
  return parts;
}

function portText(port: Port | null) {
  if (!port) return "";
  const side = Object.entries(SIDES).find(
    ([, value]) => value[0] === port[0] && value[1] === port[1]
  );
  return side ? `.${side[0]}` : `.(${pair(port[0], port[1])})`;
}

/** Whether a line is `<->`: the default arrow at its end and an arrow at its start. */
function bothEnds(item: Item) {
  return item.type === "line" && item.look.startArrow === "arrow" && item.look.arrow === undefined;
}

function arrowOf(item: Item) {
  if (item.type === "branch") return "=>";
  if (item.type === "reference") return "..>";
  if (bothEnds(item)) return "<->";
  return item.look.arrow === "none" ? "--" : "->";
}

/** Look properties the line's arrow already says. */
function arrowSkips(item: Item): (keyof Look)[] {
  if (bothEnds(item)) return ["startArrow"];
  return item.type === "line" && item.look.arrow === "none" ? ["arrow"] : [];
}

/** A line's statement. `present` limits its holder to items printed with it. */
export function linkStatement(item: Item, present?: Set<string>) {
  const parts = [
    `${item.from}${portText(item.fromPort)}`,
    arrowOf(item),
    `${item.to}${portText(item.toPort)}`,
  ];
  if (item.name) parts.push(quote(item.name));
  parts.push("as", item.id);
  if (item.style) parts.push(item.style);
  parts.push(
    ...fieldWords(item),
    ...lookWords(item.look, arrowSkips(item)),
    ...route(item, present),
    ...editedWords(item)
  );
  return parts.join(" ");
}

/** Where a line runs: bend points, its label's place, and the group it moves with. */
function route(item: Item, present?: Set<string>) {
  const parts: string[] = [];
  if (item.points.length) parts.push("via", ...item.points.map(([x, y]) => pair(x, y)));
  if (item.x || item.y) parts.push("label-at", pair(item.x, item.y));
  if (item.inside && (!present || present.has(item.inside))) parts.push("in", item.inside);
  return parts;
}

/** What an item is beyond its type: stencil, style, icon, the line it sits on, its picture. */
function identity(item: Item) {
  const parts = inkWords(item);
  if (item.type === "node" && item.stencil !== "rectangle" && item.stencil !== "icon")
    parts.push(item.stencil);
  if (item.style && item.type !== "view3d") parts.push(item.style);
  if (item.icon) parts.push("icon", word(item.icon));
  if (item.onLine) parts.push("on", item.onLine);
  if (item.picture) {
    parts.push("hash", item.picture.hash, "format", item.picture.format);
    if (item.picture.stored) parts.push("stored");
  }
  return [...parts, ...deckWords(item)];
}

function inkWords(item: Item) {
  const parts: string[] = [];
  if (item.type === "drawing" || item.type === "highlight")
    parts.push(item.markup ? "markup" : "workspace");
  if (item.type === "drawing") parts.push("ink", item.ink);
  if (item.target) parts.push("target", item.target);
  if (item.spot) parts.push("spot", pair(...item.spot));
  return parts;
}

/** A slide's deck and number; nothing for other items. */
function deckWords(item: Item) {
  return item.type === "slide" ? ["deck", word(deckOf(item)), number(item.slide)] : [];
}

/** A kept arrangement: `row`, `column` or `grid N`, then how members line up and their gap. */
function arrangeWords(arrangement: FlowArrangement) {
  const { how, align, gap } = arrangement;
  const parts: string[] = how === "grid" ? [how, number(arrangement.columns)] : [how];
  if (align !== "center") parts.push(align);
  parts.push("gap", number(gap));
  return parts;
}

/** One item's statement, without what it holds. `standalone` names its holder with `in`. */
export function itemStatement(item: Item, standalone = false) {
  if (isLink(item)) return linkStatement(item);
  const parts: string[] = [item.type, item.id, ...names(item), ...identity(item)];
  if (item.arrange.how !== "free") parts.push(...arrangeWords(item.arrange));
  parts.push(...fieldWords(item), ...lookWords(item.look));
  if (item.type === "drawing") parts.push("points", ...item.points.map(([x, y]) => pair(x, y)));
  else {
    if (!isAttachedStamp(item)) parts.push("at", pair(item.x, item.y));
    parts.push("size", pair(item.width, item.height));
  }
  if (standalone && item.inside) parts.push("in", item.inside);
  parts.push(...editedWords(item));
  // At the end of a 3D declaration, a style named "scene" cannot consume another attribute.
  if (item.type === "view3d" && item.style) parts.push(item.style);
  return parts.join(" ");
}

function printTree(items: Item[], lines: string[], layers: Layer[], contextItems = items) {
  const compare = spatialOrder(items, layers, itemStatement, contextItems);
  const present = new Set(items.map((item) => item.id));
  const children = new Map<string, Item[]>();
  for (const item of items) {
    if (isLink(item)) continue;
    const holder = present.has(item.inside) ? item.inside : "";
    children.set(holder, [...(children.get(holder) ?? []), item]);
  }
  const visit = (item: Item, depth: number) => {
    const held = (children.get(item.id) ?? []).sort(compare);
    const statement = INDENT.repeat(depth) + itemStatement(item);
    if (!held.length) {
      lines.push(statement);
      return;
    }
    lines.push(`${statement} {`);
    held.forEach((child) => visit(child, depth + 1));
    lines.push(`${INDENT.repeat(depth)}}`);
  };
  (children.get("") ?? []).sort(compare).forEach((item) => visit(item, 0));
  items
    .filter(isLink)
    .sort(compare)
    .forEach((item) => lines.push(linkStatement(item, present)));
}

export function discussionStatements(comments: CanvasComment[]) {
  const lines: string[] = [];
  for (const root of comments.filter((comment) => !comment.thread)) {
    lines.push(`discussion on ${root.on}${root.resolved ? " resolved" : ""} {`);
    for (const comment of [root, ...comments.filter((reply) => reply.thread === root.id)])
      lines.push(
        `${INDENT}comment ${comment.id} ${quote(comment.author)} at ${comment.time} ${quote(comment.text)}`
      );
    lines.push("}");
  }
  return lines;
}

export function styleStatements(document: CanvasDocument, used?: Set<string>) {
  return [...document.styles.entries()]
    .filter(([name]) => !used || used.has(name))
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([name, look]) => ["style", name, ...lookWords(look)].join(" "));
}

/**
 * Layer declarations bottom to top. Each new layer goes on top when read back, so only the base
 * layer, which always exists, says where it sits; it is left out while it is plain and lowest.
 */
export function layerStatements(layers: Layer[], used?: Set<string>, defaultLayer = BASE_LAYER) {
  const lines: string[] = [];
  layers.forEach((layer, index) => {
    if (used && !used.has(layer.id)) return;
    const words = layerWordsOf(layer, layers[index - 1]?.id ?? "");
    if (layer.id === defaultLayer && layer.id !== BASE_LAYER) words.push("default");
    // The base layer needs no line while it is plain: lowest, unnamed and unlocked.
    if (layer.id !== BASE_LAYER || words.length > 3 || layer.name !== BASE_LAYER_NAME)
      lines.push(words.join(" "));
  });
  return lines;
}

/** A layer's declaration: its name, the base layer's place when it is not lowest, and its lock. */
function layerWordsOf(layer: Layer, below: string) {
  const words = ["layer", layer.id, quote(layer.name)];
  if (layer.id === BASE_LAYER && below) words.push("above", below);
  if (layer.locked) words.push("locked");
  return words;
}

/** Items in spatial order, nested by what holds them, with their links after. */
export function printItems(items: Item[], layers: Layer[] = [], contextItems = items) {
  const lines: string[] = [];
  printTree(items, lines, layers, contextItems);
  return lines.join("\n");
}

export interface PrintOptions {
  includeMarkup: boolean;
  /** Only these items, with what they hold; everything when empty. */
  ids: string[];
  /** Picture bytes to carry, for a file that must open anywhere. */
  data: { hash: string; type: string; data: string }[];
  /** Picture storage identities in this output; authored text is unchanged. */
  pictureRenames: Map<string, string>;
}

function canvasSettings(document: CanvasDocument) {
  const lines = MODULE_IDS.map(
    (id) => `module ${id} ${moduleEnabled(document, id) ? "on" : "off"}`
  );
  const calibration = document.calibration();
  if (calibration || moduleEnabled(document, "woodworking"))
    lines.unshift(scaleStatement(calibration));
  return lines;
}

/** The canvas, or part of it, as a complete text: the saved file and what agents read. */
export function printCanvas(document: CanvasDocument, input: Partial<PrintOptions> = {}) {
  const options: PrintOptions = {
    includeMarkup: true,
    ids: [],
    data: [],
    pictureRenames: new Map(),
    ...input,
  };
  const all = renamePictures(document.list(), options.pictureRenames);
  const layers = document.layerList();
  const known = new Set(layers.map((layer) => layer.id));
  // A layer a peer deleted while another moved items into it reads, and prints, as the base layer.
  const chosen = exportItems(all, options.ids, options.includeMarkup).map((item) =>
    item.layer && !known.has(item.layer) ? { ...item, layer: "" } : item
  );
  const ids = new Set(chosen.map((item) => item.id));
  const used = new Set(chosen.map((item) => item.style).filter(Boolean));
  const whole = !options.ids.length;
  const lines = [`arconis ${LANGUAGE_VERSION}`, `title ${quote(document.title())}`];
  if (whole) lines.push(...canvasSettings(document));
  const scope = whole ? undefined : chosen;
  const solids = selectedSolids(document.solids, scope);
  lines.push(...partStatements(document.wood.parts(), scope, solidParts(solids)));
  lines.push(...solids.map(([key, solid]) => solidStatement(key, solid)));
  lines.push(...styleStatements(document, whole ? undefined : used));
  const layersUsed = new Set(chosen.filter((item) => !item.inside).map((item) => item.layer));
  // The room's own settings, its default layer and opening view, travel only with the whole canvas.
  const defaultLayer = whole ? document.defaultLayer() : BASE_LAYER;
  lines.push(...layerStatements(layers, whole ? undefined : layersUsed, defaultLayer));
  printTree(chosen, lines, layers, all);
  // After the items, so the object it names has been declared when the file is read.
  if (whole && document.opening()) lines.push(`opening ${document.opening()}`);
  lines.push(...discussionStatements(listComments(document).filter((c) => ids.has(c.on))));
  for (const picture of options.data)
    lines.push(`data ${picture.hash} ${picture.type} ${quote(picture.data)}`);
  return `${lines.join("\n")}\n`;
}

/** The named items with everything they hold, and the links among them. */
export function chosenItems(all: Item[], ids: string[]) {
  return selectedItems(all, ids);
}

export function partStatement(id: string, part: WoodPart) {
  const fields = Object.entries(part.facts).sort(([a], [b]) => a.localeCompare(b));
  return ["part", id, part.kind, ...fields.flatMap(([key, value]) => [key, quote(value)])].join(
    " "
  );
}
export function partStatements(parts: Parts, views?: Item[], extraParts: string[] = []) {
  const ids = views
    ? partClosure(
        parts,
        assemblySelection(parts, [
          ...extraParts,
          ...views.flatMap((item) => (item.wood ? [item.wood.part] : [])),
        ])
      )
    : new Set(parts.keys());
  return [...ids]
    .sort((a, b) => a.localeCompare(b))
    .flatMap((id) => {
      const part = parts.get(id);
      return part ? [partStatement(id, part)] : [];
    });
}
