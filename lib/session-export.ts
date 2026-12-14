import type { TeamMatch } from "@/lib/team-relay";
import JSZip from "jszip";
import { createStorageEnvelope } from "@/lib/session-service";
import type { VideoSession } from "@/lib/types";
import { formatTime } from "@/lib/utils";

function escapeCsvValue(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}

function toCsv(rows: string[][]): string {
  return rows.map((row) => row.map(escapeCsvValue).join(",")).join("\n");
}

function stringifyValue(value: number | string | undefined): string {
  return value == null ? "" : String(value);
}

function getSingleTableHeaders(): string[] {
  return [
    "bout_id",
    "failure_classification_version",
    "file_name",
    "video_relative_path",
    "video_mime_type",
    "video_source_type",
    "external_source",
    "left_fencer",
    "right_fencer",
    "bout_date",
    "bout_type",
    "match_clock_enabled",
    "strip_zone_enabled",
    "last_modified",
    "team_match_id",
    "relay_leg",
    "result_left",
    "result_right",
    "touch_id",
    "timestamp",
    "timestamp_formatted",
    "seq",
    "side",
    "action",
    "match_period",
    "match_clock",
    "strip_zone",
    "comment",
    "mistake",
    "failure_mode",
    "failure_cause",
    "error_type",
    "created_at",
  ];
}

function createSingleTableRow(
  session: VideoSession,
  tag?: VideoSession["tags"][number],
): string[] {
  return [
    session.id,
    stringifyValue(session.failureClassificationVersion),
    session.fileName ?? "",
    session.videoRelativePath ?? "",
    session.videoMimeType ?? "",
    session.videoSourceType ?? "",
    session.externalSource ?? "",
    session.leftFencer ?? "",
    session.rightFencer ?? "",
    session.boutDate ?? "",
    session.boutType ?? "",
    session.taggingOptions?.matchClockEnabled ? "true" : "",
    session.taggingOptions?.stripZoneEnabled ? "true" : "",
    stringifyValue(session.lastModified),
    session.teamRelay?.matchId ?? "",
    stringifyValue(session.teamRelay?.leg),
    stringifyValue(session.result?.left),
    stringifyValue(session.result?.right),
    tag?.id ?? "",
    stringifyValue(tag?.timestamp),
    tag?.timestamp != null ? formatTime(tag.timestamp) : "",
    stringifyValue(tag?.seq),
    tag?.side ?? "",
    tag?.action ?? "",
    tag?.matchPeriod ?? "",
    tag?.matchClock ?? "",
    tag?.stripZone ?? "",
    tag?.comment ?? "",
    tag?.mistake ?? "",
    tag?.failureMode ?? "",
    tag?.failureCause ?? "",
    tag?.errorType ?? "",
    stringifyValue(tag?.createdAt),
  ];
}

export function exportSessionsToJson(sessions: VideoSession[], teamMatches?: TeamMatch[]): string {
  return `${JSON.stringify(createStorageEnvelope(sessions, teamMatches), null, 2)}\n`;
}

export function exportSessionToCsv(session: VideoSession): string {
  const rows: string[][] = [getSingleTableHeaders()];

  if (session.tags.length === 0) {
    rows.push(createSingleTableRow(session));
    return toCsv(rows);
  }

  for (const tag of session.tags) {
    rows.push(createSingleTableRow(session, tag));
  }

  return toCsv(rows);
}

export function exportSessionsToNormalizedCsvFiles(
  sessions: VideoSession[],
  teamMatches: TeamMatch[] = [],
): Record<string, string> {
  const sessionRows: string[][] = [
    [
      "session_id",
      "failure_classification_version",
      "file_name",
      "video_relative_path",
      "video_mime_type",
      "video_source_type",
      "left_fencer",
      "right_fencer",
      "bout_date",
      "bout_type",
      "external_source",
      "match_clock_enabled",
      "strip_zone_enabled",
      "last_modified",
      "team_match_id",
      "relay_leg",
      "result_left",
      "result_right",
    ],
  ];
  const tagRows: string[][] = [
    [
      "tag_id",
      "session_id",
      "timestamp",
      "timestamp_formatted",
      "seq",
      "side",
      "action",
      "match_period",
      "match_clock",
      "strip_zone",
      "comment",
      "mistake",
      "failure_mode",
      "failure_cause",
      "error_type",
      "created_at",
    ],
  ];

  for (const session of sessions) {
    sessionRows.push([
      session.id,
      stringifyValue(session.failureClassificationVersion),
      session.fileName ?? "",
      session.videoRelativePath ?? "",
      session.videoMimeType ?? "",
      session.videoSourceType ?? "",
      session.leftFencer ?? "",
      session.rightFencer ?? "",
      session.boutDate ?? "",
      session.boutType ?? "",
      session.externalSource ?? "",
      session.taggingOptions?.matchClockEnabled ? "true" : "",
      session.taggingOptions?.stripZoneEnabled ? "true" : "",
      stringifyValue(session.lastModified),
      session.teamRelay?.matchId ?? "",
      stringifyValue(session.teamRelay?.leg),
      stringifyValue(session.result?.left),
      stringifyValue(session.result?.right),
    ]);

    for (const tag of session.tags) {
      tagRows.push([
        tag.id,
        session.id,
        stringifyValue(tag.timestamp),
        tag.timestamp != null ? formatTime(tag.timestamp) : "",
        stringifyValue(tag.seq),
        tag.side ?? "",
        tag.action ?? "",
        tag.matchPeriod ?? "",
        tag.matchClock ?? "",
        tag.stripZone ?? "",
        tag.comment,
        tag.mistake ?? "",
        tag.failureMode ?? "",
        tag.failureCause ?? "",
        tag.errorType ?? "",
        stringifyValue(tag.createdAt),
      ]);
    }
  }

  return {
    "sessions.csv": toCsv(sessionRows),
    "tags.csv": toCsv(tagRows),
    ...(teamMatches.length && { "team-matches.csv": toCsv([
      ["match_id", "left_team", "right_team", "left_roster", "right_roster", "bout_date", "event", "notes", "priority_winner", "last_modified", "video_relative_path", "file_name", "video_mime_type"],
      ...teamMatches.map((match) => [match.id, match.leftTeam, match.rightTeam, JSON.stringify(match.leftRoster), JSON.stringify(match.rightRoster), match.boutDate ?? "", match.event, match.notes, match.priorityWinner ?? "", String(match.lastModified), match.video?.relativePath ?? "", match.video?.fileName ?? "", match.video?.mimeType ?? ""]),
    ]) }),
  };
}

export async function exportSessionsToNormalizedCsvZip(
  sessions: VideoSession[],
  teamMatches?: TeamMatch[],
): Promise<Blob> {
  const files = exportSessionsToNormalizedCsvFiles(sessions, teamMatches);
  const zip = new JSZip();

  for (const [fileName, contents] of Object.entries(files)) {
    zip.file(fileName, contents);
  }

  return zip.generateAsync({ type: "blob" });
}
