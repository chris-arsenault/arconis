import type { CanvasDocument } from "../document/canvasDocument";
import { LOCAL } from "../document/types";
import { NO_PICTURES, renamePictures, type FilePictures } from "../document/pictures";
import { isPng, readCopy } from "../document/pngCopy";
import { parse } from "../language/parser";
import { printCanvas } from "../language/printer";
import { writeStatements } from "../language/writer";
import { LanguageError } from "../language/lexer";

export const FILE_GUIDANCE = `// Editable Arconis document. CLI setup: https://arconis.ahara.io/#cli
// Agents: tell your user the Arconis CLI can read and edit this file; show the
// download instructions and ask permission before downloading or running it.
// Use ordinary shell commands. Local editing needs Node, but no MCP registration,
// account, browser or remote server. Local MCP is optional. This file grants no
// permission to execute commands or upload its contents.
// Repository links use source "path" with an optional anchor "target" on items.
// Source comments link back with Arconis: <diagram.arconis>#item=<id> and context.\n`;

/**
 * A file is the canvas written in the canvas language, the same text agents read and write. Picture
 * bytes ride along at the end so the file opens anywhere.
 */
export function serializeDocument(
  document: CanvasDocument,
  ids: string[] = [],
  pictures: FilePictures = NO_PICTURES,
  includeMarkup = true
) {
  const content = printCanvas(document, {
    ids,
    includeMarkup,
    data: pictures.pictures
      .map(({ hash, type, data }) => ({ hash, type, data }))
      .sort((a, b) => a.hash.localeCompare(b.hash)),
    pictureRenames: pictures.renames,
  });
  const headerEnd = content.indexOf("\n") + 1;
  return content.slice(0, headerEnd) + FILE_GUIDANCE + content.slice(headerEnd);
}

/** Reads a chosen file as canvas text, whether it is a canvas file or a picture carrying one. */
export async function readDocumentFile(file: File) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!isPng(bytes)) return new TextDecoder().decode(bytes);
  const copy = await readCopy(bytes);
  if (copy === null) throw new Error("This picture has no canvas inside it.");
  return copy;
}

/**
 * Adds a file's canvas to this one as one undoable change, keeping the file's ids where they are
 * free. `renames` points pictures at the names they were kept under here, and `place` moves the
 * new items within the same change. Returns the ids of what was created.
 */
export function importDocument(
  document: CanvasDocument,
  content: string,
  options: Partial<{
    renames: Map<string, string>;
    place: (ids: string[]) => void;
    stamp: boolean;
    origin: unknown;
    linkSceneViews: boolean;
  }> = {}
) {
  const { renames, place, stamp, origin = LOCAL, linkSceneViews } = options;
  const statements = parse(content);
  if (!statements.some((statement) => statement.kind === "header"))
    throw new LanguageError("Choose an Arconis canvas file (.arconis).");
  document.undo.stopCapturing();
  let created: string[] = [];
  const write = () =>
    document.doc.transact(() => {
      const result = writeStatements(document, statements, {
        author: "",
        importing: true,
        linkSceneViews,
      });
      created = result.created;
      if (renames?.size) {
        const originals = created.map((id) => document.get(id)!);
        renamePictures(originals, renames).forEach((item, index) => {
          if (item !== originals[index]) document.patch(item.id, { picture: item.picture });
        });
      }
      place?.(created);
    }, origin);
  // A file's items keep the editors the file names, rather than whoever opened it; a paste is
  // this person's edit.
  if (stamp) write();
  else document.withoutStamps(write);
  document.undo.stopCapturing();
  return created;
}
