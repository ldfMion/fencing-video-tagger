import { VideoLibraryItemSchema } from "@/lib/video-library";
import { z } from "zod";
import { computeBoutScore, subtractRelayScores } from "@/lib/score";
import { normalizeFencerName } from "@/lib/fencer-name";
import type { Side, VideoSession } from "@/lib/types";

// Keep team A on the left even when the printed sheet reverses a pairing.
export const RELAY_ORDER = [
  [3, 6],
  [1, 5],
  [2, 4],
  [1, 6],
  [3, 4],
  [2, 5],
  [1, 4],
  [2, 6],
  [3, 5],
] as const;
const NameSchema = z.string().trim().min(1).max(120);
const RosterSchema = z.tuple([NameSchema, NameSchema, NameSchema]);
export const TeamMatchDraftSchema = z
  .object({
    leftTeam: NameSchema,
    rightTeam: NameSchema,
    leftRoster: RosterSchema,
    rightRoster: RosterSchema,
    boutDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
    event: z.string().trim().max(300).default(""),
  })
  .superRefine((match, context) => {
    const names = [...match.leftRoster, ...match.rightRoster].map(
      normalizeFencerName,
    );
    if (new Set(names).size !== 6) {
      context.addIssue({
        code: "custom",
        message: "Each starting slot must have a different fencer.",
        path: ["leftRoster"],
      });
    }
  });
export const TeamMatchVideoSchema = VideoLibraryItemSchema.pick({
  relativePath: true,
  fileName: true,
  mimeType: true,
});
export type TeamMatchVideo = z.infer<typeof TeamMatchVideoSchema>;

export function withTeamMatchVideo(
  session: VideoSession,
  video?: TeamMatchVideo,
): VideoSession {
  return {
    ...session,
    fileName: video?.fileName,
    videoRelativePath: video?.relativePath,
    videoMimeType: video?.mimeType,
    videoSourceType: video ? "library" : undefined,
  };
}

export const TeamMatchSchema = TeamMatchDraftSchema.safeExtend({
  id: z.string().min(1),
  video: TeamMatchVideoSchema.optional(),
  notes: z.string().max(20000),
  priorityWinner: z.enum(["L", "R"]).optional(),
  lastModified: z.number(),
});
export type TeamMatch = z.infer<typeof TeamMatchSchema>;
export type TeamMatchDraft = z.input<typeof TeamMatchDraftSchema>;
export interface TeamMatchDetail {
  match: TeamMatch;
  sessions: VideoSession[];
}
export interface RelayLegSummary {
  session: VideoSession;
  leg: number;
  start: { left: number; right: number };
  end: { left: number; right: number };
  touches: { left: number; right: number };
  recorded: boolean;
}

export function buildRelayLegs(sessions: VideoSession[]): RelayLegSummary[] {
  let cumulative = { left: 0, right: 0 };
  return [...sessions]
    .sort((a, b) => (a.teamRelay?.leg ?? 0) - (b.teamRelay?.leg ?? 0))
    .map((session) => {
      const start = cumulative;
      const touches = computeBoutScore(session);
      cumulative = {
        left: start.left + touches.left,
        right: start.right + touches.right,
      };
      const leg = session.teamRelay?.leg ?? 1;
      return {
        session,
        leg,
        start,
        end: cumulative,
        touches,
        recorded: Boolean(session.result),
      };
    });
}

export function getRelaySummary(detail: TeamMatchDetail) {
  const legs = buildRelayLegs(detail.sessions);
  const score = legs.at(-1)?.end ?? { left: 0, right: 0 };
  const allRecorded = legs.length === 9 && legs.every((leg) => leg.recorded);
  const awaitingPriority =
    allRecorded && score.left === score.right && !detail.match.priorityWinner;
  const complete = allRecorded && !awaitingPriority;
  const winner: Side | undefined = complete
    ? score.left > score.right
      ? "L"
      : score.right > score.left
        ? "R"
        : detail.match.priorityWinner
    : undefined;
  return {
    legs,
    score,
    complete,
    awaitingPriority,
    winner,
    recordedLegs: legs.filter((leg) => leg.recorded).length,
  };
}

/** Convert sheet boundaries into local results, retaining zero-touch timed-out legs. */
export function deriveRelayResults(
  boundaries: ({ left: number; right: number } | null)[],
) {
  if (boundaries.length !== 9)
    throw new Error("A relay score sheet needs nine legs.");
  let previous = { left: 0, right: 0 };
  let foundPending = false;
  return boundaries.map((boundary, index) => {
    if (!boundary) {
      foundPending = true;
      return undefined;
    }
    if (foundPending) throw new Error("Record earlier legs before later legs.");
    for (const side of ["left", "right"] as const) {
      const value = boundary[side];
      if (
        !Number.isInteger(value) ||
        value < previous[side] ||
        value > getRelayScoreLimit(index + 1)
      ) {
        throw new Error(
          `Leg ${index + 1}: scores must be whole numbers, cannot decrease, and cannot exceed the target plus one penalty touch.`,
        );
      }
    }
    const result = subtractRelayScores(boundary, previous);
    previous = boundary;
    return result;
  });
}

