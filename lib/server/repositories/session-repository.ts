import "server-only";

import { withTeamMatchVideo } from "@/lib/team-relay";
import type { TeamMatch } from "@/lib/team-relay";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { databaseReady, db } from "@/lib/server/db/client";
import { hashComment } from "@/lib/server/db/connection";
import {
  boutsTable,
  boutParticipantsTable,
  commentEmbeddingsTable,
  commentsTable,
  tagsTable,
  teamMatchesTable,
} from "@/lib/server/db/schema";
import {
  TagSchema,
  VideoSessionSchema,
  type Tag,
  type TaggingOptions,
  type VideoSession,
} from "@/lib/types";

import { insertTags, syncParticipants, toBoutRow, insertTag, toTagValues, updateBoutRow, updateBoutMetadata } from "@/lib/server/repositories/bout-persistence";
import { toMatchRow } from "@/lib/server/repositories/team-match-mapping";

export interface SessionRepository {
  list(teamMatchId?: string): Promise<VideoSession[]>;
  findById(sessionId: string): Promise<VideoSession | null>;
  findVideoAttachment(sessionId: string): Promise<{
    videoRelativePath: string | null;
    videoSourceType: string | null;
  } | null>;
  create(session: VideoSession): Promise<VideoSession>;
  update(previousSession: VideoSession, session: VideoSession): Promise<VideoSession>;
  delete(sessionId: string): Promise<boolean>;
  import(sessions: VideoSession[], teamMatches?: TeamMatch[]): Promise<{ imported: number; skipped: number }>;
  createTag(
    previousSession: VideoSession,
    session: VideoSession,
    tag: Tag,
  ): Promise<VideoSession>;
  updateTag(
    previousSession: VideoSession,
    session: VideoSession,
    tag: Tag,
  ): Promise<VideoSession>;
  deleteTag(
    previousSession: VideoSession,
    session: VideoSession,
    tagId: string,
  ): Promise<VideoSession>;
}

class LibsqlSessionRepository implements SessionRepository {
  async list(teamMatchId?: string): Promise<VideoSession[]> {
    await databaseReady;
    const boutRows = await db.select().from(boutsTable).where(teamMatchId ? eq(boutsTable.teamMatchId, teamMatchId) : undefined);
    if (boutRows.length === 0) return [];
    const boutIds = teamMatchId ? boutRows.map((row) => row.id) : undefined;
    const tagRows = await selectTagRows(boutIds);
    const tagsByBout = groupTagsByBout(tagRows);
    const participantsByBout = groupParticipantsByBout(await selectParticipantRows(boutIds));

    const matchRows = await db.select().from(teamMatchesTable);
    const matchVideos = new Map(matchRows.map((match) => [match.id, match.video ?? undefined]));
    return boutRows.map((row) => {
      const session = assembleSession(
      row,
      tagsByBout.get(row.id) ?? [],
      participantsByBout.get(row.id),
      );
      return row.teamMatchId ? withTeamMatchVideo(session, matchVideos.get(row.teamMatchId)) : session;
    });
  }

  async findById(sessionId: string): Promise<VideoSession | null> {
    await databaseReady;
    const row = await db.select().from(boutsTable)
      .where(eq(boutsTable.id, sessionId)).get();
    if (!row) {
      return null;
    }

    const tagRows = await selectTagRows(sessionId);
    const participants = groupParticipantsByBout(await selectParticipantRows(sessionId));
    const session = assembleSession(row, tagRows.map(parseTagRow), participants.get(sessionId));
    if (!row.teamMatchId) return session;
    const match = await db.select().from(teamMatchesTable).where(eq(teamMatchesTable.id, row.teamMatchId)).get();
    return withTeamMatchVideo(session, match?.video ?? undefined);
  }

