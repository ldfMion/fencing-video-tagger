"use client";

import Link from "next/link";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { getRelayContributions } from "@/lib/team-relay";
import type { Side, VideoSession } from "@/lib/types";

export function TeamContributions({
  name,
  side,
  sessions,
}: {
  name: string;
  side: Side;
  sessions: VideoSession[];
}) {
  const rows = getRelayContributions(sessions, side);
  return (
    <Card>
      <CardHeader>
        <CardTitle>{name}</CardTitle>
        <CardDescription>
          Touches within each leg, including penalty points. Unrecorded legs use
          tagged scores.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Fencer</TableHead>
              <TableHead className="text-right">Legs recorded</TableHead>
              <TableHead className="text-right">For</TableHead>
              <TableHead className="text-right">Against</TableHead>
              <TableHead className="text-right">+/−</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.name}>
                <TableCell>
                  <Link
                    href={`/fencers/${encodeURIComponent(row.name)}`}
                    className="font-medium hover:underline"
                  >
                    {row.name}
                  </Link>
                </TableCell>
                <TableCell className="text-right">{row.legs}</TableCell>
                <TableCell className="text-right tabular-nums">
                  {row.scored}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {row.conceded}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {row.scored > row.conceded ? "+" : ""}
                  {row.scored - row.conceded}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
