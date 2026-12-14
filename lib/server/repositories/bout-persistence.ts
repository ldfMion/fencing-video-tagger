import type { db } from "@/lib/server/db/client";
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { normalizeBoutDate } from "@/lib/bout-date";
import { normalizeFencerName } from "@/lib/fencer-name";
import { hashComment } from "@/lib/server/db/connection";
import {
  boutsTable,
  boutParticipantsTable,
  commentsTable,
  fencersTable,
  heartRateImportsTable,
  tagsTable,
} from "@/lib/server/db/schema";
import type { Tag, VideoSession } from "@/lib/types";

export function toBoutRow(
  session: VideoSession,
): typeof boutsTable.$inferInsert {
  return {
    id: session.id,
    teamMatchId: session.teamRelay?.matchId ?? null,
    relayLeg: session.teamRelay?.leg ?? null,
    resultLeft: session.result?.left ?? null,
    resultRight: session.result?.right ?? null,
    failureClassificationVersion: session.failureClassificationVersion,
    fileName: session.teamRelay ? null : (session.fileName ?? null),
    videoRelativePath: session.teamRelay
      ? null
      : (session.videoRelativePath ?? null),
    videoMimeType: session.teamRelay ? null : (session.videoMimeType ?? null),
    videoSourceType: session.teamRelay
      ? null
      : (session.videoSourceType ?? null),
    lastModified: session.lastModified,
    leftFencer: session.leftFencer ?? null,
    rightFencer: session.rightFencer ?? null,
    boutDate: session.boutDate ?? null,
    boutDateIso: normalizeBoutDate(session.boutDate) ?? null,
    boutType: session.boutType ?? null,
    externalSource: session.externalSource ?? null,
    matchClockEnabled: session.taggingOptions?.matchClockEnabled ?? null,
    stripZoneEnabled: session.taggingOptions?.stripZoneEnabled ?? null,
  };
}

export function toTagValues(tag: Tag) {
  return {
    timestamp: tag.timestamp ?? null,
    seq: tag.seq ?? null,
    createdAt: tag.createdAt,
    side: tag.side ?? null,
    action: tag.action ?? null,
    mistake: tag.mistake ?? null,
    failureMode: tag.failureMode ?? null,
    failureCause: tag.failureCause ?? null,
    errorType: tag.errorType ?? null,
    matchPeriod: tag.matchPeriod ?? null,
    matchClock: tag.matchClock ?? null,
    stripZone: tag.stripZone ?? null,
  };
}

export type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export async function insertTags(
  transaction: Transaction,
  session: VideoSession,
): Promise<void> {
  for (const [position, tag] of session.tags.entries()) {
    await insertTag(transaction, session.id, tag, position);
  }
}

export async function syncParticipants(
  transaction: Transaction,
  session: VideoSession,
  previousSession?: VideoSession,
): Promise<void> {
  await transaction
    .delete(boutParticipantsTable)
    .where(eq(boutParticipantsTable.boutId, session.id));

  const participants = [
    {
      side: "L",
      name: session.leftFencer,
      previousName: previousSession?.leftFencer,
    },
    {
      side: "R",
      name: session.rightFencer,
      previousName: previousSession?.rightFencer,
    },
  ] as const;
  for (const participant of participants) {
    const displayName = participant.name;
    const canonicalName = displayName?.trim();
    if (!displayName || !canonicalName) {
      continue;
    }

    const normalizedName = normalizeFencerName(canonicalName);
    await transaction
      .insert(fencersTable)
      .values({
        id: randomUUID(),
        canonicalName,
        normalizedName,
        createdAt: session.lastModified,
        updatedAt: session.lastModified,
      })
      .onConflictDoNothing({ target: fencersTable.normalizedName });
    const fencer = await transaction
      .select({ id: fencersTable.id })
      .from(fencersTable)
      .where(eq(fencersTable.normalizedName, normalizedName))
      .get();
    if (!fencer) {
      throw new Error(`Unable to resolve fencer ${displayName}`);
    }
    if (previousSession && participant.previousName !== displayName) {
      await transaction
        .update(fencersTable)
        .set({
          canonicalName,
          updatedAt: session.lastModified,
        })
        .where(eq(fencersTable.id, fencer.id));
    }
    await transaction.insert(boutParticipantsTable).values({
      boutId: session.id,
      side: participant.side,
      fencerId: fencer.id,
      displayNameSnapshot: displayName,
    });
  }
}

export async function insertTag(
  transaction: Transaction,
  boutId: string,
  tag: Tag,
  position: number,
): Promise<void> {
  const inserted = await transaction
    .insert(tagsTable)
    .values({
      boutId,
      id: tag.id,
      position,
      ...toTagValues(tag),
    })
    .returning({ rowId: tagsTable.rowId })
    .get();
  await transaction.insert(commentsTable).values({
    tagRowId: inserted.rowId,
    body: tag.comment,
    contentHash: hashComment(tag.comment),
  });
}

export async function updateBoutRow(
  transaction: Transaction,
  previousSession: VideoSession,
  session: VideoSession,
): Promise<void> {
  const result = await transaction
    .update(boutsTable)
    .set(toBoutRow(session))
    .where(sessionVersionMatches(previousSession));
  if (result.rowsAffected === 0) {
    throwSessionConflict(session.id);
  }
}

function sessionVersionMatches(session: VideoSession) {
  return and(
    eq(boutsTable.id, session.id),
    eq(boutsTable.lastModified, session.lastModified),
  );
}

function throwSessionConflict(sessionId: string): never {
  throw new Error(
    `Session ${sessionId} changed while this request was being processed. Please retry.`,
  );
}

export async function updateBoutMetadata(
  transaction: Transaction,
  previous: VideoSession,
  next: VideoSession,
) {
  await updateBoutRow(transaction, previous, next);
  if (
    previous.videoRelativePath !== next.videoRelativePath ||
    previous.videoSourceType !== next.videoSourceType
  ) {
    await transaction
      .delete(heartRateImportsTable)
      .where(eq(heartRateImportsTable.boutId, next.id));
  }
  if (
    previous.leftFencer !== next.leftFencer ||
    previous.rightFencer !== next.rightFencer
  ) {
    await syncParticipants(transaction, next, previous);
  }
}
