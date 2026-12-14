"use server";

import { assertValidRelayImport, TeamMatchSchema } from "@/lib/team-relay";
import { VideoLibraryItemSchema } from "@/lib/video-library";
import { z } from "zod";
import {
  applySessionUpdates,
  createSessionRecord,
  computeNextTagSequence,
  createSessionRecordWithLibraryVideo,
  createSessionRecordWithTemporaryVideo,
  createTagRecord,
  type ServerSessionVideoSelection,
} from "@/lib/session-service";
import {
  assertTagMetadataMatchesSession,
  assertTaggingOptionsAreMutable,
} from "@/lib/tagging";
import { getSessionRepository } from "@/lib/server/repositories/session-repository";
import {
  TagContentFieldsSchema,
  TagContentSchema,
  TaggingOptionsSchema,
  type VideoSession,
  VideoSessionSchema,
  VideoSourceTypeSchema,
} from "@/lib/types";

const ServerSessionVideoSelectionSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("none"),
  }),
  z.object({
    kind: z.literal("library"),
    video: VideoLibraryItemSchema,
  }),
  z.object({
    kind: z.literal("temporary"),
    fileName: z.string(),
    fileLastModified: z.number().optional(),
  }),
]);

const SessionDraftParamsSchema = z.object({
  leftFencer: z.string().optional(),
  rightFencer: z.string().optional(),
  boutDate: z.string().optional(),
  externalSource: z.string().optional(),
  taggingOptions: TaggingOptionsSchema.optional(),
});

const UpdateSessionParamsSchema = z.object({
  fileName: z.string().nullable().optional(),
  videoRelativePath: z.string().nullable().optional(),
  videoMimeType: z.string().nullable().optional(),
  videoSourceType: VideoSourceTypeSchema.nullable().optional(),
  leftFencer: z.string().nullable().optional(),
  rightFencer: z.string().nullable().optional(),
  boutDate: z.string().nullable().optional(),
  externalSource: z.string().nullable().optional(),
  taggingOptions: TaggingOptionsSchema.nullable().optional(),
});

const AddTagParamsSchema = TagContentSchema;

const CreateSessionInputSchema = z.object({
  sessionId: z.string().optional(),
  params: SessionDraftParamsSchema.default({}),
  videoSelection: ServerSessionVideoSelectionSchema.default({ kind: "none" }),
});

const UpdateSessionInputSchema = z.object({
  sessionId: z.string(),
  updates: UpdateSessionParamsSchema,
});

const DeleteSessionInputSchema = z.object({
  sessionId: z.string(),
});

const AddTagInputSchema = z.object({
  sessionId: z.string(),
  tagId: z.string().optional(),
  createdAt: z.number().optional(),
  params: AddTagParamsSchema,
});

const UpdateTagInputSchema = z.object({
  sessionId: z.string(),
  tagId: z.string(),
  updates: TagContentFieldsSchema.partial(),
});

const DeleteTagInputSchema = z.object({
  sessionId: z.string(),
  tagId: z.string(),
});

const ImportSessionsInputSchema = z.object({
  sessions: z.array(VideoSessionSchema),
  teamMatches: z.array(TeamMatchSchema).optional(),
});

export type CreateSessionInput = z.infer<typeof CreateSessionInputSchema>;
export type UpdateSessionInput = z.infer<typeof UpdateSessionInputSchema>;
export type DeleteSessionInput = z.infer<typeof DeleteSessionInputSchema>;
export type AddTagInput = z.infer<typeof AddTagInputSchema>;
export type UpdateTagInput = z.infer<typeof UpdateTagInputSchema>;
export type DeleteTagInput = z.infer<typeof DeleteTagInputSchema>;
export type ImportSessionsInput = z.infer<typeof ImportSessionsInputSchema>;

export async function listSessions(): Promise<VideoSession[]> {
  return getSessionRepository().list();
}

export async function getSessionById(
  sessionId: string,
): Promise<VideoSession | null> {
  return getSessionRepository().findById(z.string().parse(sessionId));
}

export async function getSessionVideoAttachment(sessionId: string) {
  return getSessionRepository().findVideoAttachment(z.string().parse(sessionId));
}

export async function createSession(
  input: CreateSessionInput,
): Promise<VideoSession> {
  const parsedInput = CreateSessionInputSchema.parse(input);
  const session = createSessionFromInput(parsedInput);
  return getSessionRepository().create(session);
}

export async function updateSession(
  input: UpdateSessionInput,
): Promise<VideoSession> {
  const parsedInput = UpdateSessionInputSchema.parse(input);
  const repository = getSessionRepository();
  const previousSession = await requireSession(parsedInput.sessionId);
  if (previousSession.teamRelay && ["leftFencer", "rightFencer"].some((field) => {
    const key = field as "leftFencer" | "rightFencer";
    return parsedInput.updates[key] !== undefined && parsedInput.updates[key] !== previousSession[key];
  })) throw new Error("Use substitutions on the team match to change relay fencers.");
  const videoFields = ["fileName", "videoRelativePath", "videoMimeType", "videoSourceType"] as const;
  const changesVideo = videoFields.some((field) =>
    parsedInput.updates[field] !== undefined &&
    (parsedInput.updates[field] ?? undefined) !== previousSession[field],
  );
  if (previousSession.teamRelay && changesVideo) {
    throw new Error("Manage the video from the team match.");
  }
  const nextSession = applySessionUpdates(
    previousSession,
    parsedInput.updates,
    getNextLastModified(previousSession),
  );

  assertTaggingOptionsAreMutable(previousSession, nextSession.taggingOptions);

  return repository.update(previousSession, nextSession);
}

