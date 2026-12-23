import { useLayoutEffect, useRef } from "react";
import type { EditorController } from "../editor/controller";
import { peersByObject, type Activity } from "../editor/activity";
import type { PeerState } from "../editor/presence";

type OnObject = { peer: PeerState; doing: Activity["doing"] };
const DOING = { selecting: "", editing: " · editing", commenting: " · commenting" };

/** Outlines each object someone else is on, in their colour, with their name on its top edge. */
export function PeerActivity({
  editor,
  peers,
}: Readonly<{ editor: EditorController; peers: [number, PeerState][] }>) {
  return [...peersByObject(peers)].map(([id, people]) => (
    <ObjectActivity key={id} editor={editor} id={id} people={people} />
  ));
}

function ObjectActivity({
  editor,
  id,
  people,
}: Readonly<{ editor: EditorController; id: string; people: OnObject[] }>) {
  const ref = useRef<HTMLDivElement>(null);
  const cell = editor.graph.getDataModel().getCell(id);
  const state = cell ? editor.graph.view.getState(cell) : null;
  useLayoutEffect(() => {
    if (!ref.current || !state) return;
    // A line has no box worth outlining, so its people show where its label sits.
    const box = cell!.isEdge() ? (state.text?.boundingBox ?? state) : state;
    Object.assign(ref.current.style, {
      left: `${box.x - 4}px`,
      top: `${box.y - 4}px`,
      width: `${box.width + 8}px`,
      height: `${box.height + 8}px`,
      borderColor: people[0].peer.user.color,
      rotate: cell!.isEdge() ? "" : `${Number(state.style.rotation ?? 0)}deg`,
    });
  });
  // Folded away, on a layer hidden here, or deleted: there is nothing to point at.
  if (!state) return null;
  const working = people.some(({ doing }) => doing !== "selecting");
  return (
    <div
      ref={ref}
      className={working ? "peer-activity working" : "peer-activity"}
      data-testid="peer-activity"
      data-object-id={id}
    >
      <div className="peer-activity-names">
        {people.map(({ peer, doing }, index) => (
          <PersonTag key={index} color={peer.user.color} text={peer.user.name + DOING[doing]} />
        ))}
      </div>
    </div>
  );
}

function PersonTag({ color, text }: Readonly<{ color: string; text: string }>) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    if (ref.current) ref.current.style.backgroundColor = color;
  }, [color]);
  return <span ref={ref}>{text}</span>;
}
