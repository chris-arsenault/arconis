import { expect, it } from "vitest";
import { MAX_ACTIVITY_IDS, peersByObject, readActivity } from "./activity";
import { readPeerState } from "./presence";

it("reads a peer's activity and treats anything malformed as none", () => {
  expect(readActivity({ doing: "editing", ids: ["a", 4, "b"] })).toEqual({
    doing: "editing",
    ids: ["a", "b"],
  });
  for (const value of [null, "editing", {}, { doing: "flying", ids: ["a"] }, { doing: "editing" }])
    expect(readActivity(value)).toBeNull();
  const many = Array.from({ length: 500 }, (_, index) => `item${index}`);
  expect(readActivity({ doing: "selecting", ids: many })!.ids).toHaveLength(MAX_ACTIVITY_IDS);
});

it("gathers everyone on the same object, each once", () => {
  const ana = readPeerState({ activity: { doing: "editing", ids: ["a", "a"] } });
  const ben = readPeerState({ activity: { doing: "selecting", ids: ["a", "b"] } });
  const objects = peersByObject([
    [1, ana],
    [2, ben],
    [3, readPeerState({})],
  ]);
  expect(objects.get("a")!.map(({ doing }) => doing)).toEqual(["editing", "selecting"]);
  expect(objects.get("b")).toHaveLength(1);
});
