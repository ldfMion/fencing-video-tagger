import {
  getAttackPath,
  getReceivingDefAlternative,
  getScoringDefAlternative,
  type AttackPath,
  type DefAlternative,
} from "@/lib/action-classifications";
import { computeStats, type MirrorPair, type StatRow } from "@/lib/stats";
import type { Side, Tag } from "@/lib/types";

export type AttackPathKey = AttackPath | "other";
type Winner = "attacker" | "defender";

interface ColumnDefinition {
  path: AttackPathKey;
  label: string;
  // What happened when each fencer got the touch. Missing when no action code
  // records that outcome.
  attackerScores?: string;
  defenderScores?: string;
  // Stats-table labels, for paths either fencer can win.
  rowLabels?: Record<Winner, string>;
}

interface GroupDefinition {
  defense: DefAlternative;
  attackingLabel: string;
  defendingLabel: string;
  columns: ColumnDefinition[];
}

const GROUPS: GroupDefinition[] = [
  {
    defense: "P",
    attackingLabel: "vs parry",
    defendingLabel: "Parry",
    columns: [
      { path: "first", label: "First attack", attackerScores: "attack lands" },
      {
        path: "continue",
        label: "Continues",
        attackerScores: "remise lands",
        defenderScores: "riposte beats the remise",
        rowLabels: { attacker: "Remise vs Riposte", defender: "Riposte vs Remise" },
      },
      {
        path: "recover",
        label: "Recovers",
        attackerScores: "counter-riposte lands",
        defenderScores: "riposte beats the parry",
        rowLabels: {
          attacker: "Counter-riposte vs Riposte",
          defender: "Riposte vs Counter-riposte",
        },
      },
      {
        path: "other",
        label: "Other",
        defenderScores: "riposte renewals and deeper exchanges",
      },
    ],
  },
  {
    defense: "C",
    attackingLabel: "vs counter-attack",
    defendingLabel: "Counter-attack",
    columns: [
      {
        path: "first",
        label: "First attack",
        attackerScores: "attack lands",
        defenderScores: "attack is countered",
        rowLabels: {
          attacker: "Direct Attack vs Counter Attack",
          defender: "Counter Attack vs Direct Attack",
        },
      },
      {
        path: "counter-time",
        label: "Counter-time",
        attackerScores: "counter-time lands",
        defenderScores: "counter-attack beats the counter-time",
        rowLabels: {
          attacker: "Counter-time vs Counter Attack",
          defender: "Counter Attack vs Counter-time",
        },
      },
      {
        path: "other",
        label: "Other",
        defenderScores: "counter-attacker scores with a later action",
      },
    ],
  },
  {
    defense: "AP",
    attackingLabel: "vs attack on prep",
    defendingLabel: "Attack on prep",
    columns: [
      {
        path: "first",
        label: "Finishes attack",
        attackerScores: "attack lands",
        defenderScores: "attack on prep lands",
        rowLabels: {
          attacker: "Direct Attack vs Attack on Prep",
          defender: "Attack on Prep vs Direct Attack",
        },
      },
      {
        path: "parry",
        label: "Parries",
        attackerScores: "parry-riposte lands",
        defenderScores: "attack on prep beats the parry",
        rowLabels: {
          attacker: "Parry vs Attack on Prep",
          defender: "Attack on Prep vs Parry",
        },
      },
      {
        path: "line",
        label: "Line",
        attackerScores: "attack beats the line",
        defenderScores: "line lands",
        rowLabels: { attacker: "Attack vs Line", defender: "Line vs Attack" },
      },
      {
        path: "other",
        label: "Other",
        defenderScores: "attack on prep renewal lands",
      },
    ],
  },
];

interface ClassifiedTouch {
  defense: DefAlternative;
  path: AttackPathKey;
  winner: Winner;
}

// Touches with no defense on either side (A-A, cards, back line) have no path.
function classifyTouch(tag: Tag): ClassifiedTouch | null {
  if (!tag.action) return null;
  const receivingDefense = getReceivingDefAlternative(tag.action);
  const defense = receivingDefense ?? getScoringDefAlternative(tag.action);
  if (!defense) return null;
  return {
    defense,
    path: getAttackPath(tag.action) ?? "other",
    winner: receivingDefense ? "attacker" : "defender",
  };
}

// --- Stats table ---

