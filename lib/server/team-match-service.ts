"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { createSessionRecord } from "@/lib/session-service";
import { getSessionRepository } from "@/lib/server/repositories/session-repository";
import {
  createTeamMatchRecord,
  deleteTeamMatchRecord,
  findTeamMatchRecord,
  listTeamMatchRecords,
  updateTeamMatchRecord,
} from "@/lib/server/repositories/team-match-repository";
import {
  applyRelaySubstitution,
  RelaySubstitutionSchema,
  TeamMatchVideoSchema,
  type TeamMatchVideo,
  withTeamMatchVideo,
  deriveRelayResults,
  RELAY_ORDER,
  TeamMatchDraftSchema,
  type TeamMatch,
  type TeamMatchDetail,
  type TeamMatchDraft,
} from "@/lib/team-relay";
import { BoutResultSchema } from "@/lib/types";

export async function listTeamMatches(): Promise<TeamMatch[]> {
  return listTeamMatchRecords();
}
export async function getTeamMatch(
  id: string,
): Promise<TeamMatchDetail | null> {
  const match = await findTeamMatchRecord(z.string().parse(id));
  if (!match) return null;
  const sessions = (await getSessionRepository().list(id)).sort(
    (a, b) => (a.teamRelay?.leg ?? 0) - (b.teamRelay?.leg ?? 0),
  );
  return { match, sessions };
}
export async function createTeamMatch(
  input: TeamMatchDraft,
  sharedVideo?: TeamMatchVideo,
): Promise<TeamMatchDetail> {
  const draft = TeamMatchDraftSchema.parse(input);
  const video = TeamMatchVideoSchema.optional().parse(sharedVideo);
  const match: TeamMatch = {
    ...draft,
    id: crypto.randomUUID(),
    video: video ? TeamMatchVideoSchema.parse(video) : undefined,
    notes: "",
    lastModified: Date.now(),
  };
  const sessions = RELAY_ORDER.map(([leftSlot, rightSlot], index) => {
    const metadata = {
      leftFencer: draft.leftRoster[leftSlot - 1],
      rightFencer: draft.rightRoster[rightSlot - 4],
      boutDate: draft.boutDate,
    };
    return {
      ...createSessionRecord(metadata),
      boutType: "team",
      teamRelay: { matchId: match.id, leg: index + 1 },
    };
  });
  await createTeamMatchRecord(match, sessions);
  revalidatePath("/");
  revalidatePath("/teams");
  return {
    match,
    sessions: sessions.map((session) =>
      withTeamMatchVideo(session, match.video),
    ),
  };
}
const SaveScoreSheetSchema = z.object({
  matchId: z.string(),
  lastModified: z.number(),
  boundaries: z.array(BoutResultSchema.nullable()).length(9),
  notes: z.string().max(20000),
  video: TeamMatchVideoSchema.nullable().optional(),
  priorityWinner: z.enum(["L", "R"]).optional(),
});
export async function saveTeamScoreSheet(
  input: z.infer<typeof SaveScoreSheetSchema>,
): Promise<TeamMatchDetail> {
  const parsed = SaveScoreSheetSchema.parse(input);
  const detail = await getTeamMatch(parsed.matchId);
  if (!detail || detail.sessions.length !== 9)
    throw new Error("The match must contain all nine relay bouts.");
  if (detail.match.lastModified !== parsed.lastModified)
    throw new Error("This match changed elsewhere. Reload before saving.");
  const results = deriveRelayResults(parsed.boundaries);
  const final = parsed.boundaries[8];
  if (parsed.priorityWinner && (!final || final.left !== final.right)) {
    throw new Error("A priority winner is only needed for a tied final score.");
  }
  const next = {
    ...detail.match,
    notes: parsed.notes,
    video:
      parsed.video === undefined
        ? detail.match.video
        : (parsed.video ?? undefined),
    priorityWinner: parsed.priorityWinner,
    lastModified: Math.max(Date.now(), detail.match.lastModified + 1),
  };
  await updateTeamMatchRecord(
    detail.match,
    next,
    detail.sessions,
    detail.sessions.map((session, index) => ({
      ...session,
      result: results[index],
    })),
  );
  revalidatePath("/");
  revalidatePath("/teams");
  revalidatePath(`/teams/${next.id}`);
  return (await getTeamMatch(next.id))!;
}
export async function deleteTeamMatch(id: string): Promise<void> {
  const matchId = z.string().parse(id);
  const detail = await getTeamMatch(matchId);
  await deleteTeamMatchRecord(matchId);
  revalidatePath(`/teams/${matchId}`);
  for (const session of detail?.sessions ?? [])
    revalidatePath(`/bouts/${session.id}`);
  revalidatePath("/");
  revalidatePath("/teams");
}

const SubstituteInputSchema = RelaySubstitutionSchema.extend({
  matchId: z.string(),
  lastModified: z.number(),
});
export async function substituteRelayFencer(
  input: z.infer<typeof SubstituteInputSchema>,
): Promise<TeamMatchDetail> {
  const parsed = SubstituteInputSchema.parse(input);
  const detail = await getTeamMatch(parsed.matchId);
  if (!detail) throw new Error("Match not found.");
  if (detail.match.lastModified !== parsed.lastModified)
    throw new Error(
      "This match changed elsewhere. Reload before substituting.",
    );
  const sessions = applyRelaySubstitution(detail, parsed);
  const next = {
    ...detail.match,
    lastModified: Math.max(Date.now(), detail.match.lastModified + 1),
  };
  await updateTeamMatchRecord(detail.match, next, detail.sessions, sessions);
  revalidatePath("/");
  revalidatePath("/teams");
  revalidatePath(`/teams/${next.id}`);
  for (const session of sessions) revalidatePath(`/bouts/${session.id}`);
  return (await getTeamMatch(next.id))!;
}
