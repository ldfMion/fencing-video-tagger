import { TeamMatchSchema, type TeamMatch } from "@/lib/team-relay";
import type { teamMatchesTable } from "@/lib/server/db/schema";

export function toMatchRow(
  match: TeamMatch,
): typeof teamMatchesTable.$inferInsert {
  return {
    ...match,
    video: match.video ?? null,
    boutDate: match.boutDate ?? null,
    priorityWinner: match.priorityWinner ?? null,
  };
}
export function fromMatchRow(
  row: typeof teamMatchesTable.$inferSelect,
): TeamMatch {
  return TeamMatchSchema.parse({
    ...row,
    video: row.video ?? undefined,
    boutDate: row.boutDate ?? undefined,
    priorityWinner: row.priorityWinner ?? undefined,
  });
}
