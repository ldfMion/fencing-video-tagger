import { z } from "zod";

// Action codes for fencing touches (sorted alphabetically)
export const ACTION_CODES = [
  "A,R",
  "A,R,R",
  "A,R-P",
  "A-A",
  "A-AP",
  "A-Cc",
  "A-Csh",
  "A-D",
  "A-L",
  "A-P",
  "AN-P",
  "AN-R",
  "AN,R",
  "AP-A",
  "AP-P",
  "AP,R",
  "AR,R",
  "bl",
  "Cc-A",
  "Cc-AP",
  "Cc-CT",
  "CCR,R",
  "CCR-R",
  "CCR-P",
  "CR,R",
  "CR,R,R,R",
  "CR-P",
  "CR-R",
  "Csh-A",
  "CT-R",
  "CT-P",
  "CT,R",
  "CT,R,R",
  "C,R",
  "C,R,R",
  "C,R-CT",
  "C,PR-R", // counter-attack, both miss, then parrying the opponent's remise and riposting while the opponent remises again
  "L-A",
  "R,R",
  "R,R,R",
  "R-AP,P", // parrying an attack on prep and riposting with the opponent trying to parry again
  "R-AP,R", // parrying an attack on prep and riposting with the opponent renewing
  "R-CT,R", // parrying a riposte from a counter time with the opponent renewing
  "R-P",
  "R-R",
  "rc",
  "yc",
] as const;

export const ActionCodeSchema = z.enum(ACTION_CODES);
export const SideSchema = z.enum(["L", "R"]);
export const MistakeTypeSchema = z.enum(["tactical", "execution"]);
export const FailureClassificationVersionSchema = z.union([
  z.literal(1),
  z.literal(2),
  z.literal(3),
]);
export const ErrorTypeSchema = z.enum(["forced", "unforced"]);
export const FailureModeSchema = z.enum([
  "technique",
  "distance",
  "timing",
  "action-choice",
]);
export const FailureCauseSchema = z.enum([
  "read",
  "knowledge-gap",
  "experiment",
  "discipline",
  "lapse",
  "skill-gap",
]);
export const VideoSourceTypeSchema = z.enum(["library", "temporary"]);
export const MATCH_PERIODS = ["1", "2", "3", "priority"] as const;
export const STRIP_ZONES = ["1", "2", "3", "4", "5"] as const;
export const MATCH_CLOCK_PATTERN = /^(\d{1,2}):([0-5]\d)$/;
export const MatchPeriodSchema = z.enum(MATCH_PERIODS);
export const MatchClockSchema = z.string().regex(MATCH_CLOCK_PATTERN);
export const StripZoneSchema = z.enum(STRIP_ZONES);
export const TaggingOptionsSchema = z.object({
  matchClockEnabled: z.boolean().optional(),
  stripZoneEnabled: z.boolean().optional(),
});

export type ActionCode = z.infer<typeof ActionCodeSchema>;
export type Side = z.infer<typeof SideSchema>;
export type MistakeType = z.infer<typeof MistakeTypeSchema>;
export type FailureClassificationVersion = z.infer<
  typeof FailureClassificationVersionSchema
>;
export type FailureMode = z.infer<typeof FailureModeSchema>;
export type FailureCause = z.infer<typeof FailureCauseSchema>;
export type ErrorType = z.infer<typeof ErrorTypeSchema>;
export type VideoSourceType = z.infer<typeof VideoSourceTypeSchema>;
export type MatchPeriod = z.infer<typeof MatchPeriodSchema>;
export type MatchClock = z.infer<typeof MatchClockSchema>;
export type StripZone = z.infer<typeof StripZoneSchema>;
export type TaggingOptions = z.infer<typeof TaggingOptionsSchema>;

const TagFieldsSchema = z.object({
  id: z.string(),
  timestamp: z.number().optional(), // seconds into video (optional for videoless tags)
  seq: z.number().optional(), // insertion order for videoless tags or tiebreaker for video tags
  createdAt: z.number(), // unix timestamp
  comment: z.string(), // replaces 'text' field
  // Optional fields for statistics
  side: SideSchema.optional(), // required for statistics, optional for notes
  action: ActionCodeSchema.optional(), // only for statistics
  mistake: MistakeTypeSchema.optional(), // version 1 failure classification
  failureMode: FailureModeSchema.optional(), // version 2 failure classification
  failureCause: FailureCauseSchema.optional(), // version 2 diagnostic cause
  errorType: ErrorTypeSchema.optional(), // version 3 failure classification
  matchPeriod: MatchPeriodSchema.optional(),
  matchClock: MatchClockSchema.optional(),
  stripZone: StripZoneSchema.optional(),
});

