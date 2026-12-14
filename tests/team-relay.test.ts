import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import {
  getFencerRecordSummary,
  getSessionsForFencer,
  getSortedFencerBoutRows,
  normalizeTagsForFencer,
} from "@/lib/fencer-stats";
import { StorageEnvelopeSchema } from "@/lib/database-models";
import { computeBoutScore } from "@/lib/score";
import {
  exportSessionsToJson,
  exportSessionsToNormalizedCsvFiles,
} from "@/lib/session-export";
import { openDatabase } from "@/lib/server/db/connection";
import { boutsTable, teamMatchesTable } from "@/lib/server/db/schema";
import {
  applyRelaySubstitution,
  withTeamMatchVideo,
  assertValidRelayImport,
  buildRelayLegs,
  deriveRelayResults,
  getRelayContributions,
  getRelaySummary,
  RELAY_ORDER,
  TeamMatchDraftSchema,
  type TeamMatch,
} from "@/lib/team-relay";
import type { VideoSession } from "@/lib/types";

const match: TeamMatch = {
  id: "match",
  leftTeam: "Brazil",
  rightTeam: "Italy",
  leftRoster: ["A1", "A2", "A3"],
  rightRoster: ["B4", "B5", "B6"],
  notes: "Adjust distance",
  event: "Final",
  lastModified: 1,
};
function sessionsWithResults(
  boundaries: ({ left: number; right: number } | null)[],
): VideoSession[] {
  const results = deriveRelayResults(boundaries);
  return RELAY_ORDER.map(([left, right], index) => ({
    id: `leg-${index + 1}`,
    teamRelay: { matchId: match.id, leg: index + 1 },
    leftFencer: `A${left}`,
    rightFencer: `B${right}`,
    failureClassificationVersion: 2,
    lastModified: 1,
    tags: [],
    result: results[index],
  }));
}
const boundaries = [
  { left: 5, right: 3 },
  { left: 8, right: 6 },
  { left: 15, right: 10 },
  ...Array(6).fill(null),
];

