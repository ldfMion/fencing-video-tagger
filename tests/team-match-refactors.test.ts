import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { QueryClient } from "@tanstack/react-query";
import { eq } from "drizzle-orm";
import {
  fencerNamesQueryKey,
  sessionQueryKey,
  sessionsQueryKey,
  teamMatchQueryKey,
  teamMatchesQueryKey,
} from "@/lib/query-keys";
import {
  refreshTeamMatchCaches,
  syncTeamMatchSession,
} from "@/lib/team-match-cache";
import {
  buildScoreSheetRows,
  parseScoreSheetRows,
  previewRelayTouches,
  scoreSheetRowsEqual,
} from "@/lib/relay-score-sheet";
import {
  applyRelaySubstitution,
  RELAY_ORDER,
  type TeamMatch,
  type TeamMatchDetail,
} from "@/lib/team-relay";
import type { VideoSession } from "@/lib/types";
import { openDatabase } from "@/lib/server/db/connection";
import {
  boutsTable,
  boutParticipantsTable,
  fencersTable,
  teamMatchesTable,
  tagsTable,
} from "@/lib/server/db/schema";
import {
  insertTags,
  syncParticipants,
  toBoutRow,
} from "@/lib/server/repositories/bout-persistence";
import { toMatchRow } from "@/lib/server/repositories/team-match-mapping";
import { updateTeamMatchInTransaction } from "@/lib/server/repositories/team-match-persistence";

function fixture(): TeamMatchDetail {
  const match: TeamMatch = {
    id: "match",
    leftTeam: "A",
    rightTeam: "B",
    leftRoster: ["A1", "A2", "A3"],
    rightRoster: ["B4", "B5", "B6"],
    notes: "",
    event: "",
    lastModified: 1,
  };
  const sessions: VideoSession[] = RELAY_ORDER.map(([left, right], index) => ({
    id: `leg-${index + 1}`,
    teamRelay: { matchId: match.id, leg: index + 1 },
    leftFencer: `A${left}`,
    rightFencer: `B${right}`,
    failureClassificationVersion: 2,
    lastModified: 1,
    tags: [],
  }));
  sessions[0].result = { left: 5, right: 3 };
  sessions[0].tags = [
    {
      id: "hit",
      comment: "starter's touch",
      side: "L",
      action: "A-P",
      createdAt: 1,
    },
  ];
  return { match, sessions };
}

test("cache synchronization updates one relay leg without overwriting match metadata or other matches", async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity } },
  });
  try {
    const detail = fixture();
    client.setQueryData(teamMatchQueryKey("match"), detail);
    client.setQueryData(teamMatchQueryKey("other"), { untouched: true });
    const changed = { ...detail.sessions[0], tags: [] };
    syncTeamMatchSession(client, changed);
    const cached = client.getQueryData<TeamMatchDetail>(
      teamMatchQueryKey("match"),
    )!;
    assert.equal(cached.match, detail.match);
    assert.deepEqual(cached.sessions[0], changed);
    assert.equal(cached.sessions[1], detail.sessions[1]);
    assert.deepEqual(client.getQueryData(teamMatchQueryKey("other")), {
      untouched: true,
    });
    syncTeamMatchSession(client, {
      ...changed,
      teamRelay: { matchId: "uncached", leg: 1 },
    });
    assert.equal(
      client.getQueryState(teamMatchQueryKey("uncached")),
      undefined,
    );
    for (const key of [
      sessionsQueryKey,
      sessionQueryKey("leg-1"),
      teamMatchesQueryKey,
      fencerNamesQueryKey,
    ])
      client.setQueryData(key, []);
    await refreshTeamMatchCaches(client, detail);
    assert.deepEqual(client.getQueryData(teamMatchQueryKey("match")), detail);
    for (const key of [
      sessionsQueryKey,
      sessionQueryKey("leg-1"),
      teamMatchesQueryKey,
      fencerNamesQueryKey,
    ])
      assert.equal(client.getQueryState(key)?.isInvalidated, true);
    assert.equal(
      client.getQueryState(teamMatchQueryKey("match"))?.isInvalidated,
      false,
    );
  } finally {
    client.clear();
  }
});

