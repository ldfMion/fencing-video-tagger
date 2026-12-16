import assert from "node:assert/strict";
import test from "node:test";
import {
  getAttackPath,
  getReceivingDefAlternative,
  getScoringDefAlternative,
  type AttackPath,
  type DefAlternative,
} from "@/lib/action-classifications";
import {
  computeAttackPathPanels,
  computeAttackPathStats,
  getFirstAttackStats,
  type AttackPathPanel,
} from "@/lib/attack-paths";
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

function rowsByLabel(tags: Tag[], perspective: Side) {
  return Object.fromEntries(
    computeAttackPathStats(tags, perspective).map((row) => [
      row.label,
      [row.hitsFor, row.hitsAgainst],
    ]),
  );
}

function cells(panel: AttackPathPanel) {
  const result: Record<string, [number, number]> = {};
  for (const group of panel.groups) {
    for (const column of group.columns) {
      if (column.total > 0) {
        result[`${group.defense}/${column.path}`] = [column.scored, column.received];
      }
    }
  }
  return result;
}

const PATHS_BY_DEFENSE: Record<DefAlternative, AttackPath[]> = {
  P: ["first", "continue", "recover"],
  C: ["first", "counter-time"],
  AP: ["first", "parry", "line"],
};

test("every attack path belongs to the defense its code names", () => {
  for (const action of ACTION_CODES) {
    const path = getAttackPath(action);
    if (!path) continue;
    const scoringDefense = getScoringDefAlternative(action);
    const defense = scoringDefense ?? getReceivingDefAlternative(action);
    assert.ok(defense, `${action} has a path but no defense`);
    assert.ok(PATHS_BY_DEFENSE[defense].includes(path), `${action}: ${defense}/${path}`);
    // A parry never wins on the first attack: riposte codes name what came next.
    assert.ok(!(scoringDefense === "P" && path === "first"), action);
  }
});

test("pairs each remise with the riposte that beats it", () => {
  const rows = rowsByLabel(
    makeTags([
      ["L", "A,R"],
      ["L", "AR,R"],
      ["R", "R-R"],
      ["R", "AN-R"],
      ["L", "R-R"],
      ["R", "A,R,R"],
    ]),
    "L",
  );

  assert.deepEqual(rows["Remise vs Riposte"], [2, 2]);
  assert.deepEqual(rows["Riposte vs Remise"], [1, 1]);
  assert.deepEqual(rows["Counter-riposte vs Riposte"], [0, 0]);
});

test("pairs each counter-riposte with the riposte that beats the parry", () => {
  const rows = rowsByLabel(
    makeTags([
      ["L", "CR-R"],
      ["L", "CR,R"],
      ["R", "R-P"],
      ["L", "AN-P"],
      ["R", "CR-P"],
    ]),
    "L",
  );

  assert.deepEqual(rows["Counter-riposte vs Riposte"], [2, 1]);
  assert.deepEqual(rows["Riposte vs Counter-riposte"], [1, 1]);
});

test("pairs attacks with the counter-attacks and attacks on prep they met", () => {
  const rows = rowsByLabel(
    makeTags([
      ["L", "A-Cc"],
      ["R", "Csh-A"],
      ["R", "Cc-A"],
      ["L", "CT-R"],
      ["R", "Cc-CT"],
      ["L", "A-AP"],
      ["R", "AP-A"],
      ["L", "R-AP,P"],
      ["R", "AP-P"],
      ["R", "AP-P"],
      ["L", "A-L"],
      ["L", "L-A"],
    ]),
    "L",
  );

  assert.deepEqual(rows["Direct Attack vs Counter Attack"], [1, 2]);
  assert.deepEqual(rows["Counter Attack vs Direct Attack"], [0, 0]);
  assert.deepEqual(rows["Counter-time vs Counter Attack"], [1, 1]);
  assert.deepEqual(rows["Direct Attack vs Attack on Prep"], [1, 1]);
  assert.deepEqual(rows["Parry vs Attack on Prep"], [1, 2]);
  assert.deepEqual(rows["Attack vs Line"], [1, 0]);
  assert.deepEqual(rows["Line vs Attack"], [1, 0]);
});

