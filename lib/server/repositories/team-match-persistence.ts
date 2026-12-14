import { and, eq } from "drizzle-orm";
import { teamMatchesTable } from "@/lib/server/db/schema";
import {
  updateBoutMetadata,
  type Transaction,
} from "@/lib/server/repositories/bout-persistence";
import { toMatchRow } from "@/lib/server/repositories/team-match-mapping";
import { withTeamMatchVideo, type TeamMatch } from "@/lib/team-relay";
import type { VideoSession } from "@/lib/types";

export async function updateTeamMatchInTransaction(
  transaction: Transaction,
  previous: TeamMatch,
  next: TeamMatch,
  previousSessions: VideoSession[],
  sessions: VideoSession[],
) {
  const updated = await transaction
    .update(teamMatchesTable)
    .set(toMatchRow(next))
    .where(
      and(
        eq(teamMatchesTable.id, previous.id),
        eq(teamMatchesTable.lastModified, previous.lastModified),
      ),
    );
  if (!updated.rowsAffected)
    throw new Error("This match changed elsewhere. Reload before saving.");
  const previousById = new Map(
    previousSessions.map((session) => [session.id, session]),
  );
  for (const session of sessions) {
    const before = previousById.get(session.id);
    if (!before) throw new Error("Relay bout not found in the previous match.");
    const after = {
      ...withTeamMatchVideo(session, next.video),
      lastModified: Math.max(Date.now(), session.lastModified + 1),
    };
    await updateBoutMetadata(
      transaction,
      withTeamMatchVideo(before, previous.video),
      after,
    );
  }
}
