export const sessionsQueryKey = ["sessions"] as const;
export const sessionQueryKey = (id: string) =>
  [...sessionsQueryKey, "detail", id] as const;
export const teamMatchesQueryKey = ["team-matches"] as const;
export const teamMatchQueryKey = (id: string) =>
  [...teamMatchesQueryKey, id] as const;
export const fencerNamesQueryKey = ["fencer-names"] as const;