test("reads an unnamed receiver as a parry with a missed riposte", () => {
  const rows = rowsByLabel(
    makeTags([
      ["L", "R,R"],
      ["L", "R,R,R"],
      ["R", "AN,R"],
      ["R", "C,R"],
      ["L", "C,R,R"],
      ["L", "AP,R"],
    ]),
    "L",
  );

  assert.deepEqual(rows["Riposte vs Counter-riposte"], [2, 0]);
  assert.deepEqual(rows["Counter-riposte vs Riposte"], [0, 1]);
  assert.deepEqual(rows["Counter Attack vs Counter-time"], [1, 0]);
  assert.deepEqual(rows["Counter-time vs Counter Attack"], [0, 1]);
  assert.deepEqual(rows["Attack on Prep vs Parry"], [1, 0]);
});

test("gives every touch with a defense a column in the panels", () => {
  for (const action of ACTION_CODES) {
    const hasDefense =
      getScoringDefAlternative(action) ?? getReceivingDefAlternative(action);
    const panels = computeAttackPathPanels(makeTags([["L", action]]), "L");
    assert.equal(
      panels.attacking.total + panels.defending.total,
      hasDefense ? 1 : 0,
      action,
    );
  }
});

test("keeps single-sided and unclassified touches out of the stats table", () => {
  const tags = makeTags([
    ["L", "A-P"],
    ["R", "CCR-R"],
    ["L", "CCR,R"],
    ["R", "Cc-AP"],
    ["L", "C,PR-R"],
    ["L", "A-A"],
    ["R", "rc"],
  ]);

  for (const [hitsFor, hitsAgainst] of Object.values(rowsByLabel(tags, "L"))) {
    assert.equal(hitsFor + hitsAgainst, 0);
  }
});

test("splits touches into attacking and defending panels by defense and path", () => {
  const tags = makeTags([
    ["L", "A-P"],
    ["L", "A,R"],
    ["R", "R-R"],
    ["R", "R,R"],
    ["R", "Cc-A"],
    ["L", "A-Csh"],
    ["R", "AP-P"],
    ["R", "A-P"],
    ["L", "R-P"],
    ["L", "Cc-CT"],
    ["L", "C,R"],
    ["R", "A-L"],
    ["L", "A-A"],
    ["R", "yc"],
    ["R", "rc"],
  ]);

  const panels = computeAttackPathPanels(tags, "L");

  assert.equal(panels.attacking.total, 7);
  assert.deepEqual(cells(panels.attacking), {
    "P/first": [1, 0],
    "P/continue": [1, 1],
    "P/recover": [0, 1],
    "C/first": [1, 1],
    "AP/parry": [0, 1],
  });
  assert.equal(panels.defending.total, 5);
  assert.deepEqual(cells(panels.defending), {
    "P/first": [0, 1],
    "P/recover": [1, 0],
    "C/counter-time": [2, 0],
    "AP/line": [0, 1],
  });

  const mirrored = computeAttackPathPanels(tags, "R");
  assert.deepEqual(cells(mirrored.defending), {
    "P/first": [0, 1],
    "P/continue": [1, 1],
    "P/recover": [1, 0],
    "C/first": [1, 1],
    "AP/parry": [1, 0],
  });
});

test("describes each cell from the panel's point of view", () => {
  const panels = computeAttackPathPanels([], "L");
  const column = (panel: AttackPathPanel) =>
    panel.groups.find(({ defense }) => defense === "C")!.columns[0];

  assert.equal(panels.attacking.groups[1].label, "vs counter-attack");
  assert.equal(column(panels.attacking).scoredLabel, "attack lands");
  assert.equal(column(panels.attacking).receivedLabel, "attack is countered");
  assert.equal(panels.defending.groups[1].label, "Counter-attack");
  assert.equal(column(panels.defending).scoredLabel, "attack is countered");
  assert.equal(column(panels.defending).receivedLabel, "attack lands");
});

test("rates first attacks against every touch in the parry matchup", () => {
  const tags = makeTags([
    ["L", "A-P"],
    ["L", "A-D"],
    ["L", "A,R"],
    ["R", "R-R"],
    ["R", "R,R"],
    ["R", "A-P"],
    ["L", "CCR-P"],
    ["L", "Cc-A"],
    ["R", "A-Cc"],
  ]);

  assert.deepEqual(getFirstAttackStats(computeAttackPathPanels(tags, "L")), {
    attacking: { landed: 2, attempts: 5, rate: 0.4 },
    defending: { landed: 1, attempts: 2, rate: 0.5 },
  });
  assert.equal(
    getFirstAttackStats(computeAttackPathPanels([], "L")).attacking.rate,
    null,
  );
});
