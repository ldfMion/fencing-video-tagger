import type { ActionCode } from "@/lib/types";

export type TacticalIntent = "offense" | "defense";
export type DefAlternative = "P" | "C" | "AP";
// How an attack played out against the defense it met, whoever scored:
// - "first": decided on the first attack (it landed, or the defense beat it)
// - "continue": parried, and the attacker kept attacking
// - "recover": parried, and the attacker went back to parry the riposte
// - "counter-time": the attacker drew the counter-attack to act on it
// - "parry": the attacker tried to parry the attack on prep
// - "line": the defense was a point in line
export type AttackPath =
  | "first"
  | "continue"
  | "recover"
  | "counter-time"
  | "parry"
  | "line";

// A defensive touch always names the defense the scorer used. An offensive
// touch names the defense the opponent tried, except when the opponent was
// also attacking (A-A).
type ActionClassification =
  | {
      tacticalIntent: "defense";
      scoringDefAlt: DefAlternative;
      receivingDefAlt?: never;
      attackPath?: AttackPath;
    }
  | {
      tacticalIntent: "offense";
      scoringDefAlt?: never;
      receivingDefAlt?: DefAlternative;
      attackPath?: AttackPath;
    }
  | {
      tacticalIntent: null;
      scoringDefAlt?: never;
      receivingDefAlt?: never;
      attackPath?: never;
    };

/**
 * All classification dimensions for each ActionCode in a single lookup,
 * sorted alphabetically to match ACTION_CODES in types.ts.
 *
 * - tacticalIntent: offense or defense (null for cards and back line)
 * - scoringDefAlt: for defensive actions, what defense the scoring fencer used
 * - receivingDefAlt: for offensive actions, what defense the non-scoring fencer attempted
 * - attackPath: how the attack played out against that defense. A code that
 *   doesn't name what the receiver did means the receiver parried and missed
 *   their riposte, so R,R is a missed counter-riposte, C,R a missed
 *   counter-time and AP,R a missed parry-riposte. Unset when the exchange
 *   went deeper (CCR) or fits no path (Cc-AP, C,PR-R); those touches count
 *   as "other" within their defense.
 */
