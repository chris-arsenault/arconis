import type { ItemType, Port } from "../document/types";
import { TREE_DIRECTIONS } from "../document/treeLayout";
import { isWoodKind } from "../document/woodworking";
import { MODULE_IDS, type ModuleId } from "../document/modules";
import { isId } from "../document/ids";
import { tokenize, type ArrowText } from "./lexer";
import { Cursor, describe } from "./cursor";
import {
  ARRANGEMENTS,
  EDGES,
  STENCIL_WORDS,
  arrangeTail,
  attributes,
  isAttributeWord,
  calibrationValue,
  isProjectionWord,
  tidyOptions,
} from "./attributes";
import {
  SIDES,
  DRAWING_WORDS,
  AUTOMATIC,
  KEEP_TEXT,
  NO_BLOCK,
  type ArrangeStatement,
  type Arrangement,
  type CommentText,
  type Edge,
  type EditStatement,
  type Endpoint,
  type ItemStatement,
  type LinkStatement,
  type LinkType,
  type Segment,
  type Statement,
  type TextEdit,
  type RequestedId,
  type Block,
} from "./syntax";

import { readSolid } from "./scenes";

const ITEM_TYPES = new Set<string>([
  "node",
  "card",
  "frame",
  "group",
  "band",
  "text",
  "note",
  "view3d",
  "picture",
  "slide",
  "drawing",
  "highlight",
  "stamp",
]);
const LINKS: Record<ArrowText, { type: LinkType; arrow: boolean; both: boolean }> = {
  "<->": { type: "line", arrow: true, both: true },
  "->": { type: "line", arrow: true, both: false },
  "--": { type: "line", arrow: false, both: false },
  "=>": { type: "branch", arrow: false, both: false },
  "..>": { type: "reference", arrow: true, both: false },
};

