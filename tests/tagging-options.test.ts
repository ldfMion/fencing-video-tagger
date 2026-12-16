import assert from "node:assert/strict";
import test from "node:test";
import { inferMatchPeriod } from "@/lib/match-clock";
import { assertTaggingOptionsAreMutable, getMissingTagExtras } from "@/lib/tagging";
import type { Tag } from "@/lib/types";

function tag(id: string, timestamp: number, fields: Partial<Tag> = {}): Tag {
  return { id, timestamp, createdAt: 0, comment: "", side: "L", action: "A,R", ...fields };
}

const taggedBout = { tags: [tag("a", 10)] };

test("extras can be added to a bout that already has tags", () => {
  assert.doesNotThrow(() =>
    assertTaggingOptionsAreMutable(taggedBout, { matchClockEnabled: true, stripZoneEnabled: true }),
  );
});

test("extras cannot be removed once a bout has tags", () => {
  const bout = { ...taggedBout, taggingOptions: { matchClockEnabled: true, stripZoneEnabled: false } };
  assert.throws(() => assertTaggingOptionsAreMutable(bout, undefined), /not removed/);
  assert.throws(() => assertTaggingOptionsAreMutable(bout, { stripZoneEnabled: true }), /not removed/);
  assert.doesNotThrow(() =>
    assertTaggingOptionsAreMutable(bout, { matchClockEnabled: true, stripZoneEnabled: true }),
  );
  assert.doesNotThrow(() => assertTaggingOptionsAreMutable({ ...bout, tags: [] }, undefined));
});

test("flags scoring tags that lack enabled extras, ignoring comment-only notes", () => {
  const options = { matchClockEnabled: true, stripZoneEnabled: true };
  assert.deepEqual(getMissingTagExtras(options, tag("a", 1)), { matchClock: true, stripZone: true });
  assert.deepEqual(getMissingTagExtras(options, tag("a", 1, { matchPeriod: "1", matchClock: "2:10" })), {
    matchClock: false,
    stripZone: true,
  });
  assert.equal(
    getMissingTagExtras(options, tag("a", 1, { matchPeriod: "1", matchClock: "2:10", stripZone: "3" })),
    null,
  );
  assert.equal(getMissingTagExtras(options, tag("a", 1, { side: undefined, comment: "note" })), null);
  assert.equal(getMissingTagExtras(undefined, tag("a", 1)), null);
});

test("backfilled tags default to the period of the nearest earlier timed tag", () => {
  const tags = [tag("p1", 10, { matchPeriod: "1", matchClock: "1:00" }), tag("p2", 200, { matchPeriod: "2", matchClock: "2:30" })];
  assert.equal(inferMatchPeriod(tags, tag("between", 100)), "1");
  assert.equal(inferMatchPeriod(tags, tag("after", 300)), "2");
  assert.equal(inferMatchPeriod(tags, tag("before", 1)), undefined);
  assert.equal(inferMatchPeriod(tags, tag("own", 300, { matchPeriod: "3" })), "3");
});
