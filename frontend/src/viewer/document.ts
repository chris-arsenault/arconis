import { CanvasDocument } from "../document/canvasDocument";
import { decodePicture } from "../document/pictures";
import { isPng, readCopy } from "../document/pngCopy";
import { LOCAL } from "../document/types";
import type { PictureSource } from "../editor/pictureSource";
import { parse } from "../language/parser";
import type { Statement } from "../language/syntax";
import { writeStatements } from "../language/writer";

export interface LoadedViewerDocument {
  readonly document: CanvasDocument;
  readonly pictures: PictureSource;
  readonly title: string;
  dispose(): void;
}

async function resolveCanvasText(input: string | Uint8Array): Promise<string> {
  if (typeof input === "string") return input;
  if (!isPng(input)) return new TextDecoder().decode(input);
  const embedded = await readCopy(input);
  if (embedded === null) {
    throw new Error("This picture has no Arconis canvas inside it.");
  }
  return embedded;
}

function createPictureUrl(
  bytes: Uint8Array,
  type: string,
  base64: string
): {
  url: string;
  revoke: boolean;
} {
  if (typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    return {
      url: URL.createObjectURL(new Blob([copy], { type })),
      revoke: true,
    };
  }
  return { url: `data:${type};base64,${base64}`, revoke: false };
}

async function extractPictures(statements: Statement[]): Promise<{
  pictures: PictureSource;
  revokeAll: () => void;
}> {
  const entries = statements.filter(
    (statement): statement is Extract<Statement, { kind: "data" }> => statement.kind === "data"
  );
  const urls = new Map<string, string>();
  const revocable: string[] = [];

  for (const entry of entries) {
    const decoded = await decodePicture({
      hash: entry.hash,
      type: entry.format,
      data: entry.data,
    });
    if (!decoded || urls.has(decoded.hash)) continue;
    const created = createPictureUrl(decoded.bytes, decoded.type, entry.data);
    urls.set(decoded.hash, created.url);
    if (created.revoke) revocable.push(created.url);
  }

  return {
    pictures: (hash) => urls.get(hash) ?? null,
    revokeAll: () => {
      for (const url of revocable) URL.revokeObjectURL(url);
      urls.clear();
    },
  };
}

/**
 * Parses Arconis canvas language text (either a full `.arconis` file or inline statements) or a
 * PNG carrying an embedded canvas into an isolated, mutation-free `CanvasDocument`.
 */
export async function loadViewerDocument(
  input: string | Uint8Array
): Promise<LoadedViewerDocument> {
  const text = await resolveCanvasText(input);
  if (!text.trim()) {
    throw new Error("Arconis diagram source is empty.");
  }
  const statements = parse(text);
  const { pictures, revokeAll } = await extractPictures(statements);
  const document = new CanvasDocument();

  document.undo.stopCapturing();
  document.withoutStamps(() => {
    document.doc.transact(() => {
      writeStatements(document, statements, {
        author: "",
        importing: true,
      });
    }, LOCAL);
  });
  document.undo.stopCapturing();

  let disposed = false;
  return {
    document,
    pictures,
    title: document.title(),
    dispose() {
      if (disposed) return;
      disposed = true;
      revokeAll();
      document.doc.destroy();
    },
  };
}