export async function deleteSession(
  input: DeleteSessionInput,
): Promise<{ sessionId: string }> {
  const parsedInput = DeleteSessionInputSchema.parse(input);
  const session = await requireSession(parsedInput.sessionId);
  if (session.teamRelay) throw new Error("Delete relay bouts together from the team match.");
  const deleted = await getSessionRepository().delete(parsedInput.sessionId);

  if (!deleted) {
    throw new Error(`Session ${parsedInput.sessionId} was not found`);
  }

  return {
    sessionId: parsedInput.sessionId,
  };
}

export async function addTag(input: AddTagInput): Promise<VideoSession> {
  const parsedInput = AddTagInputSchema.parse(input);
  const repository = getSessionRepository();
  const session = await requireSession(parsedInput.sessionId);
  const nextTag = createTagRecord(parsedInput.params, session, {
    tagId: parsedInput.tagId,
    createdAt: parsedInput.createdAt,
    seq: computeNextTagSequence(session),
  });
  const nextSession = {
    ...session,
    tags: [...session.tags, nextTag],
    lastModified: getNextLastModified(session),
  };
  return repository.createTag(session, nextSession, nextTag);
}

export async function updateTag(input: UpdateTagInput): Promise<VideoSession> {
  const parsedInput = UpdateTagInputSchema.parse(input);
  const repository = getSessionRepository();
  const session = await requireSession(parsedInput.sessionId);
  const previousTag = session.tags.find((tag) => tag.id === parsedInput.tagId);
  if (!previousTag) {
    throw new Error(
      `Tag ${parsedInput.tagId} was not found in session ${parsedInput.sessionId}`,
    );
  }

  const nextTag = { ...previousTag, ...parsedInput.updates };
  assertTagMetadataMatchesSession(session, nextTag);
  const nextSession = {
    ...session,
    tags: session.tags.map((tag) => tag.id === nextTag.id ? nextTag : tag),
    lastModified: getNextLastModified(session),
  };
  return repository.updateTag(session, nextSession, nextTag);
}

export async function deleteTag(input: DeleteTagInput): Promise<VideoSession> {
  const parsedInput = DeleteTagInputSchema.parse(input);
  const repository = getSessionRepository();
  const session = await requireSession(parsedInput.sessionId);
  const nextTags = session.tags.filter((tag) => tag.id !== parsedInput.tagId);
  if (nextTags.length === session.tags.length) {
    throw new Error(
      `Tag ${parsedInput.tagId} was not found in session ${parsedInput.sessionId}`,
    );
  }
  const nextSession = {
    ...session,
    tags: nextTags,
    lastModified: getNextLastModified(session),
  };
  return repository.deleteTag(session, nextSession, parsedInput.tagId);
}

export async function importSessions(
  input: ImportSessionsInput,
): Promise<{ imported: number; skipped: number }> {
  const parsedInput = ImportSessionsInputSchema.parse(input);
  const matches = parsedInput.teamMatches?.map((match) => {
    if (match.video) return match;
    const legacyVideo = parsedInput.sessions.find((session) => session.teamRelay?.matchId === match.id && session.videoRelativePath);
    return legacyVideo?.videoRelativePath ? { ...match, video: { relativePath: legacyVideo.videoRelativePath, fileName: legacyVideo.fileName ?? legacyVideo.videoRelativePath, mimeType: legacyVideo.videoMimeType ?? "application/octet-stream" } } : match;
  });
  assertValidRelayImport(parsedInput.sessions, matches ?? []);
  return getSessionRepository().import(parsedInput.sessions, matches);
}

async function requireSession(sessionId: string): Promise<VideoSession> {
  const session = await getSessionRepository().findById(sessionId);
  if (!session) {
    throw new Error(`Session ${sessionId} was not found`);
  }
  return session;
}

function getNextLastModified(session: VideoSession): number {
  return Math.max(Date.now(), session.lastModified + 1);
}

function createSessionFromInput(input: {
  sessionId?: string;
  params: z.infer<typeof SessionDraftParamsSchema>;
  videoSelection: ServerSessionVideoSelection;
}): VideoSession {
  switch (input.videoSelection.kind) {
    case "library":
      return createSessionRecordWithLibraryVideo(input.videoSelection.video, input.params, {
        sessionId: input.sessionId,
      });
    case "temporary":
      return createSessionRecordWithTemporaryVideo(
        input.videoSelection.fileName,
        input.videoSelection.fileLastModified,
        input.params,
        {
          sessionId: input.sessionId,
        },
      );
    case "none":
    default:
      return createSessionRecord(input.params, {
        sessionId: input.sessionId,
      });
  }
}
