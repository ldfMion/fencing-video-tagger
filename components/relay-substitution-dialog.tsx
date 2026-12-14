"use client";

import { useState } from "react";
import {
  useFencerNamesQuery,
  useSubstituteRelayFencer,
} from "@/hooks/use-team-matches";
import { FencerCombobox } from "@/components/fencer-combobox";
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
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { RELAY_ORDER, type TeamMatchDetail } from "@/lib/team-relay";

export function RelaySubstitutionDialog({
  detail,
  leg,
  onClose,
}: {
  detail: TeamMatchDetail;
  leg: number;
  onClose: () => void;
}) {
  const pair = RELAY_ORDER[leg - 1];
  const [slot, setSlot] = useState(String(pair[0]));
  const [fencer, setFencer] = useState("");
  const substitution = useSubstituteRelayFencer();
  const saving = substitution.isPending;
  const [error, setError] = useState<string>();
  const { data: names = [] } = useFencerNamesQuery();
  const session = detail.sessions.find(
    (session) => session.teamRelay?.leg === leg,
  );
  const affectedLegs = RELAY_ORDER.flatMap((pair, index) =>
    index + 1 >= leg && (pair as readonly number[]).includes(Number(slot))
      ? [index + 1]
      : [],
  );
  async function substitute() {
    setError(undefined);
    try {
      await substitution.mutateAsync({
        matchId: detail.match.id,
        lastModified: detail.match.lastModified,
        slot: Number(slot),
        fromLeg: leg,
        fencer,
      });
      onClose();
    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : "Could not apply substitution.",
      );
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
    >
      <DialogContent
        onKeyDown={(event) => {
          if (
            event.key === "Enter" &&
            event.target instanceof HTMLInputElement
          ) {
            event.preventDefault();
            event.stopPropagation();
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>Substitute from leg {leg}</DialogTitle>
          <DialogDescription>
            Replace a fencer for this slot’s remaining legs. Earlier legs keep
            their original fencer and statistics.
          </DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="substitution-slot">Replace</FieldLabel>
            <Select
              value={slot}
              onValueChange={(value) => {
                setSlot(value);
                setFencer("");
              }}
              disabled={saving}
            >
              <SelectTrigger id="substitution-slot">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value={String(pair[0])}>
                    {detail.match.leftTeam} · {session?.leftFencer} (slot{" "}
                    {pair[0]})
                  </SelectItem>
                  <SelectItem value={String(pair[1])}>
                    {detail.match.rightTeam} · {session?.rightFencer} (slot{" "}
                    {pair[1]})
                  </SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          </Field>
          <Field>
            <FencerCombobox
              id="substitution-fencer"
              label="Incoming fencer"
              placeholder="Select or enter fencer…"
              names={names}
              value={fencer}
              onChange={setFencer}
              inline={false}
              disabled={saving}
            />
          </Field>
          <p className="text-xs text-muted-foreground">
            Applies to legs {affectedLegs.join(", ")}. Legs with tags or
            recorded results cannot be reassigned.
          </p>
        </FieldGroup>
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={saving}
            onClick={onClose}
          >
            Cancel
          </Button>
          <Button
            type="button"
            disabled={saving || !fencer.trim()}
            onClick={substitute}
          >
            {saving ? "Applying…" : "Apply substitution"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