/** Statements that start with a word of their own rather than an item. */
const SPECIAL: Record<string, (cursor: Cursor, line: number, word: string) => Statement> = {
  module: (cursor, line) => {
    // Older scripts can still edit an item named "module".
    const id = MODULE_IDS.find((name) => cursor.word(name));
    return id ? moduleSetting(cursor, line, id) : edit(cursor, "module", line);
  },
  solid: (cursor, line) =>
    ["part", "box", "remove"].includes(cursor.peek(2)?.text)
      ? readSolid(cursor, line)
      : edit(cursor, "solid", line),
  woodworking: (cursor, line) => moduleSetting(cursor, line, "woodworking"),
  part: (cursor, line) => {
    const id = cursor.ref("a physical part id");
    if (!isId(id)) cursor.fail("Choose an id with letters, numbers, underscores or hyphens.");
    const woodKind = cursor.expectWord("the woodworking stencil");
    if (!isWoodKind(woodKind)) return cursor.fail("Unknown woodworking stencil.");
    const fields: [string, string | null][] = [];
    while (!cursor.atStatementEnd()) {
      const key = cursor.expectWord("a woodworking field");
      fields.push([
        key,
        cursor.word("none") ? null : cursor.expectString("the woodworking field value"),
      ]);
    }
    return { kind: "part", id, woodKind, fields, line };
  },
  "same-as": (cursor, line) => ({ kind: "sameAs", view: cursor.ref(), other: cursor.ref(), line }),
  "remove-part": (cursor, line) => ({ kind: "removePart", id: cursor.ref(), line }),
  arconis: (cursor, line) => ({
    kind: "header",
    version: cursor.number("the language version"),
    line,
  }),
  title: (cursor, line) => ({
    kind: "title",
    title: cursor.expectString("the canvas title"),
    line,
  }),
  scale: (cursor, line) => {
    if (cursor.word("none")) return { kind: "scale", calibration: null, line };
    return { kind: "scale", calibration: calibrationValue(cursor), line };
  },
  style: (cursor, line) => ({
    kind: "style",
    name: cursor.expectWord("the style's name"),
    attributes: attributes(cursor, false),
    line,
  }),
  delete: (cursor, line) =>
    cursor.word("layer")
      ? { kind: "dropLayer", id: cursor.ref("a layer's id"), line }
      : { kind: "delete", refs: cursor.refList(), line },
  layer: (cursor, line) => {
    const statement: Extract<Statement, { kind: "layer" }> = {
      kind: "layer",
      id: cursor.ref("a layer's id"),
      name: KEEP_TEXT,
      place: { relation: "keep" },
      locked: null,
      makeDefault: false,
      line,
    };
    if (cursor.kindIs("string")) statement.name = { kind: "set", value: cursor.next().text };
    for (const relation of ["above", "below"] as const)
      if (cursor.word(relation)) statement.place = { relation, ref: cursor.ref("a layer's id") };
    if (cursor.word("locked")) statement.locked = !cursor.word("off");
    statement.makeDefault = cursor.word("default");
    return statement;
  },
  opening: (cursor, line) => ({
    kind: "opening",
    ref: cursor.word("none") ? "" : cursor.ref("the id of the object the room opens on"),
    line,
  }),
  merge: (cursor, line) => {
    const from = cursor.ref("a layer's id");
    cursor.keyword("into");
    return { kind: "merge", from, into: cursor.ref("a layer's id"), line };
  },
  discussion: discussion,
  comment: (cursor, line) => {
    cursor.keyword("on");
    return { kind: "comment", on: cursor.ref(), text: cursor.expectString("the comment"), line };
  },
  reply: (cursor, line) => ({
    kind: "reply",
    to: cursor.ref("a discussion's id"),
    text: cursor.expectString("the reply"),
    line,
  }),
  resolve: (cursor, line) => ({
    kind: "resolve",
    id: cursor.ref("a discussion's id"),
    resolved: true,
    line,
  }),
  reopen: (cursor, line) => ({
    kind: "resolve",
    id: cursor.ref("a discussion's id"),
    resolved: false,
    line,
  }),
  tidy: (cursor, line) => {
    const ref = cursor.ref();
    const options = tidyOptions(cursor);
    if (cursor.isWord())
      cursor.fail(`After tidy <id>, write ${TREE_DIRECTIONS.join("|")}, compact or sorted.`);
    return { kind: "tidy", ref, options, line };
  },
  data: (cursor, line) => {
    const hash = cursor.token.kind === "number" ? cursor.next().text : cursor.expectWord("a hash");
    const format = cursor.expectWord("the picture's media type");
    return { kind: "data", hash, format, data: cursor.expectString("the picture in base64"), line };
  },
};

function discussion(cursor: Cursor, line: number): Statement {
  cursor.keyword("on");
  const on = cursor.ref();
  const resolved = cursor.word("resolved");
  if (!cursor.isPunct("{")) cursor.fail("A discussion lists its comments in a { block }.");
  cursor.next();
  const comments: CommentText[] = [];
  for (;;) {
    while (cursor.kindIs("end")) cursor.next();
    if (cursor.isPunct("}")) break;
    cursor.keyword("comment");
    const identity = identityOf(cursor);
    const author = cursor.expectString("the comment's author");
    cursor.keyword("at");
    const time = cursor.number("the comment's time in milliseconds");
    comments.push({ identity, author, time, text: cursor.expectString("the comment") });
  }
  cursor.next();
  if (!comments.length) cursor.fail("A discussion needs at least one comment.");
  return { kind: "discussion", on, resolved, comments, line };
}

export function parse(
  source: string,
  existingType?: (id: string) => ItemType | undefined
): Statement[] {
  return statements(new Cursor(tokenize(source), existingType), false);
}

/** Statements up to the end of input, or to the closing brace of a block. */
function statements(cursor: Cursor, inBlock: boolean): Statement[] {
  const result: Statement[] = [];
  for (;;) {
    while (cursor.kindIs("end")) cursor.next();
    if (cursor.kindIs("eof")) {
      if (inBlock) cursor.fail("A block is missing its closing }.");
      return result;
    }
    if (cursor.isPunct("}")) {
      if (!inBlock) cursor.fail("A } has no block to close.");
      cursor.next();
      return result;
    }
    result.push(statement(cursor));
    if (!cursor.atStatementEnd())
      cursor.fail(`Unexpected ${describe(cursor.token)}; put each statement on its own line.`);
  }
}

