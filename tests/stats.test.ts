import assert from "node:assert/strict";
import test from "node:test";
import { computeDefMatchupStats, computeTacticalStats } from "@/lib/stats";
import { ACTION_CODES, type ActionCode, type Side, type Tag } from "@/lib/types";

function makeTags(touches: [Side, ActionCode][]): Tag[] {
  return touches.map(([side, action], index) => ({
    id: String(index),
    createdAt: 0,
    comment: "",
    side,
    action,
  }));
}

function tactical(tags: Tag[], perspective: Side) {
  return Object.fromEntries(
    computeTacticalStats(tags, perspective).map((row) => [
      row.category,
      [row.hitsFor, row.hitsAgainst],
    ]),
  );
}

test("an opponent's attack into a defense counts against that defense", () => {
  const tags = makeTags([["R", "A-P"], ["R", "Cc-A"]]);
  assert.deepEqual(tactical(tags, "L"), { offense: [0, 1], defense: [0, 1] });
});

test("a simultaneous attack counts as offense for both fencers", () => {
  const tags = makeTags([["L", "A-A"], ["R", "A-A"]]);
  assert.deepEqual(tactical(tags, "L"), { offense: [1, 1], defense: [0, 0] });
  assert.deepEqual(tactical(tags, "R"), { offense: [1, 1], defense: [0, 0] });
});

test("defense touches match the defensive matchup totals for every action", () => {
  const actions = ACTION_CODES.filter((action) => !["yc", "rc", "bl"].includes(action));
  const tags = makeTags(actions.flatMap((action): [Side, ActionCode][] => [["L", action], ["R", action]]));

  for (const perspective of ["L", "R"] as const) {
    const defense = computeTacticalStats(tags, perspective).find((row) => row.category === "defense");
    const defensiveMatchups = computeDefMatchupStats(tags, perspective)
      .filter((row) => row.category.endsWith("_scoring"))
      .reduce((total, row) => total + row.total, 0);
    assert.equal(defense?.total, defensiveMatchups);
  }
});