  async findVideoAttachment(sessionId: string) {
    await databaseReady;
    const row = await db.select({
      teamMatchId: boutsTable.teamMatchId,
      teamVideo: teamMatchesTable.video,
      videoRelativePath: boutsTable.videoRelativePath,
      videoSourceType: boutsTable.videoSourceType,
    }).from(boutsTable).leftJoin(teamMatchesTable, eq(boutsTable.teamMatchId, teamMatchesTable.id)).where(eq(boutsTable.id, sessionId)).get();
    if (!row) return null;
    return row.teamMatchId
      ? { videoRelativePath: row.teamVideo?.relativePath ?? null, videoSourceType: row.teamVideo ? "library" : null }
      : { videoRelativePath: row.videoRelativePath, videoSourceType: row.videoSourceType };
  }

  async create(session: VideoSession): Promise<VideoSession> {
    await databaseReady;
    const parsedSession = VideoSessionSchema.parse(session);

    try {
      await db.transaction(async (transaction) => {
        await transaction.insert(boutsTable).values(toBoutRow(parsedSession));
        await syncParticipants(transaction, parsedSession);
        await insertTags(transaction, parsedSession);
      });
    } catch (error) {
      if (isDuplicateSessionError(error)) {
        throw new Error(`Session ${parsedSession.id} already exists`);
      }
      throw error;
    }

    return parsedSession;
  }

  async update(
    previousSession: VideoSession,
    session: VideoSession,
  ): Promise<VideoSession> {
    await databaseReady;
    const parsedPreviousSession = VideoSessionSchema.parse(previousSession);
    const parsedSession = VideoSessionSchema.parse(session);
    await db.transaction(async (transaction) => {
      await updateBoutMetadata(transaction, parsedPreviousSession, parsedSession);
    });
    return parsedSession;
  }

  async delete(sessionId: string): Promise<boolean> {
    await databaseReady;
    const result = await db.delete(boutsTable)
      .where(eq(boutsTable.id, sessionId));
    return result.rowsAffected > 0;
  }

  async import(
    sessions: VideoSession[],
    teamMatches: TeamMatch[] = [],
  ): Promise<{ imported: number; skipped: number }> {
    await databaseReady;
    const parsedSessions = sessions.map((session) => VideoSessionSchema.parse(session));

    return db.transaction(async (transaction) => {
      for (const match of teamMatches) {
        await transaction.insert(teamMatchesTable).values(toMatchRow(match)).onConflictDoNothing({ target: teamMatchesTable.id });
      }
      let imported = 0;
      for (const session of parsedSessions) {
        const result = await transaction.insert(boutsTable)
          .values(toBoutRow(session))
          .onConflictDoNothing({ target: boutsTable.id });
        imported += result.rowsAffected;
        if (result.rowsAffected > 0) {
          await syncParticipants(transaction, session);
          await insertTags(transaction, session);
        }
      }
      for (const match of teamMatches) {
        const legs = await transaction.select({ leg: boutsTable.relayLeg }).from(boutsTable).where(eq(boutsTable.teamMatchId, match.id));
        if (legs.length !== 9) throw new Error("A bout ID conflicts with an existing bout. The team match was not imported.");
      }
      return { imported, skipped: parsedSessions.length - imported };
    });
  }

  async createTag(
    previousSession: VideoSession,
    session: VideoSession,
    tag: Tag,
  ): Promise<VideoSession> {
    await databaseReady;
    const parsedPreviousSession = VideoSessionSchema.parse(previousSession);
    const parsedSession = VideoSessionSchema.parse(session);
    const parsedTag = TagSchema.parse(tag);

    await db.transaction(async (transaction) => {
      await updateBoutRow(transaction, parsedPreviousSession, parsedSession);
      const lastTag = await transaction.select({ position: tagsTable.position })
        .from(tagsTable)
        .where(eq(tagsTable.boutId, parsedSession.id))
        .orderBy(desc(tagsTable.position)).limit(1).get();
      await insertTag(
        transaction,
        parsedSession.id,
        parsedTag,
        (lastTag?.position ?? -1) + 1,
      );
    });
    return parsedSession;
  }

