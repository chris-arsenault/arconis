import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { EditorController } from "../editor/controller";
import type { Item } from "../document/types";
import type { Camera } from "../document/scene3d";
import { sceneImage } from "../editor/sceneImage";
import { cameraWords } from "../language/scenes";
import { sceneSolids } from "../document/scene3d";
import { writeCanvas } from "../editor/canvasWrite";

const ARROW_ANGLES: Record<string, [number, number]> = {
  ArrowLeft: [-5, 0],
  ArrowRight: [5, 0],
  ArrowUp: [0, 5],
  ArrowDown: [0, -5],
};
function OrbitTools({
  editor,
  item,
  camera,
  zoom,
  commit,
}: Readonly<{
  editor: EditorController;
  item: Item;
  camera: Camera;
  zoom: (n: number) => void;
  commit: (c: Camera) => void;
}>) {
  return (
    <div className="scene-orbit-tools">
      <select
        aria-label="Camera focus"
        value={camera.focus}
        onChange={(e) => commit({ ...camera, focus: e.target.value, zoom: 1 })}
      >
        <option value="">Whole scene</option>
        {sceneSolids(editor.document.solids, item.scene).map(({ id }) => (
          <option key={id}>{id}</option>
        ))}
      </select>
      <button aria-label="Zoom 3D view out" onClick={() => zoom(0.8)}>
        −
      </button>
      <button aria-label="Zoom 3D view in" onClick={() => zoom(1.25)}>
        +
      </button>
      <button onClick={() => commit({ ...camera, focus: "", zoom: 1 })}>Fit</button>
      <button onClick={() => editor.closeEditor()}>Done</button>
    </div>
  );
}
function orbit(c: Camera, dx: number, dy: number): Camera {
  return {
    ...c,
    yaw: Math.round(c.yaw + dx),
    pitch: Math.max(-90, Math.min(90, Math.round(c.pitch + dy))),
  };
}
export function SceneOrbit({ editor, item }: Readonly<{ editor: EditorController; item: Item }>) {
  useSyncExternalStore(editor.subscribeView, editor.viewSnapshot);
  const surface = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; camera: Camera } | null>(null);
  const [preview, setPreview] = useState<Camera | null>(null);
  const camera = preview ?? item.camera;
  const cell = editor.graph.getDataModel().getCell(item.id);
  const state = cell && editor.graph.view.getState(cell);
  const commit = (c: Camera) => {
    writeCanvas(editor.document, `edit ${item.id} ${cameraWords(c)}`);
    setPreview(null);
  };
  useLayoutEffect(() => {
    surface.current?.querySelector("button")?.focus();
  }, []);
  useLayoutEffect(() => {
    if (state && surface.current)
      Object.assign(surface.current.style, {
        left: state.x + "px",
        top: state.y + "px",
        width: state.width + "px",
        height: state.height + "px",
        backgroundImage: `url("${sceneImage(editor.document, { ...item, camera })}")`,
      });
  });
  if (!state) return null;
  const zoom = (factor: number) =>
    commit({ ...camera, zoom: Math.max(0.05, Math.min(100, camera.zoom * factor)) });
  return (
    <div className="scene-orbit" ref={surface} role="application" aria-label="Orbit 3D view">
      <button
        type="button"
        className="scene-orbit-pad"
        aria-label="Orbit camera with arrow keys or drag"
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape") editor.closeEditor();
          const offset = ARROW_ANGLES[e.key];
          if (offset) {
            e.preventDefault();
            commit(orbit(camera, ...offset));
          }
        }}
        onWheel={(e) => {
          e.stopPropagation();
          zoom(e.deltaY < 0 ? 1.1 : 1 / 1.1);
        }}
        onPointerDown={(e) => {
          if (e.button !== 0 || e.target !== e.currentTarget) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { x: e.clientX, y: e.clientY, camera };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (d) setPreview(orbit(d.camera, (e.clientX - d.x) * 0.5, (e.clientY - d.y) * 0.5));
        }}
        onPointerCancel={() => {
          drag.current = null;
          setPreview(null);
        }}
        onPointerUp={() => {
          if (drag.current && preview) commit(preview);
          drag.current = null;
        }}
      />
      <OrbitTools editor={editor} item={item} camera={camera} zoom={zoom} commit={commit} />
    </div>
  );
}