const CLASSIFICATIONS: Record<ActionCode, ActionClassification> = {
  "A,R": { tacticalIntent: "offense", receivingDefAlt: "P", attackPath: "continue" },
  "A,R,R": { tacticalIntent: "offense", receivingDefAlt: "P", attackPath: "continue" },
  "A,R-P": { tacticalIntent: "offense", receivingDefAlt: "P", attackPath: "continue" },
  "A-A": { tacticalIntent: "offense" },
  "A-AP": { tacticalIntent: "offense", receivingDefAlt: "AP", attackPath: "first" },
  "A-Cc": { tacticalIntent: "offense", receivingDefAlt: "C", attackPath: "first" },
  "A-Csh": { tacticalIntent: "offense", receivingDefAlt: "C", attackPath: "first" },
  "A-D": { tacticalIntent: "offense", receivingDefAlt: "P", attackPath: "first" },
  "A-L": { tacticalIntent: "offense", receivingDefAlt: "AP", attackPath: "line" },
  "A-P": { tacticalIntent: "offense", receivingDefAlt: "P", attackPath: "first" },
  "AN-P": { tacticalIntent: "defense", scoringDefAlt: "P", attackPath: "recover" },
  "AN-R": { tacticalIntent: "defense", scoringDefAlt: "P", attackPath: "continue" },
  "AN,R": { tacticalIntent: "defense", scoringDefAlt: "P", attackPath: "recover" },
  "AP-A": { tacticalIntent: "defense", scoringDefAlt: "AP", attackPath: "first" },
  "AP-P": { tacticalIntent: "defense", scoringDefAlt: "AP", attackPath: "parry" },
  "AP,R": { tacticalIntent: "defense", scoringDefAlt: "AP", attackPath: "parry" },
  "AR,R": { tacticalIntent: "offense", receivingDefAlt: "P", attackPath: "continue" },
  bl: { tacticalIntent: null },
  "Cc-A": { tacticalIntent: "defense", scoringDefAlt: "C", attackPath: "first" },
  "Cc-AP": { tacticalIntent: "defense", scoringDefAlt: "C" },
  "Cc-CT": { tacticalIntent: "defense", scoringDefAlt: "C", attackPath: "counter-time" },
  "CCR,R": { tacticalIntent: "defense", scoringDefAlt: "P" },
  "CCR-R": { tacticalIntent: "defense", scoringDefAlt: "P" },
  "CCR-P": { tacticalIntent: "defense", scoringDefAlt: "P" },
  "C,R": { tacticalIntent: "defense", scoringDefAlt: "C", attackPath: "counter-time" },
  "C,R,R": { tacticalIntent: "defense", scoringDefAlt: "C", attackPath: "counter-time" },
  "CR,R": { tacticalIntent: "offense", receivingDefAlt: "P", attackPath: "recover" },
  "CR,R,R,R": { tacticalIntent: "offense", receivingDefAlt: "P", attackPath: "recover" },
  "CR-P": { tacticalIntent: "offense", receivingDefAlt: "P", attackPath: "recover" },
  "CR-R": { tacticalIntent: "offense", receivingDefAlt: "P", attackPath: "recover" },
  "Csh-A": { tacticalIntent: "defense", scoringDefAlt: "C", attackPath: "first" },
  "CT-R": { tacticalIntent: "offense", receivingDefAlt: "C", attackPath: "counter-time" },
  "CT-P": { tacticalIntent: "offense", receivingDefAlt: "C", attackPath: "counter-time" },
  "CT,R": { tacticalIntent: "offense", receivingDefAlt: "C", attackPath: "counter-time" },
  "CT,R,R": { tacticalIntent: "offense", receivingDefAlt: "C", attackPath: "counter-time" },
  "C,R-CT": { tacticalIntent: "defense", scoringDefAlt: "C", attackPath: "counter-time" },
  "C,PR-R": { tacticalIntent: "defense", scoringDefAlt: "C" },
  "L-A": { tacticalIntent: "defense", scoringDefAlt: "AP", attackPath: "line" },
  "R,R": { tacticalIntent: "defense", scoringDefAlt: "P", attackPath: "recover" },
  "R,R,R": { tacticalIntent: "defense", scoringDefAlt: "P", attackPath: "recover" },
  "R-AP,P": { tacticalIntent: "offense", receivingDefAlt: "AP", attackPath: "parry" },
  "R-AP,R": { tacticalIntent: "offense", receivingDefAlt: "AP", attackPath: "parry" },
  "R-CT,R": { tacticalIntent: "defense", scoringDefAlt: "C", attackPath: "counter-time" },
  "R-P": { tacticalIntent: "defense", scoringDefAlt: "P", attackPath: "recover" },
  "R-R": { tacticalIntent: "defense", scoringDefAlt: "P", attackPath: "continue" },
  rc: { tacticalIntent: null },
  yc: { tacticalIntent: null },
};

export const ACTION_TYPES = [
  "attack",
  "parry-riposte",
  "counter-attack",
  "attack-on-prep",
  "line",
  "remise",
  "counter-riposte",
  "riposte-remise",
  "counter-time",
] as const;
export type ActionType = (typeof ACTION_TYPES)[number];

export interface PhraseActions {
  scorer: ActionType[];
  receiver: ActionType[];
}

const phrase = (scorer: ActionType[], receiver: ActionType[]): PhraseActions => ({
  scorer,
  receiver,
});

/**
 * The actions each fencer used in the phrase, first to last, as the code
 * implies them: a riposte implies the attack it answered, a counter-riposte
 * the attack and the riposte before it.
 *
 * - An answering attack (AN) and a distance defense (A-D) count as a parry.
 * - "remise" is the attack's renewal; "riposte-remise" renews any riposte.
 *   Renewals of a counter-attack, attack on prep or counter-time stay with
 *   their parent action.
 * - Parrying a riposte is a counter-riposte whoever does it, so CCR and the
 *   second parry in CR-P or CT-P are counter-ripostes too.
 * - A receiver the code doesn't name parried and missed their riposte.
 * - Parrying a counter-attack is a counter-time, which is not also an attack.
 *
 * Null for cards and back line, which have no fencing action.
 */
