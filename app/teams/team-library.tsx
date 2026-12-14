"use client";

import { useState } from "react";
import Link from "next/link";
import {
  useDeleteTeamMatch,
  useTeamMatchesQuery,
} from "@/hooks/use-team-matches";
import { ArrowLeft, Plus, Trash2, Users } from "lucide-react";
import { AppearanceMenu } from "@/components/appearance-menu";
import { NewTeamMatchDialog } from "@/components/new-team-match-dialog";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useSessionsQuery } from "@/hooks/use-sessions-query";
import { getUniqueFencerNames } from "@/lib/fencer-name";
import { getRelaySummary, type TeamMatch } from "@/lib/team-relay";
import type { VideoSession } from "@/lib/types";

export function TeamLibrary({
  initialMatches,
  initialSessions,
  fencerNames,
}: {
  initialMatches: TeamMatch[];
  initialSessions: VideoSession[];
  fencerNames: string[];
}) {
  const { data: matches = [] } = useTeamMatchesQuery(initialMatches);
  const deletion = useDeleteTeamMatch();
  const isDeleting = deletion.isPending;
  const { sessions } = useSessionsQuery(initialSessions);
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<TeamMatch>();
  const [error, setError] = useState<string>();
  const [search, setSearch] = useState("");
  const filtered = [...matches]
    .sort((a, b) => b.lastModified - a.lastModified)
    .filter((match) =>
      [
        match.leftTeam,
        match.rightTeam,
        match.event,
        ...match.leftRoster,
        ...match.rightRoster,
      ]
        .join(" ")
        .toLowerCase()
        .includes(search.toLowerCase()),
    );
  async function handleDelete() {
    if (!deleting) return;
    try {
      await deletion.mutateAsync(deleting.id);
      setDeleting(undefined);
    } catch (error) {
      setError(
        error instanceof Error ? error.message : "Could not delete match.",
      );
    }
  }
  return (
    <main className="app-canvas min-h-screen bg-background">
      <div className="container mx-auto flex max-w-6xl flex-col gap-6 px-5 py-5 sm:px-8 sm:py-8">
        <header className="flex items-center justify-between gap-3 border-b pb-4">
          <Button asChild variant="ghost">
            <Link href="/">
              <ArrowLeft data-icon="inline-start" />
              Bout library
            </Link>
          </Button>
          <div className="flex items-center gap-2">
            <AppearanceMenu compact />
            <Button onClick={() => setCreating(true)}>
              <Plus data-icon="inline-start" />
              New team relay
            </Button>
          </div>
        </header>
        <div>
          <p className="eyebrow">Workspace</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">
            Team relays
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">
            One match, nine bouts. Follow the team score and each fencer’s
            contribution.
          </p>
        </div>
        <Input
          aria-label="Search team relays"
          placeholder="Search teams, fencers, or event…"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Users />
              Matches
            </CardTitle>
            <CardDescription>
              {filtered.length} team{" "}
              {filtered.length === 1 ? "match" : "matches"}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {filtered.length === 0 ? (
              <p className="py-8 text-center text-sm text-muted-foreground">
                {search
                  ? "No matches found."
                  : "Create your first team relay to set up the lineups and score sheet."}
              </p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Match</TableHead>
                    <TableHead>Team score</TableHead>
                    <TableHead>Progress</TableHead>
                    <TableHead>Date</TableHead>
                    <TableHead>
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filtered.map((match) => {
                    const summary = getRelaySummary({
                      match,
                      sessions: sessions.filter(
                        (session) => session.teamRelay?.matchId === match.id,
                      ),
                    });
                    return (
                      <TableRow key={match.id}>
                        <TableCell>
                          <Link
                            className="font-medium hover:underline"
                            href={`/teams/${match.id}`}
                          >
                            {match.leftTeam} vs {match.rightTeam}
                          </Link>
                          <p className="text-xs text-muted-foreground">
                            {match.event || "Team relay"}
                          </p>
                        </TableCell>
                        <TableCell className="tabular-nums">
                          {summary.score.left} – {summary.score.right}
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant={summary.complete ? "default" : "secondary"}
                          >
                            {summary.complete
                              ? "Complete"
                              : summary.awaitingPriority
                                ? "Awaiting priority"
                                : `${summary.recordedLegs}/9 recorded`}
                          </Badge>
                        </TableCell>
                        <TableCell>{match.boutDate || "—"}</TableCell>
                        <TableCell>
                          <Button
                            size="icon-sm"
                            variant="ghost"
                            aria-label={`Delete ${match.leftTeam} vs ${match.rightTeam}`}
                            onClick={() => {
                              setError(undefined);
                              setDeleting(match);
                            }}
                          >
                            <Trash2 />
                          </Button>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
        <NewTeamMatchDialog
          open={creating}
          onOpenChange={setCreating}
          fencerNames={fencerNames}
          teamNames={getUniqueFencerNames(
            matches.flatMap((match) => [match.leftTeam, match.rightTeam]),
          )}
        />
        <Dialog
          open={Boolean(deleting)}
          onOpenChange={(open) => {
            if (!open && !isDeleting) setDeleting(undefined);
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Delete team match?</DialogTitle>
              <DialogDescription>
                This deletes {deleting?.leftTeam} vs {deleting?.rightTeam}, all
                nine relay bouts, and their tags. Their contributions will be
                removed from individual statistics.
              </DialogDescription>
            </DialogHeader>
            {error && (
              <Alert variant="destructive">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
            <DialogFooter>
              <Button
                variant="outline"
                disabled={isDeleting}
                onClick={() => setDeleting(undefined)}
              >
                Cancel
              </Button>
              <Button
                variant="destructive"
                disabled={isDeleting}
                onClick={handleDelete}
              >
                {isDeleting ? "Deleting…" : "Delete match and bouts"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </main>
  );
}
