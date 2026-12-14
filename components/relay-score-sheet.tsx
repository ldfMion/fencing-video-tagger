"use client";

import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { computeScore } from "@/lib/score";
import {
  previewRelayTouches,
  type ScoreSheetRow,
} from "@/lib/relay-score-sheet";
import {
  getRelayScoreLimit,
  RELAY_ORDER,
  type TeamMatchDetail,
} from "@/lib/team-relay";
export type { ScoreSheetRow } from "@/lib/relay-score-sheet";

export function RelayScoreSheet({
  detail,
  rows,
  onChange,
  disabled,
  onSubstitute,
  substitutionDisabled,
}: {
  detail: TeamMatchDetail;
  rows: ScoreSheetRow[];
  onChange: (rows: ScoreSheetRow[]) => void;
  disabled: boolean;
  onSubstitute: (leg: number) => void;
  substitutionDisabled: boolean;
}) {
  function updateRow(index: number, side: "left" | "right", value: string) {
    onChange(
      rows.map((row, rowIndex) =>
        rowIndex === index ? { ...row, [side]: value } : row,
      ),
    );
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle>Relay score sheet</CardTitle>
        <CardDescription>
          Enter the cumulative team scores at the end of each leg. Leave future
          legs blank.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Leg</TableHead>
              <TableHead>{detail.match.leftTeam} · 1–3</TableHead>
              <TableHead>{detail.match.rightTeam} · 4–6</TableHead>
              <TableHead>Team score</TableHead>
              <TableHead>Leg touches</TableHead>
              <TableHead>Tags</TableHead>
              <TableHead>
                <span className="sr-only">Open bout</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {detail.sessions.map((session, index) => {
              const row = rows[index];
              const previous =
                index === 0 ? { left: "0", right: "0" } : rows[index - 1];
              const hasBoundary = row.left !== "" && row.right !== "";
              const hasStart = previous.left !== "" && previous.right !== "";
              const touches = previewRelayTouches(row, previous);
              const tagged = computeScore(session.tags);
              const mismatch =
                session.result &&
                (session.result.left !== tagged.left ||
                  session.result.right !== tagged.right);
              return (
                <TableRow key={session.id}>
                  <TableCell>
                    <Badge variant="outline">{index + 1}</Badge>
                  </TableCell>
                  <TableCell>
                    <span className="text-xs text-muted-foreground">
                      {RELAY_ORDER[index][0]} ·{" "}
                    </span>
                    {session.leftFencer}
                  </TableCell>
                  <TableCell>
                    <span className="text-xs text-muted-foreground">
                      {RELAY_ORDER[index][1]} ·{" "}
                    </span>
                    {session.rightFencer}
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center gap-1.5">
                      <Input
                        type="number"
                        min={0}
                        max={getRelayScoreLimit(index + 1)}
                        step={1}
                        aria-label={`Leg ${index + 1} ${detail.match.leftTeam} cumulative score`}
                        value={row.left}
                        onChange={(event) =>
                          updateRow(index, "left", event.target.value)
                        }
                        disabled={disabled}
                        className="w-16"
                      />
                      <span className="text-muted-foreground">–</span>
                      <Input
                        type="number"
                        min={0}
                        max={getRelayScoreLimit(index + 1)}
                        step={1}
                        aria-label={`Leg ${index + 1} ${detail.match.rightTeam} cumulative score`}
                        value={row.right}
                        onChange={(event) =>
                          updateRow(index, "right", event.target.value)
                        }
                        disabled={disabled}
                        className="w-16"
                      />
                    </div>
                  </TableCell>
                  <TableCell className="tabular-nums">
                    {touches ? `${touches.left} – ${touches.right}` : "—"}
                    {!hasBoundary && hasStart && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={disabled}
                        onClick={() =>
                          onChange(
                            rows.map((value, rowIndex) =>
                              rowIndex === index
                                ? {
                                    left: String(
                                      Number(previous.left) + tagged.left,
                                    ),
                                    right: String(
                                      Number(previous.right) + tagged.right,
                                    ),
                                  }
                                : value,
                            ),
                          )
                        }
                      >
                        Use tags
                      </Button>
                    )}
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-col gap-1">
                      <span className="text-xs">
                        {session.tags.length} tags · {tagged.left}–
                        {tagged.right}
                      </span>
                      {mismatch && (
                        <span className="text-xs text-muted-foreground">
                          Partial / differs from sheet
                        </span>
                      )}
                    </div>
                  </TableCell>
                  <TableCell>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={
                        disabled ||
                        substitutionDisabled ||
                        Boolean(session.result) ||
                        session.tags.length > 0
                      }
                      title={
                        substitutionDisabled
                          ? "Save score sheet changes before substituting"
                          : undefined
                      }
                      onClick={() => onSubstitute(index + 1)}
                    >
                      Substitute
                    </Button>
                    <Button variant="ghost" size="sm" asChild>
                      <Link href={`/bouts/${session.id}`}>
                        Open leg {index + 1}
                        <ArrowUpRight data-icon="inline-end" />
                      </Link>
                    </Button>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