const PHRASES: Record<ActionCode, PhraseActions | null> = {
  "A,R": phrase(["attack", "remise"], ["parry-riposte"]),
  "A,R,R": phrase(["attack", "remise"], ["parry-riposte"]),
  "A,R-P": phrase(["attack", "remise"], ["parry-riposte"]),
  "A-A": phrase(["attack"], ["attack"]),
  "A-AP": phrase(["attack"], ["attack-on-prep"]),
  "A-Cc": phrase(["attack"], ["counter-attack"]),
  "A-Csh": phrase(["attack"], ["counter-attack"]),
  "A-D": phrase(["attack"], ["parry-riposte"]),
  "A-L": phrase(["attack"], ["line"]),
  "A-P": phrase(["attack"], ["parry-riposte"]),
  "AN-P": phrase(["parry-riposte"], ["attack", "counter-riposte"]),
  "AN-R": phrase(["parry-riposte"], ["attack", "remise"]),
  "AN,R": phrase(["parry-riposte", "riposte-remise"], ["attack", "counter-riposte"]),
  "AP-A": phrase(["attack-on-prep"], ["attack"]),
  "AP-P": phrase(["attack-on-prep"], ["parry-riposte"]),
  "AP,R": phrase(["attack-on-prep"], ["parry-riposte"]),
  "AR,R": phrase(["attack", "remise"], ["parry-riposte"]),
  bl: null,
  "Cc-A": phrase(["counter-attack"], ["attack"]),
  "Cc-AP": phrase(["counter-attack"], ["attack-on-prep"]),
  "Cc-CT": phrase(["counter-attack"], ["counter-time"]),
  "CCR,R": phrase(
    ["parry-riposte", "counter-riposte", "riposte-remise"],
    ["attack", "counter-riposte"],
  ),
  "CCR-R": phrase(
    ["parry-riposte", "counter-riposte"],
    ["attack", "counter-riposte", "riposte-remise"],
  ),
  "CCR-P": phrase(["parry-riposte", "counter-riposte"], ["attack", "counter-riposte"]),
  "C,R": phrase(["counter-attack"], ["counter-time"]),
  "C,R,R": phrase(["counter-attack"], ["counter-time"]),
  "CR,R": phrase(
    ["attack", "counter-riposte", "riposte-remise"],
    ["parry-riposte", "counter-riposte"],
  ),
  "CR,R,R,R": phrase(
    ["attack", "counter-riposte", "riposte-remise"],
    ["parry-riposte", "counter-riposte"],
  ),
  "CR-P": phrase(["attack", "counter-riposte"], ["parry-riposte", "counter-riposte"]),
  "CR-R": phrase(["attack", "counter-riposte"], ["parry-riposte", "riposte-remise"]),
  "Csh-A": phrase(["counter-attack"], ["attack"]),
  "CT-R": phrase(["counter-time"], ["counter-attack"]),
  "CT-P": phrase(["counter-time"], ["counter-attack", "counter-riposte"]),
  "CT,R": phrase(["counter-time"], ["counter-attack", "counter-riposte"]),
  "CT,R,R": phrase(["counter-time"], ["counter-attack", "counter-riposte"]),
  "C,R-CT": phrase(["counter-attack"], ["counter-time"]),
  "C,PR-R": phrase(["counter-attack", "parry-riposte"], ["attack", "remise"]),
  "L-A": phrase(["line"], ["attack"]),
  "R,R": phrase(["parry-riposte", "riposte-remise"], ["attack", "counter-riposte"]),
  "R,R,R": phrase(["parry-riposte", "riposte-remise"], ["attack", "counter-riposte"]),
  "R-AP,P": phrase(["parry-riposte"], ["attack-on-prep", "counter-riposte"]),
  "R-AP,R": phrase(["parry-riposte"], ["attack-on-prep"]),
  "R-CT,R": phrase(["counter-attack", "counter-riposte"], ["counter-time"]),
  "R-P": phrase(["parry-riposte"], ["attack", "counter-riposte"]),
  "R-R": phrase(["parry-riposte"], ["attack", "remise"]),
  rc: null,
  yc: null,
};

export function getPhraseActions(action: ActionCode): PhraseActions | null {
  return PHRASES[action];
}

export function getTacticalIntent(action: ActionCode): TacticalIntent | null {
  return CLASSIFICATIONS[action].tacticalIntent;
}

/**
 * The tactical intent of the fencer who was hit. Usually the opposite of the
 * scorer's, but when the opponent was also attacking (A-A) both were on offense.
 */
export function getReceivingTacticalIntent(
  action: ActionCode,
): TacticalIntent | undefined {
  const { tacticalIntent, receivingDefAlt } = CLASSIFICATIONS[action];
  if (tacticalIntent === "defense") return "offense";
  if (tacticalIntent === "offense") return receivingDefAlt ? "defense" : "offense";
  return undefined;
}

export function getScoringDefAlternative(
  action: ActionCode,
): DefAlternative | undefined {
  return CLASSIFICATIONS[action].scoringDefAlt;
}

export function getReceivingDefAlternative(
  action: ActionCode,
): DefAlternative | undefined {
  return CLASSIFICATIONS[action].receivingDefAlt;
}

export function getAttackPath(action: ActionCode): AttackPath | undefined {
  return CLASSIFICATIONS[action].attackPath;
}
