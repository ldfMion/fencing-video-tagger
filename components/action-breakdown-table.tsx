import { SignedStat } from "@/components/stats-table";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { ActionBreakdownRow } from "@/lib/action-breakdown";

export function ActionBreakdownTable({ rows }: { rows: ActionBreakdownRow[] }) {
  const usedRows = rows.filter((row) => row.phrases > 0);
  if (usedRows.length === 0) return null;

  return (
    <div className="space-y-2">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="text-left">Action</TableHead>
            <TableHead className="text-right">Scored</TableHead>
            <TableHead className="text-right">Received</TableHead>
            <TableHead className="text-right">Phrases</TableHead>
            <TableHead className="text-right">EV</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {usedRows.map((row) => (
            <TableRow key={row.action}>
              <TableCell>{row.label}</TableCell>
              <TableCell className="text-right tabular-nums">{row.scored}</TableCell>
              <TableCell className="text-right tabular-nums">{row.received}</TableCell>
              <TableCell className="text-right tabular-nums">{row.phrases}</TableCell>
              <TableCell className="text-right tabular-nums">
                <SignedStat value={row.expectedValue} digits={2} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <p className="text-xs text-muted-foreground">
        Scored and Received count the touches where the action was the
        fencer&apos;s last. Phrases and EV cover every phrase the action was
        used in, including those that carried on after a parry.
      </p>
    </div>
  );
}
