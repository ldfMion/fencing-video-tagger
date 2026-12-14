import { z } from "zod";
import { TeamMatchSchema } from "@/lib/team-relay";
import { TagSchema, VideoSessionSchema } from "@/lib/types";

export const CURRENT_SCHEMA_VERSION = 3;

// These aliases describe the versioned import/export envelope. SQLite
// normalizes sessions and tags into separately validated JSON entities while
// this envelope remains stable at the application edge.
export const StoredTouchSchema = TagSchema;
export const StoredSessionSchema = VideoSessionSchema;

export const DatabaseSchema = z.object({
  version: z.number(),
  sessions: z.array(StoredSessionSchema),
  teamMatches: z.array(TeamMatchSchema).optional(),
});

export type Database = z.infer<typeof DatabaseSchema>;
export type StoredSession = z.infer<typeof StoredSessionSchema>;
export type StoredTouch = z.infer<typeof StoredTouchSchema>;

// Import/export code historically uses this name.
export const StorageEnvelopeSchema = DatabaseSchema;
export type StorageEnvelope = Database;

export function createEmptyDatabase(): Database {
  return {
    version: CURRENT_SCHEMA_VERSION,
    sessions: [],
  };
}
