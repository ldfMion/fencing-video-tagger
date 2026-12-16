import {
  ACTION_TYPES,
  getPhraseActions,
  type ActionType,
} from "@/lib/action-classifications";
import type { Side, Tag } from "@/lib/types";

export interface ActionBreakdownRow {
  action: ActionType;
  label: string;
  /** Touches where this was the fencer's last action of the phrase. */
  scored: number;
  received: number;
  /** Phrases the fencer used the action in, including those that carried on. */
  phrasesWon: number;
  phrasesLost: number;
  phrases: number;
  /** (phrasesWon - phrasesLost) / phrases. */
  expectedValue: number | null;
}

const ACTION_LABELS: Record<ActionType, string> = {
  attack: "Attack",
  "parry-riposte": "Parry riposte",
  "counter-attack": "Counter attack",
  "attack-on-prep": "Attack on prep",
  line: "Line",
  remise: "Remise",
  "counter-riposte": "Counter riposte",
  "riposte-remise": "Riposte remise",
  "counter-time": "Counter time",
};

/**
 * One row per action type. A touch counts once as scored or received, under
 * the fencer's last action. Its outcome also counts toward the expected value
 * of every action the fencer used on the way there, so an attack that was
 * parried is not lost from the attack's record when the phrase carries on.
 */
export function computeActionBreakdown(
  tags: Tag[],
  perspective: Side,
): ActionBreakdownRow[] {
  const rows = new Map<ActionType, ActionBreakdownRow>(
    ACTION_TYPES.map((action) => [
      action,
      {
        action,
        label: ACTION_LABELS[action],
        scored: 0,
        received: 0,
        phrasesWon: 0,
        phrasesLost: 0,
        phrases: 0,
        expectedValue: null,
      },
    ]),
  );

  for (const tag of tags) {
    if (!tag.side || !tag.action) continue;
    const phrase = getPhraseActions(tag.action);
    if (!phrase) continue;

    const won = tag.side === perspective;
    const actions = won ? phrase.scorer : phrase.receiver;
    const last = rows.get(actions[actions.length - 1]);
    if (last) last[won ? "scored" : "received"]++;

    for (const action of new Set(actions)) {
      const row = rows.get(action);
      if (row) row[won ? "phrasesWon" : "phrasesLost"]++;
    }
  }

  return [...rows.values()].map((row) => {
    const phrases = row.phrasesWon + row.phrasesLost;
    return {
      ...row,
      phrases,
      expectedValue:
        phrases > 0 ? (row.phrasesWon - row.phrasesLost) / phrases : null,
    };
  });
}

export function formatExpectedValue(value: number | null): string {
  if (value == null) return "\u2013";
  return `${value > 0 ? "+" : ""}${value.toFixed(2)}`;
}