  async updateTag(
    previousSession: VideoSession,
    session: VideoSession,
    tag: Tag,
  ): Promise<VideoSession> {
    await databaseReady;
    const parsedPreviousSession = VideoSessionSchema.parse(previousSession);
    const parsedSession = VideoSessionSchema.parse(session);
    const parsedTag = TagSchema.parse(tag);

    await db.transaction(async (transaction) => {
      await updateBoutRow(transaction, parsedPreviousSession, parsedSession);
      const existing = await transaction.select({
        rowId: tagsTable.rowId,
        commentId: commentsTable.id,
        contentHash: commentsTable.contentHash,
      }).from(tagsTable).innerJoin(
        commentsTable,
        eq(commentsTable.tagRowId, tagsTable.rowId),
      ).where(and(
        eq(tagsTable.boutId, parsedSession.id),
        eq(tagsTable.id, parsedTag.id),
      )).get();
      if (!existing) {
        throw new Error(
          `Tag ${parsedTag.id} was not found in session ${parsedSession.id}`,
        );
      }

      await transaction.update(tagsTable).set(toTagValues(parsedTag)).where(
        eq(tagsTable.rowId, existing.rowId),
      );
      const contentHash = hashComment(parsedTag.comment);
      await transaction.update(commentsTable).set({
        body: parsedTag.comment,
        contentHash,
      }).where(eq(commentsTable.id, existing.commentId));

      if (existing.contentHash !== contentHash) {
        await transaction.delete(commentEmbeddingsTable).where(
          eq(commentEmbeddingsTable.commentId, existing.commentId),
        );
      }
    });
    return parsedSession;
  }

  async deleteTag(
    previousSession: VideoSession,
    session: VideoSession,
    tagId: string,
  ): Promise<VideoSession> {
    await databaseReady;
    const parsedPreviousSession = VideoSessionSchema.parse(previousSession);
    const parsedSession = VideoSessionSchema.parse(session);

    await db.transaction(async (transaction) => {
      await updateBoutRow(transaction, parsedPreviousSession, parsedSession);
      const result = await transaction.delete(tagsTable).where(and(
        eq(tagsTable.boutId, parsedSession.id),
        eq(tagsTable.id, tagId),
      ));
      if (result.rowsAffected === 0) {
        throw new Error(
          `Tag ${tagId} was not found in session ${parsedSession.id}`,
        );
      }
    });
    return parsedSession;
  }
}

async function selectTagRows(boutId?: string | string[]) {
  const query = db.select({
    tag: tagsTable,
    comment: commentsTable.body,
  }).from(tagsTable).innerJoin(
    commentsTable,
    eq(commentsTable.tagRowId, tagsTable.rowId),
  );

  return boutId
    ? query.where(Array.isArray(boutId) ? inArray(tagsTable.boutId, boutId) : eq(tagsTable.boutId, boutId)).orderBy(asc(tagsTable.position))
    : query.orderBy(asc(tagsTable.boutId), asc(tagsTable.position));
}

type TagRow = Awaited<ReturnType<typeof selectTagRows>>[number];

async function selectParticipantRows(boutId?: string | string[]) {
  const query = db.select({
    boutId: boutParticipantsTable.boutId,
    side: boutParticipantsTable.side,
    displayNameSnapshot: boutParticipantsTable.displayNameSnapshot,
  }).from(boutParticipantsTable);

  return boutId
    ? query.where(Array.isArray(boutId) ? inArray(boutParticipantsTable.boutId, boutId) : eq(boutParticipantsTable.boutId, boutId))
    : query;
}

type Participants = { leftFencer?: string; rightFencer?: string };

function groupParticipantsByBout(
  rows: Awaited<ReturnType<typeof selectParticipantRows>>,
): Map<string, Participants> {
  const grouped = new Map<string, Participants>();
  for (const row of rows) {
    const participants = grouped.get(row.boutId) ?? {};
    if (row.side === "L") {
      participants.leftFencer = row.displayNameSnapshot;
    } else if (row.side === "R") {
      participants.rightFencer = row.displayNameSnapshot;
    }
    grouped.set(row.boutId, participants);
  }
  return grouped;
}

