import * as Y from "yjs";
import { LOCAL, isLink, type Item, type ItemType, type Look } from "./types";
import { compareStacking } from "./geometry";
import { newId } from "./ids";
import { CompletedActions } from "./actions";
import { removalClosure } from "./relations";
import { canHoldAnything } from "./capabilities";
import { BASE_LAYER, inLayers, layerOf, orderedLayers, type LayerRecord } from "./layers";
import { BLANK, defaultSize } from "./itemDefaults";
import { startsAsMarkup } from "./ink";
import { forgetStamps, isAttachedStamp, stampGeometry, withoutPlace } from "./stamps";
import { readSources } from "./sourceReferences";
import { readArrangement } from "./arrangement";
import { readClock } from "./clock";
import { WoodStore } from "./woodStore";
import { visibleSolids, type Solid } from "./scene3d";
import { contentScale, panelCalibration } from "./panelScale";
import { isStock, isWoodView, physicalSize, worldPerInch } from "./woodworking";
import { isCalibration, readCalibration, type Calibration } from "./units";
export { BLANK, defaultSize } from "./itemDefaults";

export class CanvasDocument {
  readonly actions = new CompletedActions();
  /**
   * Whose edits these are, in their own words. Every write through this document names them as
   * the item's last editor; empty names nobody, as on the relay, where sessions stamp their own.
   */
  author = "";
  /** The layer this participant chose for new objects, or "" while they follow the room's default. */
  private chosenLayer = "";
  private unstamped = 0;
  private listed: Item[] | null = null;
  private snapshots = new Map<string, Item>();
  private transacting = false;
  readonly doc = new Y.Doc();
  readonly solidRecords = this.doc.getMap<Solid>("scene-solids");
  private visibleSceneRecords: ReadonlyMap<string, Solid> | null = null;
  get solids(): ReadonlyMap<string, Solid> {
    if (!this.transacting && this.visibleSceneRecords) return this.visibleSceneRecords;
    const parts = this.wood.parts();
    const visible = visibleSolids(this.solidRecords, (id) => {
      const part = parts.get(id);
      return !!part && isStock(part);
    });
    if (!this.transacting) this.visibleSceneRecords = visible;
    return visible;
  }
  readonly wood = new WoodStore(this.doc);
  readonly items = this.doc.getMap<Y.Map<unknown>>("items");
  readonly meta = this.doc.getMap<string>("meta");
  /** Named looks that items refer to by name. */
  readonly styles = this.doc.getMap<Look>("styles");
  /** Content layers by id; see `document/layers.ts`. */
  readonly layers = this.doc.getMap<LayerRecord>("layers");
  /** A conversation, not an edit, so comments stay out of undo. */
  readonly comments = this.doc.getMap<string>("comments");
  readonly undo = new Y.UndoManager(
    [this.items, this.meta, this.styles, this.layers, this.wood.records, this.solidRecords],
    {
      trackedOrigins: new Set([LOCAL]),
      captureTimeout: 400,
    }
  );

  readonly sceneRevisions = new Map<string, number>();
  constructor() {
    this.solidRecords.observe((event) => {
      this.visibleSceneRecords = null;
      this.snapshots.clear();
      for (const key of event.keysChanged as Set<string>) {
        const scene = key.split("/")[0];
        this.sceneRevisions.set(scene, (this.sceneRevisions.get(scene) ?? 0) + 1);
      }
    });
    this.wood.records.observeDeep(() => {
      this.visibleSceneRecords = null;
      this.snapshots.clear();
    });
    this.meta.observe((event) => {
      if (event.keysChanged.has("scale")) this.snapshots.clear();
    });
    this.items.observeDeep((events) => {
      for (const event of events) {
        if (
          this.wood.records.size &&
          (!event.path.length ||
            ["inside", "type", "panelCalibration"].some((key) => event.changes.keys.has(key)))
        ) {
          this.snapshots.clear();
          break;
        }
        const id = event.path[0];
        if (typeof id === "string") this.snapshots.delete(id);
        else event.changes.keys.forEach((_change, key) => this.snapshots.delete(key));
      }
      forgetStamps(this.snapshots);
    });
    this.doc.on("beforeTransaction", () => {
      this.transacting = true;
      this.listed = null;
    });
    this.doc.on("afterTransaction", () => {
      this.transacting = false;
      this.listed = null;
    });
  }

