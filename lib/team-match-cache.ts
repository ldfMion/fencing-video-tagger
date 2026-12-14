import type { QueryClient } from "@tanstack/react-query";
import {
  fencerNamesQueryKey,
  sessionsQueryKey,
  teamMatchesQueryKey,
  teamMatchQueryKey,
} from "@/lib/query-keys";
import type { TeamMatchDetail } from "@/lib/team-relay";
import type { VideoSession } from "@/lib/types";

export function syncTeamMatchSession(
  client: QueryClient,
  session: VideoSession,
) {
  if (!session.teamRelay) return;
  client.setQueryData<TeamMatchDetail>(
    teamMatchQueryKey(session.teamRelay.matchId),
    (previous) =>
      previous
        ? {
            ...previous,
            sessions: previous.sessions.map((current) =>
              current.id === session.id ? session : current,
            ),
          }
        : undefined,
  );
}
export async function refreshTeamMatchCaches(
  client: QueryClient,
  detail?: TeamMatchDetail,
) {
  if (detail) client.setQueryData(teamMatchQueryKey(detail.match.id), detail);
  await Promise.all([
    client.invalidateQueries({ queryKey: sessionsQueryKey }),
    client.invalidateQueries({ queryKey: teamMatchesQueryKey, exact: true }),
    client.invalidateQueries({ queryKey: fencerNamesQueryKey }),
  ]);
}
