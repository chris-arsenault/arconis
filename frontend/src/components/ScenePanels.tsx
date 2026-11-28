import { useState, type SubmitEvent } from "react";
import { Box } from "lucide-react";
import { newId } from "../document/ids";
import { FACE_AXES, isFace, sceneSolids, type Solid, type Vec3 } from "../document/scene3d";
import { isStock } from "../document/woodworking";
import { moduleEnabled } from "../document/modules";
import type { Item } from "../document/types";
import type { EditorController } from "../editor/controller";
import { pointInCanvas } from "../editor/creationScale";
import { writeCanvas } from "../editor/canvasWrite";
import { cameraWords, solidStatement } from "../language/scenes";
import { StencilButton } from "./StencilButton";
import "./scene3d.css";

export function SceneLibrary({
  editor,
  search,
}: Readonly<{ editor: EditorController; search: string }>) {
  if (!"3d view scene".includes(search.toLowerCase().trim())) return null;
  return (
    <section aria-label="3D stencils">
      <h3>3D</h3>
      <div className="stencil-grid">
        <StencilButton
          label="3D view"
          pressed={editor.tool === "view3d"}
          onArm={() => editor.setTool("view3d")}
          onDrop={(e) => {
            const p = pointInCanvas(editor, e);
            if (p) editor.add("view3d", { x: p.x, y: p.y, anchor: "center" });
          }}
        >
          <Box size={20} />
          <span>3D view</span>
        </StencilButton>
      </div>
    </section>
  );
}
function VectorFields({
  label,
  value,
  positive,
}: Readonly<{ label: string; value: Vec3; positive: boolean }>) {
  return (
    <fieldset>
      <legend>{label}</legend>
      <div className="scene-axes">
        {value.map((v, i) => {
          const axis = ["X", "Y", "Z"][i];
          return (
            <label key={axis}>
              {axis}
              <input
                required
                aria-label={label + " " + axis}
                name={label + i}
                type="number"
                step="any"
                min={positive ? Number.MIN_VALUE : undefined}
                defaultValue={v}
              />
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
function readVec(data: FormData, key: string): Vec3 {
  return [0, 1, 2].map((n) => Number(data.get(key + n))) as Vec3;
}
function formText(data: FormData, key: string) {
  const value = data.get(key);
  return typeof value === "string" ? value : "";
}
function readAlignments(data: FormData) {
  const aligns = [0, 1, 2].flatMap((axis) => {
    const target = formText(data, "target" + axis),
      face = formText(data, "face" + axis),
      to = formText(data, "to" + axis);
    return target && isFace(face) && isFace(to) ? [{ face, target, to }] : [];
  });
  return aligns;
}
function AlignFields({ targets, solid }: Readonly<{ targets: string[]; solid: Solid }>) {
  return (
    <details>
      <summary>Align faces</summary>
      {[0, 1, 2].map((axis) => {
        const a = solid.aligns.find((a) => FACE_AXES[a.face] === axis);
        const faces = Object.entries(FACE_AXES)
          .filter(([, n]) => n === axis)
          .map(([f]) => f);
        const options = faces.map((f) => <option key={f}>{f}</option>);
        return (
          <fieldset key={axis}>
            <legend>{["X", "Y", "Z"][axis]} alignment</legend>
            <label>
              Own face
              <select name={"face" + axis} defaultValue={a?.face}>
                {options}
              </select>
            </label>
            <label>
              Target solid
              <select name={"target" + axis} defaultValue={a?.target ?? ""}>
                <option value="">Absolute position</option>
                {targets.map((id) => (
                  <option key={id}>{id}</option>
                ))}
              </select>
            </label>
            <label>
              Target face
              <select name={"to" + axis} defaultValue={a?.to}>
                {options}
              </select>
            </label>
          </fieldset>
        );
      })}
    </details>
  );
}
function SolidForm({
  id,
  solid,
  targets,
  save,
  remove,
}: Readonly<{
  id: string;
  solid: Solid;
  targets: string[];
  save: (solid: Solid) => void;
  remove: () => void;
}>) {
  const g = solid.geometry;
  function submit(e: SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    save({
      geometry: "box" in g ? { box: readVec(data, "Size (in)") } : g,
      position: readVec(data, "Center (in)"),
      rotation: readVec(data, "Rotation (°)"),
      aligns: readAlignments(data),
    });
  }
  return (
    <form className="scene-form" onSubmit={submit}>
      <h4>{id}</h4>
      {"box" in g ? (
        <VectorFields label="Size (in)" value={g.box} positive />
      ) : (
        <span>Physical part · {g.part}</span>
      )}
      <VectorFields label="Center (in)" positive={false} value={solid.position} />
      <VectorFields label="Rotation (°)" positive={false} value={solid.rotation} />
      <AlignFields targets={targets} solid={solid} />
      <div>
        <button type="submit">Apply solid</button>{" "}
        <button type="button" onClick={remove}>
          Remove solid
        </button>
      </div>
    </form>
  );
}
function SceneContents({
  editor,
  item,
  write,
}: Readonly<{ editor: EditorController; item: Item; write: (s: string) => void }>) {
  const [selected, setSelected] = useState(""),
    [source, setSource] = useState("");
  const solids = sceneSolids(editor.document.solids, item.scene);
  const active = solids.find((s) => s.id === selected) ?? solids[0];
  const stocks = [...editor.document.wood.parts()].filter(([, p]) => isStock(p));
  const placed = solids.find(
    ({ solid }) => "part" in solid.geometry && solid.geometry.part === source
  );
  const add = () => {
    if (placed) return setSelected(placed.id);
    const used = (s: string) => editor.document.solids.has(item.scene + "/" + s);
    const id = source && !used(source) ? source : newId(used);
    write(
      solidStatement(item.scene + "/" + id, {
        geometry: source ? { part: source } : { box: [12, 4, 6] },
        position: [0, 0, 0],
        rotation: [0, 0, 0],
        aligns: [],
      })
    );
    setSelected(id);
  };
  return (
    <>
      <label>
        Geometry
        <select value={source} onChange={(e) => setSource(e.target.value)}>
          <option value="">Box</option>
          {moduleEnabled(editor.document, "woodworking") &&
            stocks.map(([id, p]) => (
              <option key={id} value={id}>
                {p.facts.name || id} ({id})
              </option>
            ))}
        </select>
      </label>
      <button onClick={add}>{placed ? "Select placement" : "Add solid"}</button>
      {active && (
        <>
          <label>
            Solid
            <select value={active.id} onChange={(e) => setSelected(e.target.value)}>
              {solids.map(({ id }) => (
                <option key={id}>{id}</option>
              ))}
            </select>
          </label>
          <SolidForm
            key={active.id + JSON.stringify(active.solid)}
            {...active}
            targets={solids.filter((s) => s.id !== active.id).map((s) => s.id)}
            save={(solid) => write(solidStatement(item.scene + "/" + active.id, solid))}
            remove={() => write(`solid ${item.scene} ${active.id} remove`)}
          />
        </>
      )}
    </>
  );
}
function CameraFields({ item, write }: Readonly<{ item: Item; write: (s: string) => void }>) {
  function submit(e: SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const camera = {
      ...item.camera,
      yaw: Number(data.get("yaw")),
      pitch: Number(data.get("pitch")),
      zoom: Number(data.get("zoom")),
    };
    write("edit " + item.id + " " + cameraWords(camera));
  }
  return (
    <details>
      <summary>Camera settings</summary>
      <form onSubmit={submit}>
        <label>
          Yaw (°)
          <input type="number" required step="any" name="yaw" defaultValue={item.camera.yaw} />
        </label>
        <label>
          Pitch (°)
          <input
            type="number"
            required
            step="any"
            min="-90"
            max="90"
            name="pitch"
            defaultValue={item.camera.pitch}
          />
        </label>
        <label>
          Zoom factor
          <input
            type="number"
            required
            step="any"
            min={Number.MIN_VALUE}
            name="zoom"
            defaultValue={item.camera.zoom}
          />
        </label>
        <button>Apply camera</button>
      </form>
    </details>
  );
}
export function SceneInspector({
  editor,
  selected,
}: Readonly<{ editor: EditorController; selected: Item[] }>) {
  const [error, setError] = useState("");
  const item = selected[0];
  if (selected.length !== 1 || item.type !== "view3d") return null;
  const write = (statements: string) => {
    try {
      writeCanvas(editor.document, statements);
      setError("");
    } catch (e) {
      setError(String(e));
    }
  };
  const scenes = new Set([
    ...editor.document
      .list()
      .map((i) => i.scene)
      .filter(Boolean),
    ...Array.from(editor.document.solids.keys(), (k) => k.split("/")[0]),
  ]);
  return (
    <section className="scene-form" aria-label="3D view properties">
      <h3>3D view</h3>
      <form
        key={item.scene}
        onSubmit={(e) => {
          e.preventDefault();
          write("edit " + item.id + " scene " + formText(new FormData(e.currentTarget), "scene"));
        }}
      >
        <label>
          Scene
          <input
            list="shared-3d-scenes"
            required
            name="scene"
            pattern={"[A-Za-z_][A-Za-z0-9_\\-]*"}
            defaultValue={item.scene}
          />
        </label>
        <datalist id="shared-3d-scenes">
          {[...scenes].map((id) => (
            <option key={id}>{id}</option>
          ))}
        </datalist>
        <button>Set scene</button>
      </form>
      <button onClick={() => editor.edit(item.id)}>Orbit view</button>
      <CameraFields key={cameraWords(item.camera)} item={item} write={write} />
      <SceneContents key={item.scene} {...{ editor, item, write }} />
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
