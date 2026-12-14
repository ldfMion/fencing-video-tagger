"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { listSearchFencers } from "@/lib/server/comment-search-service";
import {
  createTeamMatch,
  deleteTeamMatch,
  getTeamMatch,
  listTeamMatches,
  saveTeamScoreSheet,
  substituteRelayFencer,
} from "@/lib/server/team-match-service";
import {
  fencerNamesQueryKey,
  teamMatchesQueryKey,
  teamMatchQueryKey,
} from "@/lib/query-keys";
import { refreshTeamMatchCaches } from "@/lib/team-match-cache";
import type { TeamMatch, TeamMatchDetail } from "@/lib/team-relay";

export function useFencerNamesQuery(initialData?: string[], enabled = true) {
  return useQuery({
    queryKey: fencerNamesQueryKey,
    queryFn: listSearchFencers,
    initialData,
    enabled,
    staleTime: 0,
  });
}
export function useTeamMatchesQuery(initialData?: TeamMatch[]) {
  return useQuery({
    queryKey: teamMatchesQueryKey,
    queryFn: listTeamMatches,
    initialData,
  });
}
export function useTeamMatchQuery(initialData: TeamMatchDetail) {
  return useQuery({
    queryKey: teamMatchQueryKey(initialData.match.id),
    queryFn: async () => {
      const detail = await getTeamMatch(initialData.match.id);
      if (!detail) throw new Error("Team match not found.");
      return detail;
    },
    initialData,
  });
}
function useTeamMatchMutation<T>(
  mutationFn: (input: T) => Promise<TeamMatchDetail>,
) {
  const client = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: (detail) => refreshTeamMatchCaches(client, detail),
  });
}
export function useCreateTeamMatch() {
  return useTeamMatchMutation(
    (input: {
      draft: Parameters<typeof createTeamMatch>[0];
      video?: Parameters<typeof createTeamMatch>[1];
    }) => createTeamMatch(input.draft, input.video),
  );
}
export function useSaveTeamScoreSheet() {
  return useTeamMatchMutation(saveTeamScoreSheet);
}
export function useSubstituteRelayFencer() {
  return useTeamMatchMutation(substituteRelayFencer);
}
export function useDeleteTeamMatch() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: deleteTeamMatch,
    onSuccess: async (_, id) => {
      client.removeQueries({ queryKey: teamMatchQueryKey(id), exact: true });
      await refreshTeamMatchCaches(client);
    },
  });
}