export const TagSchema = TagFieldsSchema.refine(
  (tag) => !tag.failureCause || tag.failureMode,
  {
    message: "A failure cause requires a failure mode",
    path: ["failureCause"],
  },
);

export type Tag = z.infer<typeof TagSchema>;
export const TagContentFieldsSchema = TagFieldsSchema.omit({
  id: true,
  seq: true,
  createdAt: true,
});
export const TagContentSchema = TagContentFieldsSchema.refine(
  (tag) => !tag.failureCause || tag.failureMode,
  {
    message: "A failure cause requires a failure mode",
    path: ["failureCause"],
  },
);
export type TagContent = z.infer<typeof TagContentSchema>;

// Form submissions must name every editable field, including optional ones.
// This makes adding a field to TagSchema a compile-time failure at submission
// sites until both create and edit flows explicitly account for it.
export interface CompleteTagContent {
  timestamp: TagContent["timestamp"];
  comment: TagContent["comment"];
  side: TagContent["side"];
  action: TagContent["action"];
  mistake: TagContent["mistake"];
  failureMode: TagContent["failureMode"];
  failureCause: TagContent["failureCause"];
  errorType: TagContent["errorType"];
  matchPeriod: TagContent["matchPeriod"];
  matchClock: TagContent["matchClock"];
  stripZone: TagContent["stripZone"];
}

type AssertNoUnaccountedTagFields<Fields extends never> = Fields;
type UnaccountedTagFields = AssertNoUnaccountedTagFields<
  Exclude<keyof TagContent, keyof CompleteTagContent>
>;
type UnknownCompleteTagFields = AssertNoUnaccountedTagFields<
  Exclude<keyof CompleteTagContent, keyof TagContent>
>;

// Keep the assertions part of the emitted type graph without runtime output.
export type TagContentFieldCoverage =
  | UnaccountedTagFields
  | UnknownCompleteTagFields;

export const BoutResultSchema = z.object({
  left: z.number().int().nonnegative().max(46),
  right: z.number().int().nonnegative().max(46),
});

export const TeamRelayLinkSchema = z.object({
  matchId: z.string().min(1),
  leg: z.number().int().min(1).max(9),
});

type FailureClassificationField = "mistake" | "failureMode" | "failureCause" | "errorType";

// Each classification version owns its tag fields; a bout may only use its own.
const FAILURE_CLASSIFICATION_FIELDS: Record<
  FailureClassificationVersion,
  readonly FailureClassificationField[]
> = {
  1: ["mistake"],
  2: ["failureMode", "failureCause"],
  3: ["errorType"],
};

export function getFailureClassificationIssue(
  version: FailureClassificationVersion,
  tag: Partial<Record<FailureClassificationField, unknown>>,
): { field: FailureClassificationField; message: string } | null {
  for (const [otherVersion, fields] of Object.entries(FAILURE_CLASSIFICATION_FIELDS)) {
    if (Number(otherVersion) === version) continue;
    const field = fields.find((name) => tag[name] !== undefined);
    if (field) {
      return {
        field,
        message: `Version ${version} bouts cannot contain version ${otherVersion} failure classifications`,
      };
    }
  }
  return null;
}

export const VideoSessionSchema = z.object({
  teamRelay: TeamRelayLinkSchema.optional(),
  result: BoutResultSchema.optional(),
  id: z.string(), // serves as bout_id
  failureClassificationVersion: FailureClassificationVersionSchema.default(1),
  fileName: z.string().optional(), // optional for videoless bouts
  videoRelativePath: z.string().optional(),
  videoMimeType: z.string().optional(),
  videoSourceType: VideoSourceTypeSchema.optional(),
  tags: z.array(TagSchema),
  lastModified: z.number(), // unix timestamp
  // Bout metadata
  leftFencer: z.string().optional(),
  rightFencer: z.string().optional(),
  boutDate: z.string().optional(), // ISO date string
  boutType: z.string().optional(), // e.g. "pool", "DE", "team"
  externalSource: z.string().optional(), // URL or reference note
  taggingOptions: TaggingOptionsSchema.optional(),
}).superRefine((session, context) => {
  session.tags.forEach((tag, tagIndex) => {
    const issue = getFailureClassificationIssue(
      session.failureClassificationVersion,
      tag,
    );
    if (issue) {
      context.addIssue({
        code: "custom",
        message: issue.message,
        path: ["tags", tagIndex, issue.field],
      });
    }
  });
});

export type VideoSession = z.infer<typeof VideoSessionSchema>;
