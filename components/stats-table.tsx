import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { StatRow } from "@/lib/stats";

function pct(value: number, sum: number): string {
  if (sum === 0) return "";
  return ` (${Math.round((value / sum) * 100)}%)`;
}

/** A signed number, green above zero and red below; a dash when there is none. */
export function SignedStat({ value, digits = 0 }: { value: number | null; digits?: number }) {
  if (value == null) return "\u2013";
  return (
    <span
      className={
        value > 0
          ? "text-green-600 dark:text-green-400"
          : value < 0
            ? "text-red-600 dark:text-red-400"
            : ""
      }
    >
      {value > 0 ? "+" : ""}
      {value.toFixed(digits)}
    </span>
  );
}

export function StatsTable({ rows }: { rows: StatRow[] }) {
  const sumFor = rows.reduce((s, r) => s + r.hitsFor, 0);
  const sumAgainst = rows.reduce((s, r) => s + r.hitsAgainst, 0);
  const sumTotal = rows.reduce((s, r) => s + r.total, 0);

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="text-left">Category</TableHead>
          <TableHead className="text-right">For</TableHead>
          <TableHead className="text-right">Against</TableHead>
          <TableHead className="text-right">Total</TableHead>
          <TableHead className="text-right">Diff</TableHead>
          <TableHead className="text-right">Win %</TableHead>
          <TableHead className="text-right">EV</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => (
          <TableRow key={row.category}>
            <TableCell>{row.label}</TableCell>
            <TableCell className="text-right tabular-nums">
              {row.hitsFor}{pct(row.hitsFor, sumFor)}
            </TableCell>
            <TableCell className="text-right tabular-nums">
              {row.hitsAgainst}{pct(row.hitsAgainst, sumAgainst)}
            </TableCell>
            <TableCell className="text-right tabular-nums">
              {row.total}{pct(row.total, sumTotal)}
            </TableCell>
            <TableCell className="text-right tabular-nums">
              <SignedStat value={row.differential} />
            </TableCell>
            <TableCell className="text-right tabular-nums">
              {row.winRate != null ? `${Math.round(row.winRate * 100)}%` : "\u2013"}
            </TableCell>
            <TableCell className="text-right tabular-nums">
              <SignedStat value={row.expectedValue} digits={2} />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
