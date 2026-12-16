import { getMatchTimeValidationError } from "@/lib/match-clock";
import {
  getFailureClassificationIssue,
  MatchClockSchema,
  MatchPeriodSchema,
  type Tag,
  type TaggingOptions,
  type VideoSession,
  StripZoneSchema,
} from "@/lib/types";

export const STRIP_ZONE_FLEX_WEIGHTS = [2, 3, 4, 3, 2] as const;
export const STRIP_ZONE_LABELS: Record<NonNullable<Tag["stripZone"]>, string> = {
  "1": "L 2 Zone",
  "2": "L 3 Zone",
  "3": "Box",
  "4": "R 3 Zone",
  "5": "R 2 Zone",
};

export function normalizeTaggingOptions(
  options: TaggingOptions | null | undefined,
): TaggingOptions | undefined {
  if (!options) {
    return undefined;
  }

  const matchClockEnabled = options.matchClockEnabled === true;
  const stripZoneEnabled = options.stripZoneEnabled === true;

  if (!matchClockEnabled && !stripZoneEnabled) {
    return undefined;
  }

  return {
    matchClockEnabled,
    stripZoneEnabled,
  };
}

export function isMatchClockEnabled(session: Pick<VideoSession, "taggingOptions">): boolean {
  return session.taggingOptions?.matchClockEnabled === true;
}

export function isStripZoneEnabled(session: Pick<VideoSession, "taggingOptions">): boolean {
  return session.taggingOptions?.stripZoneEnabled === true;
}

export type TaggingOptionKey = keyof TaggingOptions;

/** Extras can be added to a tagged bout for backfilling, but never removed, so recorded data stays visible. */
export function isTaggingOptionLocked(
  session: Pick<VideoSession, "taggingOptions" | "tags">,
  key: TaggingOptionKey,
): boolean {
  return session.tags.length > 0 && session.taggingOptions?.[key] === true;
}

export interface MissingTagExtras {
  matchClock: boolean;
  stripZone: boolean;
}

/** Scoring tags recorded before an extra was enabled lack its data until they are edited. */
export function getMissingTagExtras(
  taggingOptions: TaggingOptions | undefined,
  tag: Tag,
): MissingTagExtras | null {
  const isCommentOnly = !tag.side && Boolean(tag.comment.trim());
  if (isCommentOnly) return null;

  const missing = {
    matchClock: taggingOptions?.matchClockEnabled === true && (!tag.matchPeriod || !tag.matchClock),
    stripZone: taggingOptions?.stripZoneEnabled === true && !tag.stripZone,
  };
  return missing.matchClock || missing.stripZone ? missing : null;
}

export function normalizeMatchClockInput(value: string): string | undefined {
  const trimmedValue = value.trim();

  if (!trimmedValue) {
    return undefined;
  }

  const directParse = MatchClockSchema.safeParse(trimmedValue);

  if (directParse.success) {
    const [minutes, seconds] = trimmedValue.split(":");
    return `${Number(minutes)}:${seconds}`;
  }

  const digitsOnly = trimmedValue.replace(/\D/g, "");

  if (!digitsOnly || digitsOnly.length > 4) {
    return undefined;
  }

  if (digitsOnly.length <= 2) {
    return Number(digitsOnly) < 60 ? `0:${digitsOnly.padStart(2, "0")}` : undefined;
  }

  const minutes = digitsOnly.slice(0, -2);
  const seconds = digitsOnly.slice(-2);

  if (Number(seconds) >= 60) {
    return undefined;
  }

  return `${Number(minutes)}:${seconds}`;
}

export function formatMatchPeriodLabel(period: Tag["matchPeriod"]): string | null {
  switch (period) {
    case "1":
      return "P1";
    case "2":
      return "P2";
    case "3":
      return "P3";
    case "priority":
      return "Pri";
    default:
      return null;
  }
}

export function formatStripZoneLabel(stripZone: Tag["stripZone"]): string | null {
  return stripZone ? STRIP_ZONE_LABELS[stripZone] : null;
}

export function getDefaultMatchPeriod(): NonNullable<Tag["matchPeriod"]> {
  return "1";
}

export function assertTagMetadataMatchesSession(
  session: Pick<VideoSession, "failureClassificationVersion" | "taggingOptions"> & { tags?: Tag[] },
  tag: Tag,
): void {
  const requiresMatchClock = isMatchClockEnabled(session);
  const requiresStripZone = isStripZoneEnabled(session);
  const isCommentOnly = !tag.side && Boolean(tag.comment.trim());

  if (requiresMatchClock && !isCommentOnly) {
    MatchPeriodSchema.parse(tag.matchPeriod);
    MatchClockSchema.parse(tag.matchClock);
    const matchTimeError = getMatchTimeValidationError(session.tags ?? [], tag);
    if (matchTimeError) throw new Error(matchTimeError);
  }

  if (requiresStripZone && !isCommentOnly) {
    StripZoneSchema.parse(tag.stripZone);
  }

  const classificationIssue = getFailureClassificationIssue(
    session.failureClassificationVersion,
    tag,
  );
  if (classificationIssue) {
    throw new Error(`${classificationIssue.message}.`);
  }

  if (tag.failureCause && !tag.failureMode) {
    throw new Error("A failure cause requires a failure mode.");
  }
}

export function assertTaggingOptionsAreMutable(
  previousSession: Pick<VideoSession, "taggingOptions" | "tags">,
  nextOptions: TaggingOptions | undefined,
): void {
  const normalizedNextOptions = normalizeTaggingOptions(nextOptions);
  const removesLockedOption = (["matchClockEnabled", "stripZoneEnabled"] as const).some(
    (key) => isTaggingOptionLocked(previousSession, key) && normalizedNextOptions?.[key] !== true,
  );

  if (removesLockedOption) {
    throw new Error("Tagging extras can be added to a tagged bout but not removed.");
  }
}