function block(cursor: Cursor): Block {
  if (!cursor.isPunct("{")) return NO_BLOCK;
  cursor.next();
  return { kind: "block", statements: statements(cursor, true) };
}

function statement(cursor: Cursor): Statement {
  const token = cursor.token;
  if (token.kind !== "word") cursor.fail(`A statement cannot start with ${describe(token)}.`);
  const word = token.text;
  if (ITEM_TYPES.has(word)) {
    const item = itemStatement(cursor, false);
    if (cursor.kindIs("arrow")) return link(cursor, { kind: "item", item, port: null }, token.line);
    item.body = block(cursor);
    return item;
  }
  if (ARRANGEMENTS.has(word as Arrangement)) return arrangement(cursor);
  const startsLink = cursor.peek().kind === "arrow" || cursor.isPunct(".", cursor.peek());
  if (word === "edit" && !startsLink) {
    cursor.next();
    return edit(cursor, cursor.ref(), token.line);
  }
  const special = SPECIAL[word];
  if (special && !startsLink) {
    cursor.next();
    return special(cursor, token.line, word);
  }
  return reference(cursor, token.line);
}

function moduleSetting(cursor: Cursor, line: number, module: ModuleId): Statement {
  const enabled = cursor.word("on");
  if (!enabled) cursor.keyword("off");
  return { kind: "module", module, enabled, line };
}

/** A statement starting with an item's id: a line from it, or a change to it. */
function reference(cursor: Cursor, line: number): Statement {
  const ref = cursor.expectWord("an item's id");
  const from = port(cursor);
  if (cursor.kindIs("arrow")) return link(cursor, { kind: "reference", ref, port: from }, line);
  if (from) cursor.fail("A port belongs at the end of a line, as in a.right -> b.");
  return edit(cursor, ref, line);
}

function identityOf(cursor: Cursor): RequestedId {
  return cursor.isWord() ? { kind: "named", id: cursor.next().text } : AUTOMATIC;
}

function names(cursor: Cursor, target: { name: TextEdit; subtitle: TextEdit }) {
  if (cursor.kindIs("string")) target.name = { kind: "set", value: cursor.next().text };
  if (!cursor.isPunct("/")) return;
  cursor.next();
  target.subtitle = { kind: "set", value: cursor.expectString("a subtitle") };
}

function edit(cursor: Cursor, ref: string, line: number): EditStatement {
  const statement: EditStatement = {
    kind: "edit",
    ref,
    line,
    attributes: [],
    name: KEEP_TEXT,
    subtitle: KEEP_TEXT,
    body: NO_BLOCK,
  };
  names(cursor, statement);
  statement.attributes = attributes(cursor, false, [], cursor.itemType(ref));
  statement.body = block(cursor);
  return statement;
}

/** Whether an arrow follows later on this statement's line, making an item a line's end. */
function linkAhead(cursor: Cursor) {
  for (const token of cursor.ahead()) {
    if (token.kind === "arrow") return true;
    if (cursor.isPunct("{", token)) return false;
  }
  return false;
}

/** An item. At an end of a line, a comma separates it from the next end. */
function itemStatement(cursor: Cursor, inLink: boolean): ItemStatement {
  const line = cursor.token.line;
  const type = cursor.next().text as ItemType;
  const statement: ItemStatement = {
    kind: "item",
    type,
    line,
    attributes: [],
    identity: AUTOMATIC,
    name: KEEP_TEXT,
    subtitle: KEEP_TEXT,
    body: NO_BLOCK,
  };
  // A stencil's name is the id of anything but a node, and of a node when a name follows it.
  const word = cursor.token.text;
  const stencilAsId =
    STENCIL_WORDS.has(word) && (type !== "node" || cursor.peek().kind === "string");
  if (
    cursor.isWord() &&
    (!isAttributeWord(word, cursor.peek(), type) || stencilAsId || legacyItemId(cursor))
  )
    statement.identity = { kind: "named", id: cursor.next().text };
  names(cursor, statement);
  if (statement.identity.kind === "named") cursor.declaredTypes.set(statement.identity.id, type);
  statement.attributes = attributes(cursor, inLink || linkAhead(cursor), [], type);
  return statement;
}

