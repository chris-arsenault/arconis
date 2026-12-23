import { CheckSquare, GitBranch, LockKeyhole, MessageSquare, Square, Tags } from "lucide-react";
import { Rectangle, type CellState } from "@maxgraph/core";
import { useLayoutEffect, useState, useSyncExternalStore } from "react";
import type { EditorController } from "../editor/controller";
import { listComments, openDiscussions } from "../document/comments";
import type { CanvasComment } from "../document/comments";
import { isSlide } from "../document/slides";
import { stampName, stampTallies } from "../document/stamps";
import { referenceCounts, taskCounts } from "../document/relations";
import { type Item, typeLabel } from "../document/types";
import { MARKER_SIGNS } from "../editor/marks";
import { stampImage } from "../editor/stampImage";
import { MARKER_LABELS } from "../editor/fieldCommands";
import { filterMatches, isEmptyFilter, toggled } from "../editor/filter";
import { showComments, showFilter } from "../editor/ui";
import { viewportSize } from "../editor/zoom";
import {
  displayPreferences,
  indicatorVisible,
  type IndicatorVisibility,
} from "../editor/displayPreferences";
import { MetadataPlacement, ObjectMetadataLayer } from "./ObjectMetadataLayer";
import "./objectMetadata.css";

type Discussion = { count: number; latest: CanvasComment };
type Tally = [emoji: string, count: number][];
type DetailCounts = {
  comments: Discussion | null;
  references: number;
  tasks: { done: number; total: number } | null;
  stamps: Tally | null;
};

type Viewport = { width: number; height: number };

function metadataBounds(editor: EditorController, item: Item, viewport: Viewport) {
  const cell = editor.graph.getDataModel().getCell(item.id);
  const state = cell ? editor.graph.view.getState(cell) : null;
  if (!state) return null;
  const bounds = cell!.isEdge() ? (state.text?.boundingBox ?? state) : vertexBounds(editor, state);
  return outsideViewport(viewport, bounds) ? null : bounds;
}

function vertexBounds(editor: EditorController, state: CellState) {
  return paintedBounds(editor, state.shape?.node ?? null) ?? state.shape?.boundingBox ?? state;
}

/** Curved stencils need their painted extent, rather than the empty corners of their model box. */
function paintedBounds(editor: EditorController, node: Element | null) {
  if (!(node instanceof SVGGraphicsElement) || !node.isConnected) return null;
  const matrix = node.getScreenCTM();
  if (!matrix) return null;
  const box = node.getBBox();
  const points = [
    new DOMPoint(box.x, box.y),
    new DOMPoint(box.x + box.width, box.y),
    new DOMPoint(box.x, box.y + box.height),
    new DOMPoint(box.x + box.width, box.y + box.height),
  ].map((point) => point.matrixTransform(matrix));
  const area = editor.element.getBoundingClientRect();
  const left = Math.min(...points.map((point) => point.x));
  const top = Math.min(...points.map((point) => point.y));
  return new Rectangle(
    left - area.left - editor.graph.getPanDx(),
    top - area.top - editor.graph.getPanDy(),
    Math.max(...points.map((point) => point.x)) - left,
    Math.max(...points.map((point) => point.y)) - top
  );
}

function outsideViewport(viewport: Viewport, bounds: Rectangle) {
  return (
    bounds.x + bounds.width < 0 ||
    bounds.y + bounds.height < 0 ||
    bounds.x > viewport.width ||
    bounds.y > viewport.height ||
    Math.max(bounds.width, bounds.height) < 24
  );
}