export function getRelayContributions(sessions: VideoSession[], side: Side) {
  const contributions = new Map<
    string,
    {
      name: string;
      legs: number;
      scored: number;
      conceded: number;
      tags: number;
    }
  >();
  for (const session of sessions) {
    const name =
      (side === "L" ? session.leftFencer : session.rightFencer) ?? "Unknown";
    const key = normalizeFencerName(name);
    const row = contributions.get(key) ?? {
      name,
      legs: 0,
      scored: 0,
      conceded: 0,
      tags: 0,
    };
    const score = computeBoutScore(session);
    row.legs += session.result ? 1 : 0;
    row.scored += side === "L" ? score.left : score.right;
    row.conceded += side === "L" ? score.right : score.left;
    row.tags += session.tags.length;
    contributions.set(key, row);
  }
  return [...contributions.values()];
}

export function assertValidRelayImport(
  sessions: VideoSession[],
  matches: TeamMatch[],
) {
  const matchesById = new Map(matches.map((match) => [match.id, match]));
  const groups = new Map<string, VideoSession[]>();
  for (const session of sessions) {
    if (!session.teamRelay) continue;
    if (!matchesById.has(session.teamRelay.matchId))
      throw new Error("Relay imports must include their team match metadata.");
    const group = groups.get(session.teamRelay.matchId) ?? [];
    group.push(session);
    groups.set(session.teamRelay.matchId, group);
  }
  for (const match of matches) {
    const group = groups.get(match.id) ?? [];
    const legs = buildRelayLegs(group);
    if (legs.length !== 9 || legs.some((leg, index) => leg.leg !== index + 1)) {
      throw new Error(
        "Each imported team match must contain exactly the nine different relay legs.",
      );
    }
    deriveRelayResults(legs.map((leg) => (leg.recorded ? leg.end : null)));
    const final = legs[8];
    if (
      match.priorityWinner &&
      (!legs.every((leg) => leg.recorded) || final.end.left !== final.end.right)
    ) {
      throw new Error(
        "A priority winner requires a tied, fully recorded score sheet.",
      );
    }
  }
}

export const RelaySubstitutionSchema = z.object({
  slot: z.number().int().min(1).max(6),
  fromLeg: z.number().int().min(1).max(9),
  fencer: NameSchema,
});
export type RelaySubstitution = z.infer<typeof RelaySubstitutionSchema>;

/** A lineup change affects only future appearances of one slot, never existing analysis. */
export function applyRelaySubstitution(
  detail: TeamMatchDetail,
  input: RelaySubstitution,
): VideoSession[] {
  const { slot, fromLeg, fencer } = RelaySubstitutionSchema.parse(input);
  const sideIndex = slot <= 3 ? 0 : 1;
  if (
    detail.sessions.length !== 9 ||
    new Set(detail.sessions.map((session) => session.teamRelay?.leg)).size !== 9
  )
    throw new Error("The match must contain all nine legs.");
  const startingPair = RELAY_ORDER[fromLeg - 1];
  if (startingPair[sideIndex] !== slot)
    throw new Error("Choose a leg in which this slot fences.");
  const identity = normalizeFencerName(fencer);
  const originalNames = [
    ...detail.match.leftRoster,
    ...detail.match.rightRoster,
  ];
  if (
    originalNames.some(
      (name, index) =>
        index + 1 !== slot && normalizeFencerName(name) === identity,
    )
  ) {
    throw new Error("That fencer belongs to another lineup slot.");
  }
  for (const session of detail.sessions) {
    const leg = session.teamRelay?.leg;
    if (!leg || session.teamRelay?.matchId !== detail.match.id)
      throw new Error("Invalid relay leg.");
    const pair = RELAY_ORDER[leg - 1];
    if (
      (pair[0] !== slot &&
        normalizeFencerName(session.leftFencer ?? "") === identity) ||
      (pair[1] !== slot &&
        normalizeFencerName(session.rightFencer ?? "") === identity)
    ) {
      throw new Error("That fencer belongs to another lineup slot.");
    }
  }
  return detail.sessions.map((session) => {
    const leg = session.teamRelay!.leg;
    if (leg < fromLeg || RELAY_ORDER[leg - 1][sideIndex] !== slot)
      return session;
    if (session.tags.length || session.result)
      throw new Error(
        "A substitution cannot change a leg with tags or a recorded result.",
      );
    return {
      ...session,
      [sideIndex === 0 ? "leftFencer" : "rightFencer"]: fencer,
    };
  });
}

export function getRelayScoreLimit(leg: number) { return leg * 5 + 1; }
