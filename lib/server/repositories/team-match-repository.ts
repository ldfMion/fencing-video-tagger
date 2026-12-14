import "server-only";

import { eq } from "drizzle-orm";
import { databaseReady, db } from "@/lib/server/db/client";
import { boutsTable, teamMatchesTable } from "@/lib/server/db/schema";
import {
  insertTags,
  syncParticipants,
  toBoutRow,
} from "@/lib/server/repositories/bout-persistence";
import { type TeamMatch } from "@/lib/team-relay";
import {
  toMatchRow,
  fromMatchRow,
} from "@/lib/server/repositories/team-match-mapping";
import { updateTeamMatchInTransaction } from "@/lib/server/repositories/team-match-persistence";
import type { VideoSession } from "@/lib/types";

export async function listTeamMatchRecords(): Promise<TeamMatch[]> {
  await databaseReady;
  return (await db.select().from(teamMatchesTable)).map(fromMatchRow);
}
export async function findTeamMatchRecord(
  id: string,
): Promise<TeamMatch | null> {
  await databaseReady;
  const row = await db
    .select()
    .from(teamMatchesTable)
    .where(eq(teamMatchesTable.id, id))
    .get();
  return row ? fromMatchRow(row) : null;
}
export async function createTeamMatchRecord(
  match: TeamMatch,
  sessions: VideoSession[],
) {
  await databaseReady;
  await db.transaction(async (transaction) => {
    await transaction.insert(teamMatchesTable).values(toMatchRow(match));
    for (const session of sessions) {
      await transaction.insert(boutsTable).values(toBoutRow(session));
      await syncParticipants(transaction, session);
      await insertTags(transaction, session);
    }
  });
}
export async function updateTeamMatchRecord(
  previous: TeamMatch,
  next: TeamMatch,
  previousSessions: VideoSession[],
  sessions: VideoSession[],
) {
  await databaseReady;
  await db.transaction((transaction) =>
    updateTeamMatchInTransaction(
      transaction,
      previous,
      next,
      previousSessions,
      sessions,
    ),
  );
}
export async function deleteTeamMatchRecord(id: string) {
  await databaseReady;
  await db.transaction(async (transaction) => {
    await transaction.delete(boutsTable).where(eq(boutsTable.teamMatchId, id));
    await transaction
      .delete(teamMatchesTable)
      .where(eq(teamMatchesTable.id, id));
  });
}
