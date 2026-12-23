import { STAMP_ART } from "../assets/stampArt";
import { stampEmoji } from "../document/stamps";
import { escapeLabel } from "./rendering";

const FONTS = "Apple Color Emoji, Segoe UI Emoji, Noto Color Emoji, sans-serif";

function drawn(emoji: string) {
  const art = STAMP_ART[emoji];
  if (art) return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">${art}</svg>`;
  // Half of a surrogate pair cannot be encoded, and a peer could send one.
  const text = escapeLabel(emoji.replace(/\p{Surrogate}/gu, ""));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><text x="16" y="16" font-size="25" text-anchor="middle" dominant-baseline="central" font-family="${FONTS}">${text}</text></svg>`;
}

/** A stamp as an inert picture: bundled art for the ones Markup offers, the reader's font otherwise. */
export function stampImage(name: string) {
  return `data:image/svg+xml,${encodeURIComponent(drawn(stampEmoji(name)))}`;
}