  nextOrder() {
    let highest = -1;
    this.items.forEach((record) => {
      const order = record.get("order");
      if (typeof order === "number" && order > highest) highest = order;
    });
    return highest + 1;
  }

  /** An id no item in this canvas has. */
  freshId() {
    return newId((id) => this.items.has(id));
  }

  create(type: ItemType, x: number, y: number, extras: Partial<Item> = {}) {
    this.undo.stopCapturing();
    const item = this.build(type, x, y, extras);
    this.doc.transact(() => this.insert(item), LOCAL);
    this.undo.stopCapturing();
    return item.id;
  }

  /** A complete new item, not yet in the document, for inserting several in one undo step. */
  build(type: ItemType, x: number, y: number, extras: Partial<Item> = {}): Item {
    const [width, height] = defaultSize(type, extras.stencil);
    const item: Item = {
      ...BLANK,
      id: this.freshId(),
      type,
      x,
      y,
      width,
      height,
      order: this.nextOrder(),
      markup: startsAsMarkup(type),
      tags: [],
      sources: [],
      properties: {},
      points: [],
      look: {},
      ...extras,
    };
    if (type === "view3d" && !item.scene) item.scene = item.id;
    const active = this.activeLayer;
    // Contributing settles the layer, so a default changed later does not move this person.
    this.chosenLayer = active;
    if (active !== BASE_LAYER && !("layer" in extras) && !item.inside && inLayers(item))
      item.layer = active;
    return item;
  }

  insert(item: Item) {
    const record = new Y.Map<unknown>();
    this.items.set(item.id, record);
    const { name, look, ...fields } = item;
    Object.entries(fields as Record<string, unknown>).forEach(([key, value]) => {
      if ((key === "scene" || key === "camera") && item.type !== "view3d") return;
      if (value !== undefined) record.set(key, value);
    });
    const text = new Y.Text();
    record.set("name", text);
    text.insert(0, name);
    const looks = new Y.Map<unknown>();
    record.set("look", looks);
    (Object.entries(look) as [string, unknown][]).forEach(([key, value]) => {
      if (value !== undefined) looks.set(key, value);
    });
    this.stamp(record);
  }

  /** Names the person whose edits these are from now on. */
  setAuthor(name: string) {
    this.author = name;
  }

  /** Runs writes, such as opening a file, that keep the editors the items already name. */
  withoutStamps<T>(work: () => T): T {
    this.unstamped++;
    try {
      return work();
    } finally {
      this.unstamped--;
    }
  }

  /** Names this document's author as an item's last editor, now. */
  private stamp(record: Y.Map<unknown>) {
    if (!this.author || this.unstamped) return;
    record.set("editedBy", this.author);
    record.set("editedAt", Date.now());
  }

  /** Names someone as an item's last editor; sessions on the relay stamp their agent this way. */
  stampEditor(id: string, author: string, time = Date.now()) {
    const record = this.items.get(id);
    if (!record) return;
    this.doc.transact(() => {
      record.set("editedBy", author);
      record.set("editedAt", time);
    }, LOCAL);
  }

  get(id: string): Item | null {
    const record = this.items.get(id);
    if (!record) return null;
    const stored = record.toJSON() as Partial<Item>;
    // Peers write records, so one without a known shape is left out rather than trusted.
    if (typeof stored.type !== "string") return null;

    // Slides once held what was dropped on them; such contents now sit at the top level.
    if (stored.inside && !canHoldAnything(this.items.get(stored.inside)?.get("type")))
      stored.inside = "";
    return {
      ...BLANK,
      ...stored,
      ...this.viewGeometry(stored),
      panelCalibration: panelCalibration(stored),
      id,
      markup: stored.type === "stamp" || (stored.markup ?? stored.type === "highlight"),
      arrange: readArrangement(stored.arrange),
      clock: readClock(stored.clock),
      sources: readSources(stored.sources),
    } as Item;
  }

