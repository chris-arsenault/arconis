import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import "katex/dist/katex.min.css";
import "../text/fonts.css";
import "../text/markdown.css";
import "./viewer.css";
import { zoomLabel } from "../editor/zoom";
import { ReadonlyViewerController } from "./controller";
import { loadViewerDocument } from "./document";

export type ArconisViewerProps = {
  /** Arconis canvas language text (`.arconis` file or inline statements) or embedded-canvas PNG bytes. */
  source: string | Uint8Array;
} & Partial<{
  /** Optional item ID to center and fit initially instead of the whole canvas. */
  focus: string;
  /** Viewport height in pixels (defaults to 360). */
  height: number;
  /** Accessible label for the diagram surface. */
  title: string;
  /** Optional extra CSS class on the outer container. */
  className: string;
  /** Show the background coordinate grid (defaults to false). */
  showGrid: boolean;
}>;

interface ViewerLoadState {
  source: string | Uint8Array;
  title: string;
  error: string;
}

function ViewerHud({
  scaleLabel,
  onZoomOut,
  onFit,
  onZoomIn,
}: Readonly<{
  scaleLabel: string;
  onZoomOut: () => void;
  onFit: () => void;
  onZoomIn: () => void;
}>) {
  return (
    <div className="arconis-viewer-hud" role="toolbar" aria-label="Diagram zoom controls">
      <button
        type="button"
        className="arconis-viewer-btn"
        aria-label="Zoom out"
        title="Zoom out (−)"
        onClick={onZoomOut}
      >
        −
      </button>
      <button
        type="button"
        className="arconis-viewer-btn"
        aria-label="Fit diagram to view"
        title={`Reset view (${scaleLabel})`}
        onClick={onFit}
      >
        Fit
      </button>
      <button
        type="button"
        className="arconis-viewer-btn"
        aria-label="Zoom in"
        title="Zoom in (+)"
        onClick={onZoomIn}
      >
        +
      </button>
    </div>
  );
}

function useMountedViewer(
  surfaceRef: React.RefObject<HTMLDivElement | null>,
  source: string | Uint8Array,
  focus: string | undefined,
  showGrid: boolean
) {
  const controllerRef = useRef<ReadonlyViewerController | null>(null);
  const [scaleLabel, setScaleLabel] = useState("Fit");
  const [state, setState] = useState<ViewerLoadState>({ source, title: "", error: "" });

  useEffect(() => {
    let cancelled = false;
    let currentController: ReadonlyViewerController | null = null;
    let stopScale = () => {};
    let disposeDoc = () => {};

    const mount = async () => {
      const loaded = await loadViewerDocument(source);
      if (cancelled || !surfaceRef.current) {
        loaded.dispose();
        return;
      }
      disposeDoc = () => loaded.dispose();
      const controller = new ReadonlyViewerController(surfaceRef.current, loaded, {
        focus,
        showGrid,
      });
      currentController = controller;
      controllerRef.current = controller;
      const syncScale = () => setScaleLabel(zoomLabel(controller.getScale()));
      syncScale();
      stopScale = controller.subscribe(syncScale);
      setState({ source, title: loaded.title, error: "" });
    };

    void mount().catch((err: unknown) => {
      if (!cancelled) {
        setState({
          source,
          title: "",
          error: err instanceof Error ? err.message : String(err),
        });
      }
    });

    return () => {
      cancelled = true;
      stopScale();
      controllerRef.current = null;
      currentController?.destroy();
      disposeDoc();
    };
  }, [surfaceRef, source, focus, showGrid]);

  const error = state.source === source ? state.error : "";
  const resolvedTitle = state.source === source ? state.title : "";
  return { controllerRef, scaleLabel, resolvedTitle, error };
}

export function ArconisViewer({
  source,
  focus,
  height = 360,
  title,
  className,
  showGrid = false,
}: Readonly<ArconisViewerProps>) {
  const rootRef = useRef<HTMLDivElement>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const { controllerRef, scaleLabel, resolvedTitle, error } = useMountedViewer(
    surfaceRef,
    source,
    focus,
    showGrid
  );

  useLayoutEffect(() => {
    const clamped = Math.max(160, Math.min(1600, Math.round(height)));
    rootRef.current?.style.setProperty("--arconis-viewer-height", `${clamped}px`);
  }, [height]);

  const handleZoomOut = useCallback(() => controllerRef.current?.zoomOut(), [controllerRef]);
  const handleZoomIn = useCallback(() => controllerRef.current?.zoomIn(), [controllerRef]);
  const handleFit = useCallback(() => {
    controllerRef.current?.fit();
  }, [controllerRef]);

  const label = title?.trim() || resolvedTitle.trim() || "Arconis diagram";
  const classes = className ? `arconis-viewer ${className}` : "arconis-viewer";

  return (
    <div ref={rootRef} className={classes} data-testid="arconis-viewer">
      <div
        ref={surfaceRef}
        className="arconis-viewer-surface"
        data-testid="arconis-viewer-surface"
        role="application"
        tabIndex={0}
        aria-label={`${label} (drag to pan, Ctrl+scroll or + and - to zoom)`}
      />
      {error ? (
        <div className="arconis-viewer-status arconis-viewer-status-error" role="alert">
          {error}
        </div>
      ) : (
        <ViewerHud
          scaleLabel={scaleLabel}
          onZoomOut={handleZoomOut}
          onFit={handleFit}
          onZoomIn={handleZoomIn}
        />
      )}
    </div>
  );
}
