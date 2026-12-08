"use client";

import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import styles from "./mosaic-cell.module.css";

export const MOSAIC_OUTCOMES = [
  { key: "scored", label: "Scored", color: "var(--chart-2)" },
  { key: "received", label: "Received", color: "var(--chart-5)" },
] as const;

export function formatShare(count: number, total: number) {
  return total > 0 ? `${Math.round(count / total * 100)}%` : "—";
}

interface MosaicCellProps {
  /** The column the cell sits in, e.g. "Offense". */
  context: string;
  /** The outcome the cell counts, e.g. "Scored". */
  label: string;
  count: number;
  color: string;
  /** Extra lines for the tooltip and the expanded cell. */
  details: string[];
  /** Shown beside the count when the cell is wide but too short to expand. */
  summary?: string;
  className?: string;
}

/**
 * One cell of a mosaic. The parent must be a flex container with a fixed size
 * along its main axis: each cell grows in proportion to its count.
 */
export function MosaicCell({ context, label, count, color, details, summary, className }: MosaicCellProps) {
  if (count === 0) return null;

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <div
          role="img"
          tabIndex={0}
          aria-label={`${context}, ${label.toLowerCase()}: ${count} touches, ${details.join(", ")}`}
          className={cn(styles.cell, summary && styles.withSummary, "relative min-h-0 min-w-0 w-full focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring", className)}
          style={{
            flex: `${count} 0 0`,
            background: `color-mix(in srgb, ${color} 26%, var(--card))`,
          }}
        >
          <div aria-hidden="true" className={cn(styles.count, "absolute inset-0 items-center justify-center text-xs tabular-nums")}>{count}</div>
          {summary && (
            <div aria-hidden="true" className={cn(styles.summary, "absolute inset-0 items-center justify-center gap-1.5 px-2 text-xs")}>
              <span className="font-semibold tabular-nums">{count}</span>
              <span className="truncate">{summary}</span>
            </div>
          )}
          <div aria-hidden="true" className={cn(styles.details, "absolute inset-0 flex-col justify-center p-3")}>
            <span className="text-xs font-medium">{label}</span>
            <span className="mb-2 text-lg font-semibold tabular-nums">{count}</span>
            {details.map((detail) => (
              <span key={detail} className="text-xs">{detail}</span>
            ))}
          </div>
        </div>
      </TooltipTrigger>
      <TooltipContent>
        <div className="flex flex-col gap-1">
          <span>{context} · {label} · {count} touches</span>
          {details.map((detail) => (
            <span key={detail}>{detail}</span>
          ))}
        </div>
      </TooltipContent>
    </Tooltip>
  );
}
