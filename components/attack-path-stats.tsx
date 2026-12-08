import { StatsTable } from "@/components/stats-table";
import type { FirstAttackRate, FirstAttackStats } from "@/lib/attack-paths";
import type { StatRow } from "@/lib/stats";

function formatRate({ landed, attempts, rate }: FirstAttackRate): string {
  if (rate == null) return "–";
  return `${landed} of ${attempts} (${Math.round(rate * 100)}%)`;
}

interface AttackPathStatsProps {
  rows: StatRow[];
  firstAttack: FirstAttackStats;
}

export function AttackPathStats({ rows, firstAttack }: AttackPathStatsProps) {
  const playedRows = rows.filter((row) => row.total > 0);
  const hasFirstAttacks =
    firstAttack.attacking.attempts > 0 || firstAttack.defending.attempts > 0;

  if (playedRows.length === 0 && !hasFirstAttacks) return null;

  return (
    <div className="space-y-2">
      {playedRows.length > 0 && <StatsTable rows={playedRows} />}
      {hasFirstAttacks && (
        <p className="text-xs text-muted-foreground">
          Attack lands first time against a parry: for{" "}
          <span className="tabular-nums">{formatRate(firstAttack.attacking)}</span>
          , against{" "}
          <span className="tabular-nums">{formatRate(firstAttack.defending)}</span>
        </p>
      )}
    </div>
  );
}
