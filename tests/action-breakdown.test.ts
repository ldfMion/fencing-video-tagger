import assert from "node:assert/strict";
import test from "node:test";
import { computeActionBreakdown } from "@/lib/action-breakdown";
import { getPhraseActions } from "@/lib/action-classifications";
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

function byAction(tags: Tag[], perspective: Side) {
  return Object.fromEntries(
    computeActionBreakdown(tags, perspective).map((row) => [row.action, row]),
  );
}

test("every fencing code names both fencers' actions", () => {
  for (const action of ACTION_CODES) {
    const phrase = getPhraseActions(action);
    if (["yc", "rc", "bl"].includes(action)) {
      assert.equal(phrase, null, action);
      continue;
    }
    assert.ok(phrase, action);
    assert.ok(phrase.scorer.length > 0 && phrase.receiver.length > 0, action);
  }
});

test("counts each touch once under the fencer's last action", () => {
  const tags = makeTags([
    ["L", "A-P"],
    ["L", "A,R"],
    ["L", "CR-R"],
    ["R", "R-R"],
    ["R", "R-P"],
    ["R", "Cc-A"],
    ["R", "yc"],
    ["R", "rc"],
    ["L", "bl"],
  ]);
  const rows = computeActionBreakdown(tags, "L");

  assert.equal(
    rows.reduce((sum, row) => sum + row.scored + row.received, 0),
    6,
  );
  const left = byAction(tags, "L");
  assert.deepEqual([left.attack.scored, left.attack.received], [1, 1]);
  assert.deepEqual([left.remise.scored, left.remise.received], [1, 1]);
  assert.deepEqual(
    [left["counter-riposte"].scored, left["counter-riposte"].received],
    [1, 1],
  );
});

test("credits the whole phrase to every action the fencer used", () => {
  const tags = makeTags([
    ["L", "A-P"],
    ["L", "A,R"],
    ["L", "CR-R"],
    ["R", "R-R"],
    ["R", "R-P"],
    ["R", "Cc-A"],
  ]);
  const left = byAction(tags, "L");

  // The attack was parried in four of these phrases and still owns them.
  assert.deepEqual([left.attack.phrasesWon, left.attack.phrasesLost], [3, 3]);
  assert.equal(left.attack.phrases, 6);
  assert.equal(left.attack.expectedValue, 0);
  assert.equal(left.remise.expectedValue, 0);

  const right = byAction(tags, "R");
  assert.deepEqual(
    [right["parry-riposte"].phrasesWon, right["parry-riposte"].phrasesLost],
    [2, 3],
  );
  assert.deepEqual(
    [right["riposte-remise"].scored, right["riposte-remise"].received],
    [0, 1],
  );
  assert.equal(right.line.expectedValue, null);
});

test("reads an unnamed receiver as a parry with a missed riposte", () => {
  const tags = makeTags([
    ["L", "R,R"],
    ["L", "C,R"],
    ["L", "AP,R"],
    ["L", "CT,R"],
  ]);
  const right = byAction(tags, "R");

  assert.equal(right["counter-riposte"].received, 2);
  assert.equal(right["counter-time"].received, 1);
  assert.equal(right["parry-riposte"].received, 1);
  assert.equal(right.attack.received, 0);
  assert.equal(right.attack.phrasesLost, 1);
});

test("mirrors scored and received between the two fencers", () => {
  const tags = makeTags(
    ACTION_CODES.flatMap((action): [Side, ActionCode][] => [
      ["L", action],
      ["R", action],
    ]),
  );
  const left = byAction(tags, "L");
  const right = byAction(tags, "R");

  for (const action of Object.keys(left)) {
    assert.equal(left[action].scored, right[action].scored, action);
    assert.equal(left[action].received, right[action].received, action);
  }
});