test("relay legs inherit one match video, including replacements and removal", () => {
  const session = sessionsWithResults(Array(9).fill(null))[0];
  const original = {
    relativePath: "match.mp4",
    fileName: "match.mp4",
    mimeType: "video/mp4",
  };
  const replacement = {
    ...original,
    relativePath: "replacement.mp4",
    fileName: "replacement.mp4",
  };
  assert.equal(
    withTeamMatchVideo(session, original).videoRelativePath,
    "match.mp4",
  );
  const updated = withTeamMatchVideo(
    withTeamMatchVideo(session, original),
    replacement,
  );
  assert.equal(updated.videoRelativePath, "replacement.mp4");
  assert.equal(withTeamMatchVideo(updated).videoRelativePath, undefined);
  const exported = StorageEnvelopeSchema.parse(
    JSON.parse(
      exportSessionsToJson([session], [{ ...match, video: original }]),
    ),
  );
  assert.deepEqual(exported.teamMatches?.[0].video, original);
});
test("relay order covers each matchup once with three legs per fencer", () => {
  assert.equal(
    new Set(RELAY_ORDER.map(([left, right]) => `${left}-${right}`)).size,
    9,
  );
  for (const slot of [1, 2, 3, 4, 5, 6])
    assert.equal(
      RELAY_ORDER.filter((pair) => (pair as readonly number[]).includes(slot))
        .length,
      3,
    );
  assert.deepEqual(RELAY_ORDER[0], [3, 6]);
  assert.deepEqual(RELAY_ORDER[8], [3, 5]);
});
test("time-outs carry actual scores and catching up can exceed five local touches", () => {
  const sessions = sessionsWithResults(boundaries);
  assert.deepEqual(computeBoutScore(sessions[2]), { left: 7, right: 4 });
  assert.deepEqual(buildRelayLegs([...sessions].reverse())[2].start, {
    left: 8,
    right: 6,
  });
  assert.deepEqual(getRelaySummary({ match, sessions }).score, {
    left: 15,
    right: 10,
  });
  assert.deepEqual(
    getRelayContributions(sessions, "L").find((row) => row.name === "A2"),
    { name: "A2", legs: 1, scored: 7, conceded: 4, tags: 0 },
  );
});
test("a zero-touch completed leg remains recorded; pending legs do not enter individual history", () => {
  const sessions = sessionsWithResults([
    { left: 0, right: 0 },
    ...Array(8).fill(null),
  ]);
  assert.equal(getRelaySummary({ match, sessions }).recordedLegs, 1);
  assert.equal(getSessionsForFencer(sessions, "A3").length, 1);
  assert.equal(
    getSortedFencerBoutRows(getSessionsForFencer(sessions, "A3"), "A3")[0]
      .hasScore,
    true,
  );
  assert.equal(getSessionsForFencer(sessions, "A1").length, 0);
});
test("individual statistics count leg results and original tags once, without inherited team points", () => {
  const sessions = sessionsWithResults(boundaries);
  sessions[2].tags = [
    { id: "hit", seq: 1, side: "L", action: "A-P", createdAt: 1, comment: "" },
  ];
  const fencerSessions = getSessionsForFencer(sessions, "B4");
  const rows = getSortedFencerBoutRows(fencerSessions, "B4");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].fencerScore, 4);
  assert.equal(rows[0].opponentScore, 7);
  assert.equal(getFencerRecordSummary(fencerSessions, "B4").losses, 1);
  assert.equal(normalizeTagsForFencer(fencerSessions, "B4").length, 1);
  assert.equal(normalizeTagsForFencer(fencerSessions, "B4")[0].side, "R");
});
test("rejects decreasing scores, gaps, and impossible targets while allowing a penalty over target", () => {
  assert.throws(
    () =>
      deriveRelayResults([
        { left: 5, right: 3 },
        { left: 4, right: 4 },
        ...Array(7).fill(null),
      ]),
    /cannot decrease/,
  );
  assert.throws(
    () =>
      deriveRelayResults([
        null,
        { left: 10, right: 9 },
        ...Array(7).fill(null),
      ]),
    /earlier legs/,
  );
  assert.throws(
    () => deriveRelayResults([{ left: 7, right: 0 }, ...Array(8).fill(null)]),
    /cannot exceed/,
  );
  assert.deepEqual(
    deriveRelayResults([{ left: 6, right: 3 }, ...Array(8).fill(null)])[0],
    { left: 6, right: 3 },
  );
});
test("priority resolves a tied team match and does not invent an individual touch", () => {
  const sessions = sessionsWithResults(
    RELAY_ORDER.map((_, index) => ({
      left: (index + 1) * 4,
      right: (index + 1) * 4,
    })),
  );
  assert.equal(getRelaySummary({ match, sessions }).awaitingPriority, true);
  assert.equal(getRelaySummary({ match, sessions }).complete, false);
  const summary = getRelaySummary({
    match: { ...match, priorityWinner: "R" },
    sessions,
  });
  assert.equal(summary.complete, true);
  assert.equal(summary.winner, "R");
  assert.deepEqual(summary.score, { left: 36, right: 36 });
  assert.deepEqual(computeBoutScore(sessions[8]), { left: 4, right: 4 });
});
test("exports preserve match metadata, links and local results; invalid orphan imports are rejected", () => {
  const sessions = sessionsWithResults(boundaries);
  const imported = StorageEnvelopeSchema.parse(
    JSON.parse(exportSessionsToJson(sessions, [match])),
  );
  assert.deepEqual(imported.teamMatches, [match]);
  assert.deepEqual(imported.sessions[2].result, { left: 7, right: 4 });
  assert.doesNotThrow(() =>
    assertValidRelayImport(imported.sessions, imported.teamMatches!),
  );
  assert.throws(() => assertValidRelayImport(sessions, []), /metadata/);
  assert.throws(
    () => assertValidRelayImport(sessions.slice(1), [match]),
    /nine/,
  );
  const files = exportSessionsToNormalizedCsvFiles(sessions, [match]);
  assert.match(files["sessions.csv"], /team_match_id/);
  assert.match(files["team-matches.csv"], /Adjust distance/);
});
test("starting lineups reject duplicate fencers after name normalization", () => {
  assert.equal(
    TeamMatchDraftSchema.safeParse({
      ...match,
      leftRoster: ["A1", " a1 ", "A3"],
    }).success,
    false,
  );
});
test("relay migration preserves existing bouts and cascades match deletion through bouts and tags", async () => {
  const directory = mkdtempSync(path.join(tmpdir(), "fencing-relay-"));
  const connection = openDatabase(path.join(directory, "relay.sqlite"));
  try {
    await connection.ready;
    await connection.database
      .insert(boutsTable)
      .values({ id: "individual", lastModified: 1 });
    await connection.database.insert(teamMatchesTable).values({ ...match });
    await connection.database.insert(boutsTable).values({
      id: "relay",
      lastModified: 1,
      teamMatchId: match.id,
      relayLeg: 1,
      resultLeft: 5,
      resultRight: 3,
    });
    await connection.client.execute(
      "INSERT INTO tags (bout_id, id, position, created_at) VALUES ('relay', 'hit', 0, 1)",
    );
    await connection.client.execute(
      "DELETE FROM team_matches WHERE id = 'match'",
    );
    assert.deepEqual(
      (await connection.database.select().from(boutsTable)).map(
        (row) => row.id,
      ),
      ["individual"],
    );
    assert.equal(
      (await connection.client.execute("SELECT * FROM tags")).rows.length,
      0,
    );
  } finally {
    connection.client.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("a substitute takes a slot's later legs while past results stay with the starter", () => {
  const sessions = sessionsWithResults([
    { left: 5, right: 3 },
    ...Array(8).fill(null),
  ]);
  const updated = applyRelaySubstitution(
    { match, sessions },
    { slot: 3, fromLeg: 5, fencer: "Reserve" },
  );
  assert.equal(updated[0], sessions[0]);
  assert.equal(updated[4].leftFencer, "Reserve");
  assert.equal(updated[8].leftFencer, "Reserve");
  assert.equal(updated[3], sessions[3]);
  assert.equal(match.leftRoster[2], "A3");
  assert.equal(getSessionsForFencer(updated, "A3").length, 1);
  assert.equal(
    getFencerRecordSummary(getSessionsForFencer(updated, "A3"), "A3").wins,
    1,
  );
  updated[4] = { ...updated[4], result: { left: 2, right: 5 } };
  assert.equal(getSessionsForFencer(updated, "Reserve").length, 1);
  assert.equal(
    getFencerRecordSummary(getSessionsForFencer(updated, "Reserve"), "Reserve")
      .losses,
    1,
  );
});
test("substitution on the right preserves team orientation and affects only that slot", () => {
  const sessions = sessionsWithResults(Array(9).fill(null));
  const updated = applyRelaySubstitution(
    { match, sessions },
    { slot: 6, fromLeg: 4, fencer: "Reserve" },
  );
  assert.equal(updated[0].rightFencer, "B6");
  assert.equal(updated[3].rightFencer, "Reserve");
  assert.equal(updated[7].rightFencer, "Reserve");
  assert.equal(updated[4], sessions[4]);
});
test("substitution refuses to move existing analysis or recorded results, including later appearances", () => {
  for (const protectedLeg of [4, 8]) {
    for (const protection of ["result", "tag"]) {
      const sessions = sessionsWithResults(Array(9).fill(null));
      if (protection === "result")
        sessions[protectedLeg].result = { left: 0, right: 0 };
      else
        sessions[protectedLeg].tags = [
          { id: "note", comment: "analysis", createdAt: 1 },
        ];
      assert.throws(
        () =>
          applyRelaySubstitution(
            { match, sessions },
            { slot: 3, fromLeg: 5, fencer: "Reserve" },
          ),
        /tags or a recorded result/,
      );
      assert.equal(sessions[4].leftFencer, "A3");
    }
  }
});
test("substitutions reject another teammate or opponent and invalid slot/leg pairings", () => {
  const sessions = sessionsWithResults(Array(9).fill(null));
  for (const fencer of [" a1 ", "B6"])
    assert.throws(
      () =>
        applyRelaySubstitution(
          { match, sessions },
          { slot: 3, fromLeg: 5, fencer },
        ),
      /another lineup slot/,
    );
  assert.throws(
    () =>
      applyRelaySubstitution(
        { match, sessions },
        { slot: 3, fromLeg: 2, fencer: "Reserve" },
      ),
    /slot fences/,
  );
  const replaced = applyRelaySubstitution(
    { match, sessions },
    { slot: 1, fromLeg: 2, fencer: "Reserve" },
  );
  assert.throws(
    () =>
      applyRelaySubstitution(
        { match, sessions: replaced },
        { slot: 3, fromLeg: 5, fencer: "Reserve" },
      ),
    /another lineup slot/,
  );
});
test("JSON roundtrip retains the starter and substitute on their actual legs", () => {
  const sessions = sessionsWithResults(Array(9).fill(null));
  const updated = applyRelaySubstitution(
    { match, sessions },
    { slot: 3, fromLeg: 5, fencer: "Reserve" },
  );
  const imported = StorageEnvelopeSchema.parse(
    JSON.parse(exportSessionsToJson(updated, [match])),
  );
  assert.equal(imported.sessions[0].leftFencer, "A3");
  assert.equal(imported.sessions[4].leftFencer, "Reserve");
  assert.deepEqual(imported.teamMatches?.[0].leftRoster, match.leftRoster);
});
