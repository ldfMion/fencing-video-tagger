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
