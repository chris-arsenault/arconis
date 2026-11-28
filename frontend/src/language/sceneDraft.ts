import { placeSolids } from "../document/solidPlacement";
import { placementKey, sceneSolids } from "../document/scene3d";
import { newId } from "../document/ids";
import type { Solid } from "../document/scene3d";
import { isStock } from "../document/woodworking";
import type { Draft } from "./draft";
import { LanguageError } from "./lexer";
import type { Statement } from "./syntax";

export class SceneDraft {
  private changes = new Map<string, Solid | null>();
  private aliases = new Map<string, string>();
  private occupied: Set<string>;
  constructor(
    private draft: Draft,
    private importing: boolean
  ) {
    this.occupied = new Set([
      ...draft.document.list().map((i) => i.scene),
      ...Array.from(draft.document.solids.keys(), (k) => k.split("/")[0]),
    ]);
  }
  private scene(id: string) {
    if (!this.importing || this.draft.linkSceneViews) return id;
    const mapped = this.aliases.get(id);
    if (mapped) return mapped;
    const target = this.occupied.has(id) ? newId((s) => this.occupied.has(s)) : id;
    this.occupied.add(target);
    this.aliases.set(id, target);
    return target;
  }
  write(s: Extract<Statement, { kind: "solid" }>) {
    if (this.draft.linkSceneViews) return;
    const key = this.scene(s.scene) + "/" + s.id;
    if (this.importing && (!s.solid || this.changes.has(key)))
      throw new LanguageError("A file declares each solid once.", s.line);
    if (!s.solid && !this.draft.document.solids.has(key) && !this.changes.get(key))
      throw new LanguageError("Unknown solid " + key, s.line);
    this.changes.set(key, s.solid);
  }
  private all() {
    return new Map<string, Solid | null>([...this.draft.document.solids, ...this.changes]);
  }
  repoint(from: string, to: string) {
    for (const [key, solid] of this.all())
      if (solid && "part" in solid.geometry && solid.geometry.part === from)
        this.changes.set(key, { ...solid, geometry: { part: to } });
  }
  private bindImports() {
    for (const id of this.draft.created) {
      const item = this.draft.items.get(id);
      if (item?.type === "view3d") item.scene = this.scene(item.scene);
    }
    for (const [key, solid] of this.changes)
      if (solid && "part" in solid.geometry)
        this.changes.set(key, {
          ...solid,
          geometry: { part: this.draft.wood.importedPart(solid.geometry.part) },
        });
  }
  private checkCameras(records: ReadonlyMap<string, Solid>) {
    for (const item of this.draft.items.values()) {
      if (item.type !== "view3d" || !item.camera.focus) continue;
      const key = item.scene + "/" + item.camera.focus;
      if (records.has(key)) continue;
      const before = this.draft.document.get(item.id);
      if (
        this.draft.linkSceneViews ||
        this.changes.get(key) === null ||
        before?.camera.focus === item.camera.focus
      ) {
        item.camera = { ...item.camera, focus: "" };
      } else throw new LanguageError("Unknown camera focus " + key);
    }
  }
  finish() {
    if (this.importing) this.bindImports();
    const records = this.all();
    const solids = new Map(
      [...records].filter((pair): pair is [string, Solid] => pair[1] !== null)
    );
    this.checkCameras(solids);
    for (const scene of new Set(Array.from(this.changes.keys(), (key) => key.split("/")[0]))) {
      const invalid = placeSolids(sceneSolids(solids, scene), () => [1, 1, 1]).find((s) => !s.size);
      if (invalid)
        throw new LanguageError(
          "Missing or circular face alignment on " + scene + "/" + invalid.id
        );
    }
    const placed = new Map<string, string>();
    for (const [key, solid] of records) {
      if (!solid || !("part" in solid.geometry)) continue;
      const placement = placementKey(key, solid)!;
      const existing = placed.get(placement);
      if (existing)
        throw new LanguageError(
          solid.geometry.part +
            " is already placed at " +
            existing +
            ". Edit that placement or create another physical piece."
        );
      placed.set(placement, key);
      const part = this.draft.wood.parts.get(solid.geometry.part);
      if (!part || !isStock(part))
        throw new LanguageError(key + " needs an existing board or panel: " + solid.geometry.part);
    }
  }
  private replacedPlacements() {
    const visible = this.draft.document.solids;
    const replaced = new Set<string>();
    for (const [key, next] of this.changes) {
      const old = visible.get(key);
      const previous = old && placementKey(key, old);
      if (previous && (!next || placementKey(key, next) !== previous)) replaced.add(previous);
    }
    return replaced;
  }
  commit() {
    if (!this.changes.size) return;
    const { solidRecords } = this.draft.document;
    const replaced = this.replacedPlacements();
    // Removing a placement also removes any known concurrent copies hidden behind it.
    if (replaced.size) {
      for (const [key, solid] of solidRecords) {
        const placement = placementKey(key, solid);
        if (placement && replaced.has(placement)) solidRecords.delete(key);
      }
    }
    for (const [key, solid] of this.changes) {
      if (solid) solidRecords.set(key, solid);
      else solidRecords.delete(key);
    }
  }
}
