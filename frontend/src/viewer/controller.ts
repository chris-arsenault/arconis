import { Graph, InternalEvent } from "@maxgraph/core";
import { subscribeIcons } from "../assets/icons/catalog";
import { selectedItems, visibleItems, worldBounds } from "../document/relations";
import type { Item } from "../document/types";
import { configureCulling } from "../editor/culling";
import "../editor/inkShape";
import { refreshInkView } from "../editor/inkView";
import { LabelMarks } from "../editor/marks";
import { configurePanels } from "../editor/panels";
import { projectDocument } from "../editor/projection";
import { configureRendering } from "../editor/rendering";
import { clampScale, observeGraphViewport, syncZoom, zoomAt, ZOOM_STEP } from "../editor/zoom";
import type { LoadedViewerDocument } from "./document";
import { bindViewerGestures } from "./gestures";

export type ViewerControllerOptions = Partial<{
  /** Optional item ID (such as a frame or slide) to fit initially instead of the whole canvas. */
  focus: string;
  /** Whether to draw the calibrated background grid (defaults to false for clean reading embeds). */
  showGrid: boolean;
}>;

function targetItems(all: Item[], focus?: string): Item[] {
  const visible = visibleItems(all);
  if (focus && visible.some((item) => item.id === focus)) {
    const scoped = selectedItems(visible, [focus]);
    if (scoped.length > 0) return scoped;
  }
  return visible.filter((item) => item.type !== "highlight");
}

function fitItemsInContainer(graph: Graph, element: HTMLElement, items: Item[]): boolean {
  const width = element.clientWidth;
  const height = element.clientHeight;
  if (width <= 0 || height <= 0) return false;
  const bounds = worldBounds(items);
  if (!bounds || bounds.width <= 0 || bounds.height <= 0) return true;
  const pad = Math.min(32, Math.max(16, Math.min(width, height) * 0.08));
  const availW = Math.max(1, width - pad * 2);
  const availH = Math.max(1, height - pad * 2);
  const scale = clampScale(Math.min(2, availW / bounds.width, availH / bounds.height));
  const tx = (width / scale - bounds.width) / 2 - bounds.x;
  const ty = (height / scale - bounds.height) / 2 - bounds.y;
  graph.view.scaleAndTranslate(scale, tx, ty);
  return true;
}

function lockGraphInteractions(graph: Graph): void {
  graph.setPanning(false);
  graph.setConnectable(false);
  graph.setAllowDanglingEdges(false);
  graph.setCellsEditable(false);
  graph.setCellsSelectable(false);
  graph.setCellsMovable(false);
  graph.setCellsResizable(false);
  graph.setCellsBendable(false);
  graph.setCellsCloneable(false);
  graph.setCellsDisconnectable(false);
  graph.setDropEnabled(false);
  graph.setSplitEnabled(false);
  graph.setTooltips(false);
}

/**
 * Projects an isolated `LoadedViewerDocument` onto a maxGraph surface with pan and zoom only.
 * All selection, editing, connection, and mutation capabilities are disabled.
 */
export class ReadonlyViewerController {
  readonly graph: Graph;
  private readonly marks: LabelMarks;
  private readonly listeners = new Set<() => void>();
  private readonly abort = new AbortController();
  private readonly stopIcons: () => void;
  private readonly stopViewport: () => void;
  private version = 0;
  private fittedInitial = false;
  private destroyed = false;

  constructor(
    readonly element: HTMLDivElement,
    readonly loaded: LoadedViewerDocument,
    private readonly options: ViewerControllerOptions = {}
  ) {
    InternalEvent.disableContextMenu(element);
    element.classList.toggle("grid-off", !options.showGrid);
    this.graph = new Graph(element);
    lockGraphInteractions(this.graph);
    this.marks = new LabelMarks(this.graph, loaded.document);
    configureRendering(this.graph, (cell) => this.marks.text(cell));
    // `configureRendering` enables tooltips for the studio editor; turn them back off here.
    this.graph.setTooltips(false);
    configureCulling(
      this.graph,
      () => false,
      () => true
    );
    configurePanels(this.graph, loaded.document);
    this.graph.getStylesheet().getDefaultEdgeStyle().edgeStyle = "orthogonalEdgeStyle";

    this.graph.view.addListener(InternalEvent.SCALE_AND_TRANSLATE, this.onView);
    this.graph.view.addListener(InternalEvent.SCALE, this.onView);
    this.graph.view.addListener(InternalEvent.TRANSLATE, this.onView);

    bindViewerGestures(this, this.abort.signal);
    this.stopIcons = subscribeIcons(() => {
      if (!this.destroyed) this.project();
    });
    this.stopViewport = observeGraphViewport(this.graph, element, () => {
      if (!this.fittedInitial) {
        this.fittedInitial = this.fit();
      }
      this.onView();
    });

    this.project();
    this.fittedInitial = this.fit();
  }

  private onView = (): void => {
    if (this.destroyed) return;
    if (this.options.showGrid) syncZoom(this.graph, this.element);
    refreshInkView(this.graph, this.loaded.document, false);
    this.version += 1;
    this.listeners.forEach((listener) => listener());
  };

  project(): void {
    if (this.destroyed) return;
    projectDocument(
      this.graph,
      this.loaded.document,
      false,
      null,
      true,
      new Set(),
      this.loaded.pictures
    );
    this.marks.refresh();
    refreshInkView(this.graph, this.loaded.document, false);
  }

  fit(): boolean {
    if (this.destroyed) return false;
    const items = targetItems(this.loaded.document.list(), this.options.focus);
    return fitItemsInContainer(this.graph, this.element, items);
  }

  zoomIn(): void {
    if (this.destroyed) return;
    zoomAt(this.graph, this.graph.view.scale * ZOOM_STEP);
  }

  zoomOut(): void {
    if (this.destroyed) return;
    zoomAt(this.graph, this.graph.view.scale / ZOOM_STEP);
  }

  getScale(): number {
    return this.graph.view.scale;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  snapshot = (): number => this.version;

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.abort.abort();
    this.stopIcons();
    this.stopViewport();
    this.listeners.clear();
    this.graph.destroy();
  }
}