/** Metadata stays outside the label and keeps its screen size when the canvas zooms. */
export function ObjectMetadata({ editor }: Readonly<{ editor: EditorController }>) {
  const preferences = useSyncExternalStore(
    displayPreferences.subscribe,
    displayPreferences.snapshot
  );
  const [placement] = useState(() => new MetadataPlacement());
  const viewport = viewportSize(editor.element);
  // Children's layout effects run first and queue their badges; this places them all at once.
  useLayoutEffect(() => placement.flush(viewport));
  // Badges keep their screen size, so they wait out a zoom instead of being measured each step.
  if (editor.ui.dragging || editor.ui.zooming || editor.editId) return null;
  const comments = openDiscussions(listComments(editor.document));
  const references = referenceCounts(editor.document.list());
  const tasks = taskCounts(editor.document.list());
  // Tallies hide with the stamps they count.
  const stamps = editor.drawing.visible ? stampTallies(editor.document.list()) : null;
  const bright = isEmptyFilter(editor.filter)
    ? null
    : filterMatches(editor.document.list(), editor.filter);
  return editor.document
    .list()
    .map((item) => (
      <MetadataItem
        key={item.id}
        editor={editor}
        item={item}
        preferences={preferences}
        comments={comments.get(item.id) ?? null}
        references={references.get(item.id) ?? 0}
        tasks={tasks.get(item.id) ?? null}
        stamps={stamps?.get(item.id) ?? null}
        dimmed={bright !== null && !bright.has(item.id)}
        viewportWidth={viewport.width}
        viewportHeight={viewport.height}
        placement={placement}
      />
    ));
}

function MetadataItem({
  editor,
  item,
  comments,
  references,
  tasks,
  stamps,
  dimmed,
  preferences,
  viewportWidth,
  viewportHeight,
  placement,
}: Readonly<{
  editor: EditorController;
  item: Item;
  comments: Discussion | null;
  references: number;
  tasks: DetailCounts["tasks"];
  stamps: Tally | null;
  dimmed: boolean;
  preferences: IndicatorVisibility;
  viewportWidth: number;
  viewportHeight: number;
  placement: MetadataPlacement;
}>) {
  const cell = editor.graph.getDataModel().getCell(item.id);
  const selected = cell !== null && editor.graph.isCellSelected(cell);
  const counts = { comments, references, tasks, stamps };
  if (!indicatorVisible(preferences, selected) || !hasMetadata(item, counts)) return null;
  const bounds = metadataBounds(editor, item, { width: viewportWidth, height: viewportHeight });
  if (!bounds) return null;
  return (
    <ObjectMetadataLayer
      editor={editor}
      id={item.id}
      selected={selected}
      dimmed={dimmed}
      label={`Details on ${item.name || typeLabel(item)}`}
      bounds={bounds}
      viewportWidth={viewportWidth}
      viewportHeight={viewportHeight}
      placement={placement}
    >
      <MetadataBadges editor={editor} item={item} counts={counts} />
    </ObjectMetadataLayer>
  );
}

function hasMetadata(item: Item, counts: DetailCounts) {
  return [
    counts.comments,
    counts.references,
    counts.stamps,
    item.marker !== "none",
    item.tags.length,
    item.task !== "none" || item.locked || counts.tasks,
  ].some(Boolean);
}

function MetadataBadges({
  editor,
  item,
  counts,
}: Readonly<{
  editor: EditorController;
  item: Item;
  counts: DetailCounts;
}>) {
  return (
    <>
      <StateBadges item={item} />
      <StampTally tally={counts.stamps} />
      {item.marker !== "none" && <MarkerBadge editor={editor} item={item} />}
      <TagBadge editor={editor} item={item} />
      <RelationshipBadge editor={editor} item={item} count={counts.references} />
      <TaskSummary count={counts.tasks} />
      <CommentBadge editor={editor} item={item} discussion={counts.comments} />
    </>
  );
}

function RelationshipBadge({
  editor,
  item,
  count,
}: Readonly<{ editor: EditorController; item: Item; count: number }>) {
  if (!count) return null;
  return (
    <button
      className="metadata-badge"
      aria-label={`Show ${count} relationships on ${item.name || typeLabel(item)}`}
      data-hint={`${count} relationships`}
      data-hint-detail="Select this object to reveal its relationship lines."
      onClick={() => editor.select(item.id)}
    >
      <GitBranch size={13} />
      {count}
    </button>
  );
}

function TaskSummary({ count }: Readonly<{ count: DetailCounts["tasks"] }>) {
  if (!count) return null;
  return (
    <span
      className="metadata-badge"
      data-hint="Task progress"
      data-hint-detail="Counts the tasks this object holds or heads as branches, and how many are done."
      data-tip={`${count.done} of ${count.total} tasks complete`}
    >
      <CheckSquare size={12} />
      {count.done}/{count.total}
    </span>
  );
}