  private viewGeometry(stored: Partial<Item>) {
    if (stored.type === "view3d") {
      const camera = stored.camera ?? BLANK.camera;
      return {
        wood: null,
        camera:
          camera.focus && !this.solids.has(stored.scene + "/" + camera.focus)
            ? { ...camera, focus: "" }
            : camera,
      };
    }
    if (isAttachedStamp(stored))
      return { wood: null, ...stampGeometry(stored, this.items, (id) => this.get(id)) };
    if (!isWoodView(stored.wood)) return { wood: null };
    if (isLink(stored as Item)) return { wood: stored.wood };
    const scale = worldPerInch(this.contentScale(stored.inside ?? "").calibration);
    return { wood: stored.wood, ...physicalSize(this.wood.parts(), stored.wood, scale) };
  }

  /** Visible items in stacking order. Callers must not mutate the shared result. */
  list() {
    if (this.listed) return this.listed;
    const items = [...this.items.keys()]
      .map((id) => (this.transacting ? this.get(id) : this.snapshot(id)))
      .filter((item): item is Item => item !== null)
      .filter((item) => !isLink(item) || (this.items.has(item.from) && this.items.has(item.to)))
      .sort(compareStacking);
    if (!this.transacting) this.listed = items;
    return items;
  }

  /** Reuse unchanged read-only list entries; reads inside a transaction always see live fields. */
  private snapshot(id: string) {
    const known = this.snapshots.get(id);
    if (known) return known;
    const item = this.get(id);
    if (item) this.snapshots.set(id, item);
    return item;
  }

  /** Every content layer, bottom to top, the base layer included. */
  layerList() {
    return orderedLayers(this.layers.entries());
  }

  /** Applies named edits; omitted keys stay unchanged. Removing a stored key restores its default. */
  patch(id: string, values: Partial<Item>, intent: "edit" | "placement" = "edit") {
    const record = this.items.get(id);
    if (!record) return;
    const current = this.get(id)!;
    values = withoutPlace(current, values);
    // Contents are in their holder's layer; one leaving its holders stays in the layer it was in.
    if (values.inside !== undefined && values.inside !== current.inside && !("layer" in values)) {
      const layer = values.inside ? "" : layerOf(current, (holder) => this.get(holder));
      values = { ...values, layer: layer && layer !== BASE_LAYER ? layer : "" };
    }
    this.doc.transact(() => {
      let changed =
        !!current.wood &&
        intent === "edit" &&
        (values.inside === undefined || values.inside === current.inside) &&
        this.wood.resize(
          current,
          values,
          worldPerInch(this.contentScale(current.inside).calibration)
        );
      Object.entries(values as Record<string, unknown>).forEach(([key, value]) => {
        if (key === "id" || key === "editedBy" || key === "editedAt") return;
        if (key === "name") this.editText(id, String(value));
        else if (key === "look") this.patchLook(id, value as Look);
        else if (value === undefined) {
          if (record.has(key)) {
            record.delete(key);
            changed = true;
          }
        } else if (JSON.stringify(current[key as keyof Item]) !== JSON.stringify(value)) {
          record.set(key, value);
          changed = true;
        }
      });
      if (values.editedBy !== undefined && values.editedAt !== undefined) {
        record.set("editedBy", values.editedBy);
        record.set("editedAt", values.editedAt);
      } else if (changed) this.stamp(record);
    }, LOCAL);
  }

  /** Sets look properties; an undefined value returns that property to its default. */
  patchLook(id: string, values: Look) {
    const record = this.items.get(id);
    const looks = record?.get("look") as Y.Map<unknown> | undefined;
    if (!record || !looks) return;
    this.doc.transact(() => {
      let changed = false;
      (Object.entries(values) as [string, unknown][]).forEach(([key, value]) => {
        if (value === undefined) {
          if (looks.has(key)) {
            looks.delete(key);
            changed = true;
          }
        } else if (looks.get(key) !== value) {
          looks.set(key, value);
          changed = true;
        }
      });
      if (changed) this.stamp(record);
    }, LOCAL);
  }

