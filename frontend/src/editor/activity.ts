import { InternalEvent } from "@maxgraph/core";
import type { RoomSession } from "../collaboration/room";
import { typeLabel } from "../document/types";
import type { EditorController } from "./controller";
import type { PeerState } from "./presence";

/** What a participant is doing, and the objects they are doing it to. */
export interface Activity {
  doing: "selecting" | "editing" | "commenting";
  ids: string[];
}

/** Enough to show a working area; a select-all names no more than this. */
export const MAX_ACTIVITY_IDS = 40;
const DOING: Activity["doing"][] = ["selecting", "editing", "commenting"];

/** Peers write awareness, so anything malformed counts as doing nothing. */
export function readActivity(value: unknown): Activity | null {
  const { doing, ids } = (value && typeof value === "object" ? value : {}) as Partial<Activity>;
  if (!doing || !DOING.includes(doing) || !Array.isArray(ids)) return null;
  const named = ids.filter((id) => typeof id === "string").slice(0, MAX_ACTIVITY_IDS);
  return named.length ? { doing, ids: named } : null;
}

function currentActivity(editor: EditorController): Activity | null {
  const { ui, editId } = editor;
  if (editor.presenter.active) return null;
  if (ui.comments) return { doing: "commenting", ids: [ui.comments] };
  const editing = editId ? [editId] : ui.textEditor;
  if (editing?.length) return { doing: "editing", ids: editing.slice(0, MAX_ACTIVITY_IDS) };
  // This runs on every editor change, so it reads no more of a large selection than it shares.
  const cells = editor.graph.getSelectionCells().slice(0, MAX_ACTIVITY_IDS);
  const ids = cells.map((cell) => cell.id).filter((id) => id !== null);
  return ids.length ? { doing: "selecting", ids } : null;
}

/** Shares what this person has selected, is editing or is commenting on, whenever it changes. */
export function bindActivity(editor: EditorController, session: RoomSession) {
  let shared = "null";
  const share = () => {
    const activity = currentActivity(editor);
    const next = JSON.stringify(activity);
    if (next === shared) return;
    shared = next;
    session.provider.awareness.setLocalStateField("activity", activity);
  };
  const selection = editor.graph.getSelectionModel();
  selection.addListener(InternalEvent.CHANGE, share);
  const unsubscribe = editor.subscribe(share);
  share();
  return () => {
    selection.removeListener(share);
    unsubscribe();
    session.provider.awareness.setLocalStateField("activity", null);
  };
}

/** The participants on each object, in a stable order. */
export function peersByObject(peers: [number, PeerState][]) {
  const objects = new Map<string, { peer: PeerState; doing: Activity["doing"] }[]>();
  for (const [, peer] of peers)
    for (const id of new Set(peer.activity?.ids))
      objects.set(id, [...(objects.get(id) ?? []), { peer, doing: peer.activity!.doing }]);
  return objects;
}

/** What someone is on, in words: "Editing Payments", or "" for someone on nothing here. */
export function activityLabel(editor: EditorController, activity: Activity | null) {
  if (!activity) return "";
  const items = activity.ids.map((id) => editor.document.get(id)).filter((item) => item !== null);
  if (!items.length) return "";
  const verb = { selecting: "On", editing: "Editing", commenting: "Commenting on" }[activity.doing];
  const name = items[0].name.split("\n")[0] || typeLabel(items[0]);
  const more = items.length > 1 ? ` and ${items.length - 1} more` : "";
  return `${verb} ${name}${more}`;
}
