"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  useCreateTeamMatch,
  useFencerNamesQuery,
} from "@/hooks/use-team-matches";
import { FencerCombobox } from "@/components/fencer-combobox";
import { NameCombobox } from "@/components/name-combobox";
import { TeamMatchVideoField } from "@/components/team-match-video-field";
import type { TeamMatchVideo } from "@/lib/team-relay";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Field,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { TeamMatchDraftSchema } from "@/lib/team-relay";

function RosterFields({
  side,
  startingSlot,
  fencerNames,
  teamNames,
}: {
  side: string;
  startingSlot: number;
  fencerNames: string[];
  teamNames: string[];
}) {
  const [team, setTeam] = useState("");
  const [roster, setRoster] = useState(["", "", ""]);
  return (
    <FieldSet>
      <FieldLegend>
        {side === "left" ? "Team A · slots 1–3" : "Team B · slots 4–6"}
      </FieldLegend>
      <FieldGroup>
        <Field>
          <NameCombobox
            id={`${side}-team`}
            name={`${side}-team`}
            label="Team name"
            placeholder="Select or enter team…"
            value={team}
            onChange={setTeam}
            names={teamNames}
            inline={false}
          />
        </Field>
        {[0, 1, 2].map((index) => (
          <Field key={index}>
            <FencerCombobox
              id={`${side}-${index}`}
              name={`${side}-${index}`}
              label={`Fencer ${startingSlot + index}`}
              placeholder="Select or enter fencer…"
              value={roster[index]}
              onChange={(name) =>
                setRoster((current) =>
                  current.map((value, position) =>
                    position === index ? name : value,
                  ),
                )
              }
              names={fencerNames}
              inline={false}
            />
          </Field>
        ))}
      </FieldGroup>
    </FieldSet>
  );
}

function NewTeamMatchForm({
  creation,
  onOpenChange,
  fencerNames,
  teamNames,
}: {
  creation: ReturnType<typeof useCreateTeamMatch>;
  onOpenChange: (open: boolean) => void;
  fencerNames: string[];
  teamNames: string[];
}) {
  const { data: savedFencerNames = fencerNames } =
    useFencerNamesQuery(fencerNames);
  const router = useRouter();
  const isSaving = creation.isPending;
  const [video, setVideo] = useState<TeamMatchVideo>();
  const [error, setError] = useState<string>();
  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const value = (name: string) => String(data.get(name) ?? "").trim();
    const draft = TeamMatchDraftSchema.safeParse({
      leftTeam: value("left-team"),
      rightTeam: value("right-team"),
      leftRoster: [0, 1, 2].map((index) => value(`left-${index}`)),
      rightRoster: [0, 1, 2].map((index) => value(`right-${index}`)),
      boutDate: value("date") || undefined,
      event: value("event"),
    });
    if (!draft.success) {
      setError(draft.error.issues[0].message);
      return;
    }
    setError(undefined);
    try {
      const detail = await creation.mutateAsync({ draft: draft.data, video });
      onOpenChange(false);
      router.push(`/teams/${detail.match.id}`);
    } catch (error) {
      setError(
        error instanceof Error ? error.message : "Could not create the match.",
      );
    }
  }
  return (
    <>
      <DialogHeader>
        <DialogTitle>New team relay</DialogTitle>
        <DialogDescription>
          Set the starting lineups. The nine bouts follow the standard relay
          order.
        </DialogDescription>
      </DialogHeader>
      <form onSubmit={handleSubmit} className="flex flex-col gap-6">
        <div className="grid gap-6 sm:grid-cols-2">
          <RosterFields
            side="left"
            startingSlot={1}
            fencerNames={savedFencerNames}
            teamNames={teamNames}
          />
          <RosterFields
            side="right"
            startingSlot={4}
            fencerNames={savedFencerNames}
            teamNames={teamNames}
          />
        </div>
        <FieldGroup className="sm:flex-row">
          <Field>
            <FieldLabel htmlFor="team-date">Date</FieldLabel>
            <Input id="team-date" name="date" type="date" />
          </Field>
          <Field>
            <FieldLabel htmlFor="team-event">Event / round</FieldLabel>
            <Input
              id="team-event"
              name="event"
              maxLength={300}
              placeholder="e.g. World Cup · Quarterfinal"
            />
          </Field>
        </FieldGroup>
        <TeamMatchVideoField
          video={video}
          onChange={setVideo}
          disabled={isSaving}
        />
        <p className="text-xs text-muted-foreground">
          Open any leg to tag actions. Manage substitutions on the match score
          sheet. Each leg contributes to the two fencers’ individual statistics.
        </p>
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={isSaving}
          >
            Cancel
          </Button>
          <Button type="submit" disabled={isSaving}>
            {isSaving ? "Creating…" : "Create team match"}
          </Button>
        </DialogFooter>
      </form>
    </>
  );
}

export function NewTeamMatchDialog({
  open,
  onOpenChange,
  fencerNames,
  teamNames,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  fencerNames: string[];
  teamNames: string[];
}) {
  const creation = useCreateTeamMatch();
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!creation.isPending) onOpenChange(next);
      }}
    >
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-2xl">
        <NewTeamMatchForm
          creation={creation}
          key={open ? "open" : "closed"}
          onOpenChange={onOpenChange}
          fencerNames={fencerNames}
          teamNames={teamNames}
        />
      </DialogContent>
    </Dialog>
  );
}