  text(id: string) {
    return this.items.get(id)?.get("name") as Y.Text | undefined;
  }

  editText(id: string, value: string) {
    const text = this.text(id);
    if (!text) return;
    const current = text.toString();
    let start = 0;
    while (start < current.length && start < value.length && current[start] === value[start])
      start++;
    let end = 0;
    while (
      end < current.length - start &&
      end < value.length - start &&
      current.at(-1 - end) === value.at(-1 - end)
    )
      end++;
    if (current === value) return;
    this.doc.transact(() => {
      text.delete(start, current.length - start - end);
      text.insert(start, value.slice(start, value.length - end));
      this.stamp(this.items.get(id)!);
    }, LOCAL);
  }

  /** Removes items with everything they hold, the nodes sitting on them and their links. */
  remove(ids: string[]) {
    this.undo.stopCapturing();
    const removed = removalClosure(this.list(), ids);
    this.doc.transact(() => removed.forEach((id) => this.items.delete(id)), LOCAL);
    this.undo.stopCapturing();
  }

  /** The look a named style gives, or nothing for an unknown name. */
  namedStyle(name: string): Look {
    return (name && this.styles.get(name)) || {};
  }
  setStyle(name: string, look: Look | null) {
    this.doc.transact(() => {
      if (look) this.styles.set(name, look);
      else this.styles.delete(name);
    }, LOCAL);
  }

  rename(title: string) {
    this.doc.transact(() => this.meta.set("title", title), LOCAL);
  }
  title() {
    return this.meta.get("title") || "Untitled canvas";
  }

  calibration() {
    return readCalibration(this.meta.get("scale"));
  }

  contentScale(holder: string) {
    return contentScale(holder, this.calibration(), (id) => {
      const record = this.items.get(id);
      const inside = record?.get("inside");
      if (record)
        return {
          inside: typeof inside === "string" ? inside : "",
          type: record.get("type") as ItemType,
          panelCalibration: record.get("panelCalibration") as Calibration | null,
        };
    });
  }

  /**
   * The layer this participant's new top-level objects go into: the one they chose, or the
   * room's default until they choose. Local, like `author`; an agent's writes name their layer
   * instead. A layer that was deleted or locked gives way to the default.
   */
  get activeLayer() {
    const chosen = this.layerList().find((layer) => layer.id === this.chosenLayer);
    return chosen && !chosen.locked ? chosen.id : this.defaultLayer();
  }
  set activeLayer(id: string) {
    this.chosenLayer = id;
  }

  /** The layer everyone's new objects go into on entering the room; the base layer unless set. */
  defaultLayer() {
    const id = this.meta.get("defaultLayer") ?? BASE_LAYER;
    const layer = this.layerList().find((candidate) => candidate.id === id);
    return layer && !layer.locked ? id : BASE_LAYER;
  }
  setDefaultLayer(id: string) {
    this.doc.transact(() => {
      if (id === BASE_LAYER) this.meta.delete("defaultLayer");
      else this.meta.set("defaultLayer", id);
    }, LOCAL);
  }

  /**
   * The object the room opens on, or "" when it opens at the origin. It is one of the jump
   * points, so removing that mark, or the object, returns the room to the origin.
   */
  opening() {
    const id = this.meta.get("opening") ?? "";
    return this.items.get(id)?.get("jump") === true ? id : "";
  }
  setOpening(id: string) {
    this.doc.transact(() => {
      if (id) this.meta.set("opening", id);
      else this.meta.delete("opening");
    }, LOCAL);
  }

  setCalibration(value: Calibration | null) {
    if (value !== null && !isCalibration(value))
      throw new Error("Scale needs a positive world distance, distance and unit.");
    this.doc.transact(() => {
      if (value) this.meta.set("scale", JSON.stringify(value));
      else this.meta.delete("scale");
    }, LOCAL);
  }
  destroy() {
    this.undo.destroy();
    this.doc.destroy();
  }
}
