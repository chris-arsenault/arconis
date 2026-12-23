import { defaultSize } from "./itemDefaults";
import { isFrame, type Item, type Port } from "./types";

/** The emoji Markup offers. A stamp's name is its emoji, so agents may use others. */
export const STAMPS = [
  { emoji: "👍", name: "Thumbs up" },
  { emoji: "👎", name: "Thumbs down" },
  { emoji: "❤️", name: "Heart" },
  { emoji: "⭐", name: "Star" },
  { emoji: "🔥", name: "Fire" },
  { emoji: "🎉", name: "Celebrate" },
  { emoji: "✅", name: "Check" },
  { emoji: "❌", name: "Cross" },
  { emoji: "❓", name: "Question" },
  { emoji: "👀", name: "Eyes" },
];

/** One spelling for each emoji: some keyboards leave out the mark that asks for its colour form. */
export function stampEmoji(name: string) {
  const bare = (text: string) => text.trim().replaceAll("\uFE0F", "");
  return STAMPS.find(({ emoji }) => bare(emoji) === bare(name))?.emoji ?? name;
}

/** An emoji in words, for people who hear the canvas. */
export function stampName(name: string) {
  return STAMPS.find(({ emoji }) => emoji === stampEmoji(name))?.name ?? name;
}

const CENTRE: Port = [0.5, 0.5];

type Box = Pick<Item, "x" | "y" | "width" | "height">;

export function isAttachedStamp(item: Partial<Item>) {
  return item.type === "stamp" && Boolean(item.target);
}

export const canCarryStamps = (item: Item) =>
  !item.markup && item.type !== "slide" && item.type !== "band";

function turned(x: number, y: number, degrees: number): Port {
  const angle = (degrees * Math.PI) / 180;
  return [x * Math.cos(angle) - y * Math.sin(angle), x * Math.sin(angle) + y * Math.cos(angle)];
}

/** Where an attached stamp is: its spot on the target, turned with it, on a folded frame's title. */
export function stampPlace(stamp: Pick<Item, "spot" | "width" | "height">, target: Item) {
  const [fx, fy] = stamp.spot ?? CENTRE;
  const across = isFrame(target) && target.collapsed ? 0 : fy;
  const [dx, dy] = turned(
    (fx - 0.5) * target.width,
    (across - 0.5) * target.height,
    target.look.rotation ?? 0
  );
  return {
    x: target.x + target.width / 2 + dx - stamp.width / 2,
    y: target.y + target.height / 2 + dy - stamp.height / 2,
  };
}

/** An attached stamp is wherever its target is now, so nothing that moves one moves the other. */
export function stampGeometry(
  stored: Partial<Item>,
  records: { get(id: string): { get(key: string): unknown } | undefined },
  read: (id: string) => Item | null
) {
  const id = stored.target ?? "";
  // Peers write records, so a stamp on a stamp stays put rather than chasing a cycle.
  const target = records.get(id)?.get("type") === "stamp" ? null : read(id);
  if (!target) return {};
  const [width, height] = defaultSize("stamp");
  return stampPlace({ width, height, spot: null, ...stored }, target);
}

/** Drops cached stamps whose target's own cached entry was just dropped as changed. */
export function forgetStamps(snapshots: Map<string, Item>) {
  for (const [id, item] of snapshots)
    if (isAttachedStamp(item) && !snapshots.has(item.target)) snapshots.delete(id);
}

/** The spot that puts a stamp's centre at a world point: the inverse of `stampPlace`. */
export function spotAt([x, y]: Port, box: Box, rotation = 0): Port {
  const [dx, dy] = turned(x - box.x - box.width / 2, y - box.y - box.height / 2, -rotation);
  const fraction = (offset: number, size: number) =>
    size ? Math.round((offset / size + 0.5) * 10000) / 10000 : 0.5;
  return [fraction(dx, box.width), fraction(dy, box.height)];
}

/** An attached stamp's position is derived, so only its spot is ever written. */
export function withoutPlace(current: Item, values: Partial<Item>): Partial<Item> {
  if (!isAttachedStamp({ type: current.type, target: values.target ?? current.target }))
    return values;
  const kept = { ...values };
  delete kept.x;
  delete kept.y;
  return kept;
}

/** How many of each stamp every item carries, most used first. */
export function stampTallies(items: Item[]) {
  const tallies = new Map<string, Map<string, number>>();
  for (const item of items) {
    if (!isAttachedStamp(item)) continue;
    const tally = tallies.get(item.target) ?? new Map<string, number>();
    const emoji = stampEmoji(item.name);
    tally.set(emoji, (tally.get(emoji) ?? 0) + 1);
    tallies.set(item.target, tally);
  }
  return new Map([...tallies].map(([id, tally]) => [id, [...tally].sort(([, a], [, b]) => b - a)]));
}