test("score sheet conversion preserves completed zero-touch legs and handles partial inputs", () => {
  const detail = fixture();
  detail.sessions[1].result = { left: 0, right: 0 };
  const rows = buildScoreSheetRows(detail.sessions);
  assert.deepEqual(rows[1], { left: "5", right: "3" });
  assert.deepEqual(previewRelayTouches(rows[1], rows[0]), {
    left: 0,
    right: 0,
  });
  assert.equal(previewRelayTouches(rows[2], rows[1]), null);
  assert.deepEqual(parseScoreSheetRows(rows).slice(0, 3), [
    { left: 5, right: 3 },
    { left: 5, right: 3 },
    null,
  ]);
  assert.equal(
    scoreSheetRowsEqual(rows, buildScoreSheetRows(detail.sessions)),
    true,
  );
  assert.equal(scoreSheetRowsEqual(rows, rows.slice(1)), false);
  assert.throws(
    () => parseScoreSheetRows([{ left: "5", right: "" }, ...rows.slice(1)]),
    /both team scores/,
  );
});

async function withDatabase(
  run: (
    connection: ReturnType<typeof openDatabase>,
    detail: TeamMatchDetail,
  ) => Promise<void>,
) {
  const directory = mkdtempSync(path.join(tmpdir(), "relay-refactor-"));
  const connection = openDatabase(path.join(directory, "test.sqlite"));
  try {
    await connection.ready;
    const detail = fixture();
    await connection.database.transaction(async (transaction) => {
      await transaction
        .insert(teamMatchesTable)
        .values(toMatchRow(detail.match));
      for (const session of [
        ...detail.sessions,
        {
          ...detail.sessions[1],
          id: "individual",
          teamRelay: undefined,
          leftFencer: "Reserve",
        },
      ]) {
        await transaction.insert(boutsTable).values(toBoutRow(session));
        await syncParticipants(transaction, session);
        await insertTags(transaction, session);
      }
    });
    await run(connection, detail);
  } finally {
    connection.client.close();
    rmSync(directory, { recursive: true, force: true });
  }
}

test("shared persistence updates actual participant relations and reuses an existing substitute identity", async () => {
  await withDatabase(async ({ database }, detail) => {
    const sessions = applyRelaySubstitution(detail, {
      slot: 3,
      fromLeg: 5,
      fencer: "Reserve",
    });
    await database.transaction((transaction) =>
      updateTeamMatchInTransaction(
        transaction,
        detail.match,
        { ...detail.match, lastModified: 2 },
        detail.sessions,
        sessions,
      ),
    );
    const participants = await database.select().from(boutParticipantsTable);
    assert.equal(
      participants.find((row) => row.boutId === "leg-1" && row.side === "L")
        ?.displayNameSnapshot,
      "A3",
    );
    assert.equal(
      participants.find((row) => row.boutId === "leg-5" && row.side === "L")
        ?.displayNameSnapshot,
      "Reserve",
    );
    assert.equal(
      participants.find((row) => row.boutId === "leg-9" && row.side === "L")
        ?.fencerId,
      participants.find(
        (row) => row.boutId === "individual" && row.side === "L",
      )?.fencerId,
    );
    assert.equal(
      (
        await database
          .select()
          .from(fencersTable)
          .where(eq(fencersTable.normalizedName, "reserve"))
      ).length,
      1,
    );
    assert.equal((await database.select().from(tagsTable)).length, 1);
  });
});

test("a late bout conflict rolls back the match version and all earlier participant updates", async () => {
  await withDatabase(async ({ database }, detail) => {
    await database
      .update(boutsTable)
      .set({ lastModified: 2 })
      .where(eq(boutsTable.id, "leg-9"));
    const sessions = applyRelaySubstitution(detail, {
      slot: 3,
      fromLeg: 5,
      fencer: "Reserve",
    });
    await assert.rejects(
      database.transaction((transaction) =>
        updateTeamMatchInTransaction(
          transaction,
          detail.match,
          { ...detail.match, lastModified: 2 },
          detail.sessions,
          sessions,
        ),
      ),
      /changed/,
    );
    const match = await database.select().from(teamMatchesTable).get();
    assert.equal(match?.lastModified, 1);
    const leg5 = await database
      .select()
      .from(boutsTable)
      .where(eq(boutsTable.id, "leg-5"))
      .get();
    assert.equal(leg5?.leftFencer, "A3");
    assert.equal(leg5?.lastModified, 1);
    const participant = await database
      .select()
      .from(boutParticipantsTable)
      .where(eq(boutParticipantsTable.boutId, "leg-5"));
    assert.equal(
      participant.find((row) => row.side === "L")?.displayNameSnapshot,
      "A3",
    );
  });
});