function legacyItemId(cursor: Cursor) {
  if (cursor.isWord("depicts")) return !isProjectionWord(cursor.peek(2)?.text);
  return DRAWING_WORDS.has(cursor.token.text) && cursor.peek()?.kind === "string";
}

function arrangement(cursor: Cursor): ArrangeStatement {
  const line = cursor.token.line;
  const how = cursor.next().text as Arrangement;
  const columns = how === "grid" ? cursor.number("the grid's column count") : undefined;
  const word = cursor.token.text;
  const identity =
    cursor.isWord() && !isAttributeWord(word, cursor.peek()) && !EDGES.has(word as Edge)
      ? identityOf(cursor)
      : AUTOMATIC;
  const tail = arrangeTail(cursor, how, columns);
  const statement: ArrangeStatement = {
    kind: "arrange",
    how,
    identity,
    line,
    attributes: attributes(cursor, false, [tail]),
    body: [],
  };
  const body = block(cursor);
  if (body.kind !== "block") cursor.fail(`A ${how} needs a { block } of the items it arranges.`);
  statement.body = body.statements;
  return statement;
}

function port(cursor: Cursor): Port | null {
  if (!cursor.isPunct(".")) return null;
  cursor.next();
  if (cursor.isPunct("(")) {
    cursor.next();
    const fractions = cursor.point("a port");
    if (!cursor.isPunct(")")) cursor.fail("A port's fractions end with ).");
    cursor.next();
    return fractions;
  }
  const side = cursor.expectWord("a side");
  if (!(side in SIDES))
    cursor.fail(`"${side}" is not a side; use ${Object.keys(SIDES).join(", ")} or .(x,y).`);
  return SIDES[side];
}

function endpoint(cursor: Cursor): Endpoint {
  if (cursor.isWord() && ITEM_TYPES.has(cursor.token.text)) {
    const item = itemStatement(cursor, true);
    return { kind: "item", item, port: port(cursor) };
  }
  const ref = cursor.expectWord("an item's id");
  return { kind: "reference", ref, port: port(cursor) };
}

/** The ends after one arrow: one, or several separated by commas for a fan-out. */
function targets(cursor: Cursor, from: Endpoint, segments: Segment[]) {
  const { type, arrow, both } = LINKS[cursor.next().text as ArrowText];
  let to = from;
  do {
    if (cursor.isPunct(",")) cursor.next();
    to = endpoint(cursor);
    const segment: Segment = { from, to, type, arrow, both, label: KEEP_TEXT };
    if (cursor.kindIs("string")) segment.label = { kind: "set", value: cursor.next().text };
    segments.push(segment);
  } while (cursor.isPunct(","));
  return to;
}

function link(cursor: Cursor, first: Endpoint, line: number): LinkStatement {
  const segments: Segment[] = [];
  let from = first;
  if (from.kind === "item" && !from.port) from.port = port(cursor);
  while (cursor.kindIs("arrow")) from = targets(cursor, from, segments);
  const statement: LinkStatement = {
    kind: "link",
    segments,
    line,
    attributes: [],
    identity: AUTOMATIC,
  };
  if (cursor.word("as")) {
    statement.identity = { kind: "named", id: cursor.expectWord("the line's id") };
    if (segments.length > 1) cursor.fail("`as` names one line; write one line per statement.");
    if (cursor.kindIs("string")) segments[0].label = { kind: "set", value: cursor.next().text };
  }
  statement.attributes = attributes(cursor, false);
  return statement;
}