function StateBadges({ item }: Readonly<{ item: Item }>) {
  return (
    <>
      {item.locked && (
        <span
          className="metadata-badge"
          data-hint="Locked object"
          data-hint-detail="Nobody can move or edit this object until it is unlocked in Properties."
        >
          <LockKeyhole size={12} />
        </span>
      )}
      {item.task !== "none" && (
        <span
          className="metadata-badge"
          data-hint={item.task === "done" ? "Task complete" : "Open task"}
          data-hint-detail="This object is a to-do; change its status under Tags and status in Properties."
        >
          {item.task === "done" ? <CheckSquare size={13} /> : <Square size={13} />}
        </span>
      )}
    </>
  );
}

/** How many of each stamp the object carries, so a vote can be read without counting. */
function StampTally({ tally }: Readonly<{ tally: Tally | null }>) {
  if (!tally) return null;
  const words = tally.map(([emoji, count]) => `${count} ${stampName(emoji)}`).join(", ");
  return (
    <span
      className="metadata-badge metadata-stamps"
      data-testid="stamp-tally"
      role="img"
      aria-label={`Stamps: ${words}`}
      data-hint="Stamps"
      data-hint-detail="Counts the stamps on this object. Add or erase them with Markup."
    >
      {tally.map(([emoji, count]) => (
        <span key={emoji}>
          <img src={stampImage(emoji)} alt="" width="14" height="14" /> {count}
        </span>
      ))}
    </span>
  );
}

/** The discussion's size, and who said what last, so a comment reads without opening it. */
function CommentBadge({
  editor,
  item,
  discussion,
}: Readonly<{ editor: EditorController; item: Item; discussion: Discussion | null }>) {
  if (!discussion) return null;
  const { count, latest } = discussion;
  const label = `${count} open ${count === 1 ? "comment" : "comments"}`;
  return (
    <button
      className="metadata-badge metadata-comments"
      aria-label={`${label} on ${item.name || typeLabel(item)}`}
      data-hint={label}
      data-hint-detail="Read the discussion or add a reply."
      onClick={() => showComments(editor, item.id)}
    >
      <MessageSquare size={13} />
      {count > 1 && <strong>{count}</strong>}
      {/* A slide's comments are its speaker notes, which stay off the canvas. */}
      {!isSlide(item) && (
        <span className="metadata-excerpt">
          {latest.author}: {latest.text}
        </span>
      )}
    </button>
  );
}

function MarkerBadge({ editor, item }: Readonly<{ editor: EditorController; item: Item }>) {
  const marker = item.marker;
  if (marker === "none") return null;
  return (
    <button
      className={`metadata-badge metadata-marker marker-${marker}`}
      aria-label={`Highlight ${MARKER_LABELS[marker]}`}
      aria-pressed={editor.filter.markers.includes(marker)}
      data-hint={MARKER_LABELS[marker]}
      data-hint-detail="Highlight objects with this marker."
      onClick={() => {
        editor.setFilter(toggled(editor.filter, "markers", marker));
        showFilter(editor, true);
      }}
    >
      {MARKER_SIGNS[marker]}
    </button>
  );
}

function TagBadge({ editor, item }: Readonly<{ editor: EditorController; item: Item }>) {
  const tags = item.tags;
  if (!tags.length) return null;
  return (
    <>
      <button
        className="metadata-badge metadata-tags"
        aria-label={`Highlight tag ${tags[0]}`}
        aria-pressed={editor.filter.tags.includes(tags[0])}
        data-hint={`Tag #${tags[0]}`}
        data-hint-detail="Highlight every object with this tag."
        data-tip={tags.map((tag) => `#${tag}`).join(" ")}
        onClick={() => {
          editor.setFilter(toggled(editor.filter, "tags", tags[0]));
          showFilter(editor, true);
        }}
      >
        <Tags size={12} />
        <span>{tags[0]}</span>
      </button>
      {tags.length > 1 && (
        <button
          className="metadata-badge"
          aria-label={`View all tags on ${item.name || typeLabel(item)}`}
          data-hint="More tags"
          data-hint-detail="Choose tags to highlight in Find and filter."
          data-tip={tags.map((tag) => `#${tag}`).join(" ")}
          onClick={() => showFilter(editor, true)}
        >
          +{tags.length - 1}
        </button>
      )}
    </>
  );
}