function assembleSession(
  row: typeof boutsTable.$inferSelect,
  tags: Tag[],
  participants?: Participants,
): VideoSession {
  const taggingOptions = fromTaggingOptions(row);
  return VideoSessionSchema.parse({
    id: row.id,
    failureClassificationVersion: row.failureClassificationVersion,
    tags,
    lastModified: row.lastModified,
    ...(row.teamMatchId != null && row.relayLeg != null && {
      teamRelay: { matchId: row.teamMatchId, leg: row.relayLeg },
    }),
    ...(row.resultLeft != null && row.resultRight != null && {
      result: { left: row.resultLeft, right: row.resultRight },
    }),
    ...(row.fileName != null && { fileName: row.fileName }),
    ...(row.videoRelativePath != null && { videoRelativePath: row.videoRelativePath }),
    ...(row.videoMimeType != null && { videoMimeType: row.videoMimeType }),
    ...(row.videoSourceType != null && { videoSourceType: row.videoSourceType }),
    ...((participants?.leftFencer ?? row.leftFencer) != null && {
      leftFencer: participants?.leftFencer ?? row.leftFencer,
    }),
    ...((participants?.rightFencer ?? row.rightFencer) != null && {
      rightFencer: participants?.rightFencer ?? row.rightFencer,
    }),
    ...(row.boutDate != null && { boutDate: row.boutDate }),
    ...(row.boutType != null && { boutType: row.boutType }),
    ...(row.externalSource != null && { externalSource: row.externalSource }),
    ...(taggingOptions && { taggingOptions }),
  });
}

function parseTagRow(row: TagRow): Tag {
  return TagSchema.parse({
    id: row.tag.id,
    createdAt: row.tag.createdAt,
    comment: row.comment,
    ...(row.tag.timestamp != null && { timestamp: row.tag.timestamp }),
    ...(row.tag.seq != null && { seq: row.tag.seq }),
    ...(row.tag.side != null && { side: row.tag.side }),
    ...(row.tag.action != null && { action: row.tag.action }),
    ...(row.tag.mistake != null && { mistake: row.tag.mistake }),
    ...(row.tag.failureMode != null && { failureMode: row.tag.failureMode }),
    ...(row.tag.failureCause != null && { failureCause: row.tag.failureCause }),
    ...(row.tag.errorType != null && { errorType: row.tag.errorType }),
    ...(row.tag.matchPeriod != null && { matchPeriod: row.tag.matchPeriod }),
    ...(row.tag.matchClock != null && { matchClock: row.tag.matchClock }),
    ...(row.tag.stripZone != null && { stripZone: row.tag.stripZone }),
  });
}

function groupTagsByBout(rows: TagRow[]): Map<string, Tag[]> {
  const grouped = new Map<string, Tag[]>();
  for (const row of rows) {
    const tags = grouped.get(row.tag.boutId) ?? [];
    tags.push(parseTagRow(row));
    grouped.set(row.tag.boutId, tags);
  }
  return grouped;
}

function fromTaggingOptions(
  row: typeof boutsTable.$inferSelect,
): TaggingOptions | undefined {
  if (row.matchClockEnabled == null && row.stripZoneEnabled == null) {
    return undefined;
  }
  return {
    ...(row.matchClockEnabled != null && {
      matchClockEnabled: row.matchClockEnabled,
    }),
    ...(row.stripZoneEnabled != null && {
      stripZoneEnabled: row.stripZoneEnabled,
    }),
  };
}

function isDuplicateSessionError(error: unknown): boolean {
  return error instanceof Error &&
    error.message.includes("UNIQUE constraint failed: bouts.id");
}

let repository: SessionRepository | null = null;

export function getSessionRepository(): SessionRepository {
  repository ??= new LibsqlSessionRepository();
  return repository;
}
