import { subtractRelayScores } from "@/lib/score";
import { buildRelayLegs, deriveRelayResults } from "@/lib/team-relay";
import type { VideoSession } from "@/lib/types";

export type ScoreSheetRow = { left: string; right: string };
export function buildScoreSheetRows(sessions: VideoSession[]): ScoreSheetRow[] {
  return buildRelayLegs(sessions).map((leg) =>
    leg.recorded
      ? { left: String(leg.end.left), right: String(leg.end.right) }
      : { left: "", right: "" },
  );
}
export function scoreSheetRowsEqual(
  left: ScoreSheetRow[],
  right: ScoreSheetRow[],
) {
  return (
    left.length === right.length &&
    left.every(
      (row, index) =>
        row.left === right[index].left && row.right === right[index].right,
    )
  );
}
function parseBoundary(row: ScoreSheetRow) {
  return row.left === "" || row.right === ""
    ? null
    : { left: Number(row.left), right: Number(row.right) };
}
export function previewRelayTouches(
  row: ScoreSheetRow,
  previous: ScoreSheetRow,
) {
  const end = parseBoundary(row);
  const start = parseBoundary(previous);
  return end && start ? subtractRelayScores(end, start) : null;
}
export function parseScoreSheetRows(rows: ScoreSheetRow[]) {
  const boundaries = rows.map((row, index) => {
    if (!row.left && !row.right) return null;
    const boundary = parseBoundary(row);
    if (!boundary)
      throw new Error(
        `Enter both team scores for leg ${index + 1}, or leave both blank.`,
      );
    return boundary;
  });
  deriveRelayResults(boundaries);
  return boundaries;
}