const rowCategory = (defense: DefAlternative, path: AttackPathKey, winner: Winner) =>
  `${defense}_${path}_${winner}`;

const MIRROR_PAIRS: MirrorPair[] = GROUPS.flatMap(({ defense, columns }) =>
  columns.flatMap(({ path, rowLabels }) =>
    rowLabels
      ? [
          {
            category: rowCategory(defense, path, "attacker"),
            categoryLabel: rowLabels.attacker,
            mirror: rowCategory(defense, path, "defender"),
            mirrorLabel: rowLabels.defender,
          },
        ]
      : [],
  ),
);

/** One row per attack path and winner, for every path either fencer can win. */
export function computeAttackPathStats(tags: Tag[], perspective: Side): StatRow[] {
  return computeStats(
    tags,
    (tag) => {
      const touch = classifyTouch(tag);
      return touch && rowCategory(touch.defense, touch.path, touch.winner);
    },
    MIRROR_PAIRS,
    perspective,
  );
}

// --- Mosaic panels ---

export type AttackPathRole = "attacking" | "defending";

export interface AttackPathColumn {
  path: AttackPathKey;
  label: string;
  scored: number;
  received: number;
  total: number;
  scoredLabel?: string;
  receivedLabel?: string;
}

export interface AttackPathGroup {
  defense: DefAlternative;
  label: string;
  total: number;
  columns: AttackPathColumn[];
}

export interface AttackPathPanel {
  role: AttackPathRole;
  total: number;
  groups: AttackPathGroup[];
}

export interface AttackPathPanels {
  attacking: AttackPathPanel;
  defending: AttackPathPanel;
}

function createPanel(role: AttackPathRole): AttackPathPanel {
  const attacking = role === "attacking";
  return {
    role,
    total: 0,
    groups: GROUPS.map((group) => ({
      defense: group.defense,
      label: attacking ? group.attackingLabel : group.defendingLabel,
      total: 0,
      columns: group.columns.map((column) => ({
        path: column.path,
        label: column.label,
        scored: 0,
        received: 0,
        total: 0,
        scoredLabel: attacking ? column.attackerScores : column.defenderScores,
        receivedLabel: attacking ? column.defenderScores : column.attackerScores,
      })),
    })),
  };
}

/**
 * Every touch with a defense in it, split by who attacked: `attacking` holds
 * the exchanges where the perspective fencer attacked, `defending` the ones
 * where the opponent did. Each is grouped by defense, then by attack path.
 */
export function computeAttackPathPanels(
  tags: Tag[],
  perspective: Side,
): AttackPathPanels {
  const panels: AttackPathPanels = {
    attacking: createPanel("attacking"),
    defending: createPanel("defending"),
  };

  for (const tag of tags) {
    if (!tag.side) continue;
    const touch = classifyTouch(tag);
    if (!touch) continue;

    const scored = tag.side === perspective;
    const perspectiveAttacked = scored === (touch.winner === "attacker");
    const panel = perspectiveAttacked ? panels.attacking : panels.defending;
    const group = panel.groups.find(({ defense }) => defense === touch.defense);
    const column = group?.columns.find(({ path }) => path === touch.path);
    if (!group || !column) continue;

    column[scored ? "scored" : "received"]++;
    column.total++;
    group.total++;
    panel.total++;
  }

  return panels;
}

// --- First attack against a parry ---

export interface FirstAttackRate {
  landed: number;
  attempts: number;
  rate: number | null;
}

export interface FirstAttackStats {
  attacking: FirstAttackRate;
  defending: FirstAttackRate;
}

/**
 * How often the first attack lands against a parry. It has no stats-table row
 * because no action code records the parry winning on the first attack: every
 * riposte code names what the attacker did next.
 */
export function getFirstAttackStats(panels: AttackPathPanels): FirstAttackStats {
  const toRate = (panel: AttackPathPanel, outcome: "scored" | "received") => {
    const group = panel.groups.find(({ defense }) => defense === "P");
    const landed =
      group?.columns.find(({ path }) => path === "first")?.[outcome] ?? 0;
    const attempts = group?.total ?? 0;
    return { landed, attempts, rate: attempts > 0 ? landed / attempts : null };
  };

  return {
    attacking: toRate(panels.attacking, "scored"),
    defending: toRate(panels.defending, "received"),
  };
}
