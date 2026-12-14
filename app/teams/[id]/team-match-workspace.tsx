"use client";

import { useState } from "react";
import Link from "next/link";
import { useTeamMatchQuery } from "@/hooks/use-team-matches";
import { useTeamScoreSheet } from "@/hooks/use-team-score-sheet";
import { ArrowLeft, Save } from "lucide-react";
import { RelaySubstitutionDialog } from "@/components/relay-substitution-dialog";
import { AppearanceMenu } from "@/components/appearance-menu";
import { BoutStats } from "@/components/bout-stats";
import { RelayScoreSheet } from "@/components/relay-score-sheet";
import { TeamContributions } from "@/components/team-contributions";
import { TeamMatchVideoField } from "@/components/team-match-video-field";
import { TeamScoreChart } from "@/components/team-score-chart";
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
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { getRelaySummary, type TeamMatchDetail } from "@/lib/team-relay";

function TeamMatchEditor({ detail }: { detail: TeamMatchDetail }) {
  const summary = getRelaySummary(detail);
  const [substitutionLeg, setSubstitutionLeg] = useState<number>();
  const [perspective, setPerspective] = useState("L");
  const allTags = detail.sessions.flatMap((session) => session.tags);
  const {
    formRef,
    rows,
    setRows,
    matchVideo,
    setMatchVideo,
    notes,
    setNotes,
    priority,
    setPriority,
    message,
    error,
    saving,
    dirty,
    save,
  } = useTeamScoreSheet(detail);
  return (
    <form ref={formRef} onSubmit={save} className="flex flex-col gap-6">
      <header className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-3 border-b bg-background/95 py-3 backdrop-blur">
        <Button asChild variant="ghost">
          <Link href="/teams">
            <ArrowLeft data-icon="inline-start" />
            Team relays
          </Link>
        </Button>
        <div className="flex items-center gap-2">
          <AppearanceMenu compact />
          <Button
            type="submit"
            disabled={saving || !dirty}
            title="Save score sheet (⌘/Ctrl+S)"
          >
            <Save data-icon="inline-start" />
            {saving ? "Saving…" : "Save score sheet"}
          </Button>
        </div>
      </header>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="eyebrow">Team match · 9-leg relay</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">
            {detail.match.leftTeam}{" "}
            <span className="text-muted-foreground">vs</span>{" "}
            {detail.match.rightTeam}
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">
            {[detail.match.boutDate, detail.match.event]
              .filter(Boolean)
              .join(" · ") || "Standard relay to 45"}
          </p>
        </div>
        <div className="flex flex-col items-end gap-2">
          <p className="text-4xl font-semibold tabular-nums tracking-tight">
            {summary.score.left}{" "}
            <span className="text-muted-foreground">–</span>{" "}
            {summary.score.right}
          </p>
          <Badge variant={summary.complete ? "default" : "secondary"}>
            {summary.complete
              ? summary.winner
                ? `${summary.winner === "L" ? detail.match.leftTeam : detail.match.rightTeam} wins${summary.score.left === summary.score.right ? " on priority" : ""}`
                : "Tied · select priority winner"
              : summary.awaitingPriority
                ? "Tied · select priority winner"
                : `${summary.recordedLegs} of 9 legs recorded`}
          </Badge>
        </div>
      </div>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {message && (
        <p role="status" className="text-sm text-muted-foreground">
          {message}
        </p>
      )}
      <Alert>
        <AlertDescription>
          Team scores carry over between legs. Individual results use only the
          touches in that leg. Recorded scores drive results; tactical
          statistics use the actions you tag.{" "}
          {dirty
            ? "You have unsaved changes; analysis below shows the saved match."
            : "Unrecorded legs use tagged scores provisionally."}
        </AlertDescription>
      </Alert>
      <TeamMatchVideoField
        video={matchVideo}
        onChange={setMatchVideo}
        disabled={saving}
      />
      <RelayScoreSheet
        detail={detail}
        rows={rows}
        onChange={setRows}
        disabled={saving}
        substitutionDisabled={dirty}
        onSubstitute={setSubstitutionLeg}
      />
      {substitutionLeg && (
        <RelaySubstitutionDialog
          detail={detail}
          leg={substitutionLeg}
          onClose={() => setSubstitutionLeg(undefined)}
        />
      )}
      <TeamScoreChart detail={detail} />
      <div className="grid gap-6 lg:grid-cols-2">
        <TeamContributions
          name={detail.match.leftTeam}
          side="L"
          sessions={detail.sessions}
        />
        <TeamContributions
          name={detail.match.rightTeam}
          side="R"
          sessions={detail.sessions}
        />
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Whole-match tactical analysis</CardTitle>
          <CardDescription>
            Actions from all nine legs, counted once. {allTags.length} tags
            across this match.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <Select value={perspective} onValueChange={setPerspective}>
            <SelectTrigger
              aria-label="Team analysis perspective"
              className="w-fit"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem value="L">{detail.match.leftTeam}</SelectItem>
                <SelectItem value="R">{detail.match.rightTeam}</SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
          <BoutStats
            tags={allTags}
            perspective={perspective === "L" ? "L" : "R"}
          />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Match notes</CardTitle>
          <CardDescription>
            Record lineup decisions, momentum shifts, and adjustments for the
            next match.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="match-notes">Analysis notes</FieldLabel>
              <Textarea
                id="match-notes"
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
                maxLength={20000}
                rows={5}
                disabled={saving}
                placeholder="What changed the match?"
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="priority-winner">
                Winner on priority (tied final score only)
              </FieldLabel>
              <Select
                value={priority}
                onValueChange={setPriority}
                disabled={saving}
              >
                <SelectTrigger id="priority-winner" className="w-full sm:w-72">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="none">No priority result</SelectItem>
                    <SelectItem value="L">{detail.match.leftTeam}</SelectItem>
                    <SelectItem value="R">{detail.match.rightTeam}</SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>
          </FieldGroup>
        </CardContent>
      </Card>
      <div className="flex items-center justify-between gap-3 pb-8">
        <p className="text-xs text-muted-foreground">
          Use Substitute on the score sheet before tagging or recording a leg.
        </p>
        <Button
          type="submit"
          disabled={saving || !dirty}
          title="Save score sheet (⌘/Ctrl+S)"
        >
          <Save data-icon="inline-start" />
          {saving ? "Saving…" : "Save score sheet"}
        </Button>
      </div>
    </form>
  );
}

export function TeamMatchWorkspace({
  initialDetail,
}: {
  initialDetail: TeamMatchDetail;
}) {
  const { data: detail = initialDetail } = useTeamMatchQuery(initialDetail);
  return (
    <main className="app-canvas min-h-screen bg-background">
      <div className="container mx-auto max-w-6xl px-5 sm:px-8">
        <TeamMatchEditor key={detail.match.id} detail={detail} />
      </div>
    </main>
  );
}
