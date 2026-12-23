import type { CanvasDocument } from "./canvasDocument";
import { LOCAL } from "./types";
import { newId } from "./ids";

/** Long enough for a slide's speaker notes, which run to pages. */
export const MAX_COMMENT_LENGTH = 20000;

/**
 * One comment. Each is its own record, so concurrent comments never conflict; a discussion is a
 * first comment and the replies that name it as their thread.
 */
export interface CanvasComment {
  id: string;
  /** The item the discussion is about. */
  on: string;
  /** The first comment of the thread this replies to; empty for a thread's first comment. */
  thread: string;
  /** The display name at the time. Rooms have no accounts, so it is a claim, not an identity. */
  author: string;
  text: string;
  time: number;
  resolved: boolean;
}

export interface CommentThread {
  root: CanvasComment;
  replies: CanvasComment[];
}

/** Peers write these records, so anything malformed is ignored rather than trusted. */
export function parseComment(value: unknown): CanvasComment | null {
  try {
    const comment = (typeof value === "string" ? JSON.parse(value) : value) as CanvasComment;
    const valid =
      [comment.id, comment.on, comment.thread, comment.author, comment.text].every(
        (field) => typeof field === "string"
      ) &&
      Number.isFinite(comment.time) &&
      typeof comment.resolved === "boolean";
    return valid ? comment : null;
  } catch {
    return null;
  }
}

/**
 * Comments in time order, leaving out those whose item is gone. Their records stay, so undoing a
 * deletion brings the comments back with the item.
 */
export function listComments(document: CanvasDocument) {
  const comments: CanvasComment[] = [];
  document.comments.forEach((value) => {
    const comment = parseComment(value);
    if (comment && document.items.has(comment.on)) comments.push(comment);
  });
  return comments.sort((a, b) => a.time - b.time || a.id.localeCompare(b.id));
}

export function groupThreads(comments: CanvasComment[], itemId: string) {
  const own = comments.filter((comment) => comment.on === itemId);
  return own
    .filter((comment) => !comment.thread)
    .map((root): CommentThread => ({
      root,
      replies: own.filter((comment) => comment.thread === root.id),
    }));
}

/** How many unresolved threads each item has, and the newest comment in any of them. */
export function openDiscussions(comments: CanvasComment[]) {
  const open = new Map<string, { count: number; latest: CanvasComment }>();
  const roots = new Set(
    comments.filter((comment) => !comment.thread && !comment.resolved).map(({ id }) => id)
  );
  // Comments come in time order, so the last one seen is the newest.
  for (const comment of comments) {
    if (!roots.has(comment.thread || comment.id)) continue;
    const count = (open.get(comment.on)?.count ?? 0) + (comment.thread ? 0 : 1);
    open.set(comment.on, { count, latest: comment });
  }
  return open;
}

export function writeComment(document: CanvasDocument, comment: CanvasComment) {
  document.doc.transact(() => document.comments.set(comment.id, JSON.stringify(comment)), LOCAL);
}

export function addComment(
  document: CanvasDocument,
  values: Pick<CanvasComment, "on" | "author" | "text"> & Partial<Pick<CanvasComment, "thread">>
) {
  const comment: CanvasComment = {
    id: newId((id) => document.comments.has(id)),
    thread: "",
    time: Date.now(),
    resolved: false,
    ...values,
    text: values.text.slice(0, MAX_COMMENT_LENGTH),
  };
  writeComment(document, comment);
  return comment.id;
}

export function setResolved(document: CanvasDocument, id: string, resolved: boolean) {
  const comment = parseComment(document.comments.get(id));
  if (comment) writeComment(document, { ...comment, resolved });
}

/** Removes a comment, and with a thread's first comment, its replies. */
export function deleteComment(document: CanvasDocument, id: string) {
  document.doc.transact(() => {
    document.comments.delete(id);
    document.comments.forEach((value, key) => {
      if (parseComment(value)?.thread === id) document.comments.delete(key);
    });
  }, LOCAL);
}
