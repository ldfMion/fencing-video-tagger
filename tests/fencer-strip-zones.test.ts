import assert from "node:assert/strict";
import test from "node:test";
import { deriveFencerPageViewModel, normalizeTagsForFencer } from "@/lib/fencer-stats";
import { computeStripZoneStats } from "@/lib/stats";
import { STRIP_ZONES, type Tag, type VideoSession } from "@/lib/types";

function makeTag(id: string, fields: Partial<Tag> = {}): Tag {
  return { id, createdAt: 0, comment: "", side: "L", action: "A,R", ...fields };
}

function makeSession(fields: Partial<VideoSession>): VideoSession {
  return {
    id: "bout",
    failureClassificationVersion: 1,
    lastModified: 0,
    tags: [],
    ...fields,
  };
}

test("mirrors every strip zone and scoring side when the fencer is on the right", () => {
  const tags = STRIP_ZONES.map((stripZone) => makeTag(stripZone, { stripZone, side: "R" }));
  tags.push(makeTag("opponent", { side: "L", stripZone: "2" }));
  tags.push(makeTag("note", { side: undefined, action: undefined, stripZone: "1" }));
  tags.push(makeTag("no-zone", { side: "R" }));
  const session = makeSession({ leftFencer: "Opponent", rightFencer: "Fencer", tags });
  const original = structuredClone(session);

  const normalized = normalizeTagsForFencer([session], "fencer");

  assert.deepEqual(normalized.slice(0, 5).map((tag) => tag.stripZone), ["5", "4", "3", "2", "1"]);
  assert.ok(normalized.slice(0, 5).every((tag) => tag.side === "L"));
  assert.equal(normalized[5].side, "R");
  assert.equal(normalized[5].stripZone, "4");
  assert.equal(normalized[6].side, undefined);
  assert.equal(normalized[6].stripZone, "5");
  assert.equal(normalized[7].stripZone, undefined);
  assert.deepEqual(session, original);
});

test("combines equivalent positions from opposite sides and preserves penalty scoring", () => {
  const leftSession = makeSession({
    leftFencer: "Fencer", rightFencer: "Opponent",
    tags: [makeTag("left", { stripZone: "1" })],
  });
  const rightSession = makeSession({
    leftFencer: "Opponent", rightFencer: "Fencer",
    tags: [
      makeTag("right", { side: "R", stripZone: "5" }),
      makeTag("penalty", { side: "R", action: "rc", stripZone: "4" }),
      makeTag("yellow", { side: "R", action: "yc", stripZone: "5" }),
      makeTag("off-target", { side: "R", action: "bl", stripZone: "5" }),
      makeTag("unlocated", { side: "R" }),
    ],
  });
  const unrelatedSession = makeSession({
    leftFencer: "Other", rightFencer: "Opponent",
    tags: [makeTag("unrelated", { stripZone: "1" })],
  });

  const normalized = normalizeTagsForFencer([leftSession, rightSession, unrelatedSession], "Fencer");
  const summary = computeStripZoneStats(normalized);

  assert.deepEqual(normalized[0], leftSession.tags[0]);
  assert.equal(summary.zones[0].leftScoreCount, 2);
  assert.equal(summary.zones[0].expectedValue, 1);
  assert.equal(summary.zones[1].rightScoreCount, 1);
  assert.equal(summary.zones[1].expectedValue, -1);
  assert.equal(summary.zones[2].expectedValue, null);
  assert.equal(summary.totalScoringActions, 3);
});

test("zone EV measures net points per scoring action, including balanced and empty zones", () => {
  const summary = computeStripZoneStats([
    makeTag("scored-1", { stripZone: "1" }),
    makeTag("scored-2", { stripZone: "1" }),
    makeTag("received", { stripZone: "1", side: "R" }),
    makeTag("tied-scored", { stripZone: "2" }),
    makeTag("tied-received", { stripZone: "2", side: "R" }),
  ]);

  assert.equal(summary.zones[0].expectedValue, 1 / 3);
  assert.equal(summary.zones[1].expectedValue, 0);
  assert.equal(summary.zones[2].expectedValue, null);
});

test("fencer page strip data follows both date and opponent filters", () => {
  const sessions = [
    makeSession({ id: "included", leftFencer: "Opponent", rightFencer: "Fencer", boutDate: "2026-10-15", tags: [makeTag("included", { side: "R", stripZone: "5" })] }),
    makeSession({ id: "earlier", leftFencer: "Fencer", rightFencer: "Opponent", boutDate: "2026-09-15", tags: [makeTag("earlier", { stripZone: "1" })] }),
    makeSession({ id: "other", leftFencer: "Fencer", rightFencer: "Other", boutDate: "2026-10-15", tags: [makeTag("other", { stripZone: "1" })] }),
  ];

  const viewModel = deriveFencerPageViewModel(sessions, "Fencer", {
    dateFrom: "2026-10-01", dateTo: "2026-10-31", selectedOpponents: ["Opponent"],
  });

  assert.deepEqual(viewModel.normalizedTags.map((tag) => [tag.id, tag.side, tag.stripZone]), [["included", "L", "1"]]);
  assert.deepEqual(deriveFencerPageViewModel(sessions, "Fencer", { dateFrom: "2027-01-01" }).normalizedTags, []);
});
