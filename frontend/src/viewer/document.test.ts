import { describe, expect, it } from "vitest";
import { encodePicture, sha256 } from "../document/pictures";
import { embedCopy } from "../document/pngCopy";
import { loadViewerDocument } from "./document";

// Minimal valid 1x1 transparent PNG.
const TINY_PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg=="
  ),
  (c) => c.charCodeAt(0)
);

describe("loadViewerDocument", () => {
  it("loads concise headerless canvas language statements", async () => {
    const loaded = await loadViewerDocument(`
      style dsp fill #f8fafc line #334155
      node x "$x[n]$" dsp
      node delay "$z^{-1}$" dsp right of x gap 60
      x -> delay "sample"
    `);
    try {
      const items = loaded.document.list();
      expect(items).toHaveLength(3);
      expect(loaded.document.get("x")?.name).toBe("$x[n]$");
      expect(loaded.document.get("delay")?.name).toBe("$z^{-1}$");
    } finally {
      loaded.dispose();
    }
  });

  it("isolates embedded picture URLs per loaded document and clears them on dispose", async () => {
    const { hex } = await sha256(TINY_PNG);
    const encoded = encodePicture(hex, "image/png", TINY_PNG);
    const fileText = [
      "arconis 1",
      'title "Spectrum Figure"',
      `picture pic "FFT" hash ${hex} format image/png at 20,40 size 120,80`,
      `data ${encoded.hash} ${encoded.type} "${encoded.data}"`,
    ].join("\n");

    const first = await loadViewerDocument(fileText);
    const second = await loadViewerDocument('node only "No pictures"');
    try {
      expect(first.title).toBe("Spectrum Figure");
      const url = first.pictures(hex, "image/png", false);
      expect(url).toBeTruthy();
      expect(second.pictures(hex, "image/png", false)).toBeNull();
    } finally {
      first.dispose();
      second.dispose();
    }
    expect(first.pictures(hex, "image/png", false)).toBeNull();
  });

  it("extracts an embedded canvas from a portable PNG and rejects plain PNGs or empty input", async () => {
    const withCopy = await embedCopy(
      TINY_PNG,
      'arconis 1\ntitle "From PNG"\nnode osc "Oscillator"\n'
    );
    const loaded = await loadViewerDocument(withCopy);
    try {
      expect(loaded.title).toBe("From PNG");
      expect(loaded.document.get("osc")?.name).toBe("Oscillator");
    } finally {
      loaded.dispose();
    }

    await expect(loadViewerDocument(TINY_PNG)).rejects.toThrow(/no Arconis canvas/i);
    await expect(loadViewerDocument("   \n  ")).rejects.toThrow(/empty/i);
  });
});
