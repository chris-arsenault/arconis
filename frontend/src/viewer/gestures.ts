import type { Graph } from "@maxgraph/core";
import { clampScale, viewportSize, worldPointOf, zoomAt, ZOOM_STEP } from "../editor/zoom";

export interface ViewerGestureTarget {
  readonly element: HTMLDivElement;
  readonly graph: Graph;
  fit(): void;
}

const KEY_PAN_PIXELS = 48;

interface Point {
  x: number;
  y: number;
}

function pinchMetrics(points: Point[]): { center: Point; distance: number } {
  const [a, b] = points;
  return {
    center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
    distance: Math.max(1, Math.hypot(b.x - a.x, b.y - a.y)),
  };
}

function localAnchor(element: HTMLElement, clientX: number, clientY: number): Point {
  const rect = element.getBoundingClientRect();
  return { x: clientX - rect.left, y: clientY - rect.top };
}

function translateByPixels(graph: Graph, dx: number, dy: number): void {
  if (dx === 0 && dy === 0) return;
  const { scale, translate } = graph.view;
  graph.view.setTranslate(translate.x + dx / scale, translate.y + dy / scale);
}

function bindPointerPanAndPinch(target: ViewerGestureTarget, signal: AbortSignal): void {
  const { element, graph } = target;
  const pointers = new Map<number, Point>();
  let panOrigin: Point | null = null;
  let panDelta: Point = { x: 0, y: 0 };
  let pinchPrev: { center: Point; distance: number } | null = null;

  const flushPan = () => {
    if (!panOrigin) return;
    graph.panGraph(0, 0);
    translateByPixels(graph, panDelta.x, panDelta.y);
    panOrigin = null;
    panDelta = { x: 0, y: 0 };
  };

  const resetGestureMode = () => {
    flushPan();
    if (pointers.size === 1) {
      const [only] = pointers.values();
      panOrigin = { x: only.x, y: only.y };
      pinchPrev = null;
    } else if (pointers.size >= 2) {
      pinchPrev = pinchMetrics([...pointers.values()]);
    } else {
      pinchPrev = null;
    }
    element.classList.toggle("is-panning", pointers.size > 0);
  };

  element.addEventListener(
    "pointerdown",
    (event) => {
      if (event.button !== 0 && event.button !== 1 && event.button !== 2) return;
      event.preventDefault();
      element.focus({ preventScroll: true });
      element.setPointerCapture(event.pointerId);
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      resetGestureMode();
    },
    { signal }
  );

  element.addEventListener(
    "pointermove",
    (event) => {
      if (!pointers.has(event.pointerId)) return;
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (pointers.size === 1 && panOrigin) {
        panDelta = { x: event.clientX - panOrigin.x, y: event.clientY - panOrigin.y };
        graph.panGraph(panDelta.x, panDelta.y);
        return;
      }
      if (pointers.size >= 2 && pinchPrev) {
        const next = pinchMetrics([...pointers.values()]);
        const ratio = next.distance / pinchPrev.distance;
        const anchor = localAnchor(element, next.center.x, next.center.y);
        translateByPixels(
          graph,
          next.center.x - pinchPrev.center.x,
          next.center.y - pinchPrev.center.y
        );
        zoomAt(graph, graph.view.scale * ratio, anchor);
        pinchPrev = next;
      }
    },
    { signal }
  );

  const release = (event: PointerEvent) => {
    if (!pointers.delete(event.pointerId)) return;
    if (element.hasPointerCapture(event.pointerId)) {
      element.releasePointerCapture(event.pointerId);
    }
    resetGestureMode();
  };

  element.addEventListener("pointerup", release, { signal });
  element.addEventListener("pointercancel", release, { signal });
}

/**
 * Only intercepts Ctrl/Meta+wheel (including browser trackpad pinch-to-zoom) so plain vertical
 * scrolling over an embedded diagram scrolls the surrounding document normally.
 */
function bindWheelZoom(target: ViewerGestureTarget, signal: AbortSignal): void {
  const { element, graph } = target;
  let zoomDelta = 0;
  let pointer = { clientX: 0, clientY: 0 };
  let scheduled = false;

  const apply = () => {
    scheduled = false;
    if (signal.aborted || zoomDelta === 0) return;
    const view = graph.view;
    const point = worldPointOf(graph, element, pointer);
    const scale = clampScale(view.scale * Math.exp(-zoomDelta * 0.002));
    const ratio = view.scale / scale;
    view.scaleAndTranslate(
      scale,
      (point.x + view.translate.x) * ratio - point.x,
      (point.y + view.translate.y) * ratio - point.y
    );
    zoomDelta = 0;
  };

  element.addEventListener(
    "wheel",
    (event) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const units = [1, 16, viewportSize(element).height];
      const unit = units[event.deltaMode] ?? 1;
      zoomDelta += event.deltaY * unit;
      pointer = { clientX: event.clientX, clientY: event.clientY };
      if (!scheduled) {
        scheduled = true;
        requestAnimationFrame(apply);
      }
    },
    { signal, passive: false }
  );
}

const KEY_PAN_VECTORS: Record<string, [number, number]> = {
  ArrowLeft: [KEY_PAN_PIXELS, 0],
  ArrowRight: [-KEY_PAN_PIXELS, 0],
  ArrowUp: [0, KEY_PAN_PIXELS],
  ArrowDown: [0, -KEY_PAN_PIXELS],
};

function bindKeyboardPanZoom(target: ViewerGestureTarget, signal: AbortSignal): void {
  const { element, graph } = target;
  element.addEventListener(
    "keydown",
    (event) => {
      if (event.altKey) return;
      const pan = KEY_PAN_VECTORS[event.key];
      if (pan) {
        event.preventDefault();
        translateByPixels(graph, pan[0], pan[1]);
        return;
      }
      if (event.key === "+" || event.key === "=") {
        event.preventDefault();
        zoomAt(graph, graph.view.scale * ZOOM_STEP);
      } else if (event.key === "-" || event.key === "_") {
        event.preventDefault();
        zoomAt(graph, graph.view.scale / ZOOM_STEP);
      } else if (event.key === "0" || event.key === "Home") {
        event.preventDefault();
        target.fit();
      }
    },
    { signal }
  );
}

export function bindViewerGestures(target: ViewerGestureTarget, signal: AbortSignal): void {
  target.element.addEventListener("contextmenu", (event) => event.preventDefault(), { signal });
  bindPointerPanAndPinch(target, signal);
  bindWheelZoom(target, signal);
  bindKeyboardPanZoom(target, signal);
}
