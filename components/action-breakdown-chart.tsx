"use client";

import {
  PolarAngleAxis,
  PolarGrid,
  PolarRadiusAxis,
  Radar,
  RadarChart,
} from "recharts";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import { MOSAIC_OUTCOMES } from "@/components/mosaic-cell";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import {
  formatExpectedValue,
  type ActionBreakdownRow,
} from "@/lib/action-breakdown";
import { cn } from "@/lib/utils";

const [SCORED, RECEIVED] = MOSAIC_OUTCOMES;
const OUTCOME_COPY = {
  scored: {
    ...SCORED,
    title: "Scored by Action",
    description: "Touches scored, by the last action this fencer made",
  },
  received: {
    ...RECEIVED,
    title: "Received by Action",
    description: "Touches received, by the last action this fencer made",
  },
} as const;

function OutcomeRadar({
  rows,
  outcome,
  max,
}: {
  rows: ActionBreakdownRow[];
  outcome: keyof typeof OUTCOME_COPY;
  max: number;
}) {
  const { title, description, label, color } = OUTCOME_COPY[outcome];
  const config: ChartConfig = { [outcome]: { label, color } };

  return (
    <div className="rounded-lg border p-4">
      <p className="mb-1 text-sm font-medium">{title}</p>
      <p className="mb-3 text-xs text-muted-foreground">{description}</p>
      <ChartContainer config={config} className="h-[260px] w-full">
        <RadarChart data={rows}>
          <PolarGrid />
          <PolarAngleAxis dataKey="label" tick={{ fontSize: 10, fill: "currentColor" }} />
          {/* Both radars share one scale, so their shapes compare in size. */}
          <PolarRadiusAxis domain={[0, max]} tick={false} axisLine={false} />
          <Radar
            dataKey={outcome}
            fill={color}
            fillOpacity={0.35}
            stroke={color}
            strokeWidth={1.5}
          />
          <ChartTooltip content={<ChartTooltipContent />} />
        </RadarChart>
      </ChartContainer>
    </div>
  );
}

const EV_GRID = "grid grid-cols-[minmax(0,7.5rem)_1fr_2.75rem_3.5rem] items-center gap-x-3";

function ExpectedValueRow({ row }: { row: ActionBreakdownRow }) {
  const value = row.expectedValue ?? 0;
  const details = `EV ${formatExpectedValue(row.expectedValue)} · won ${row.phrasesWon}, lost ${row.phrasesLost} of ${row.phrases} ${row.phrases === 1 ? "phrase" : "phrases"}`;

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <div
          role="img"
          tabIndex={0}
          aria-label={`${row.label}: ${details}`}
          className={cn(EV_GRID, "rounded-sm py-1.5 hover:bg-muted/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring")}
        >
          <span className="truncate text-xs font-medium">{row.label}</span>
          <div className="relative h-3.5">
            <div className="absolute inset-y-[-6px] left-1/2 w-px -translate-x-1/2 bg-muted-foreground/50" />
            {value !== 0 && (
              <div
                className={cn(
                  "absolute inset-y-0 min-w-0.5 bg-chart-1",
                  value > 0 ? "left-1/2 rounded-r-[4px]" : "right-1/2 rounded-l-[4px]",
                )}
                style={{ width: `${Math.abs(value) * 50}%` }}
              />
            )}
          </div>
          <span className="text-right text-xs tabular-nums">{formatExpectedValue(row.expectedValue)}</span>
          <span className="text-right text-xs tabular-nums text-muted-foreground">{row.phrases}</span>
        </div>
      </TooltipTrigger>
      <TooltipContent>
        <div className="flex flex-col gap-1">
          <span>{row.label}</span>
          <span>{details}</span>
        </div>
      </TooltipContent>
    </Tooltip>
  );
}

function ExpectedValueBars({ rows }: { rows: ActionBreakdownRow[] }) {
  return (
    <TooltipProvider>
      <div className="rounded-lg border p-4 md:col-span-2">
        <p className="mb-1 text-sm font-medium">Action EV</p>
        <p className="mb-3 text-xs text-muted-foreground">
          How every phrase the action was used in turned out, including those
          that carried on after a parry
        </p>
        <div className={cn(EV_GRID, "pb-1 text-xs text-muted-foreground")}>
          <span />
          <span className="grid grid-cols-3 tabular-nums">
            <span>−1</span>
            <span className="text-center">0</span>
            <span className="text-right">+1</span>
          </span>
          <span className="text-right">EV</span>
          <span className="text-right">Phrases</span>
        </div>
        {rows.map((row) => (
          <ExpectedValueRow key={row.action} row={row} />
        ))}
      </div>
    </TooltipProvider>
  );
}

export function ActionBreakdownChart({ rows }: { rows: ActionBreakdownRow[] }) {
  const usedRows = rows.filter((row) => row.phrases > 0);
  if (usedRows.length === 0) return null;

  const max = Math.max(1, ...rows.flatMap((row) => [row.scored, row.received]));

  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
      <OutcomeRadar rows={rows} outcome="scored" max={max} />
      <OutcomeRadar rows={rows} outcome="received" max={max} />
      <ExpectedValueBars rows={usedRows} />
    </div>
  );
}
