"use client";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { TooltipProvider } from "@/components/ui/tooltip";
import { MOSAIC_OUTCOMES, MosaicCell, formatShare } from "@/components/mosaic-cell";
import type { AttackPathPanel, AttackPathPanels } from "@/lib/attack-paths";
import { cn } from "@/lib/utils";
import styles from "./attack-paths-chart.module.css";

const PANEL_COPY: Record<AttackPathPanel["role"], { title: string; description: string }> = {
  attacking: {
    title: "When attacking",
    description: "touches where this fencer attacked, grouped by the defense they met",
  },
  defending: {
    title: "When defending",
    description: "touches where the opponent attacked, grouped by the defense this fencer chose",
  },
};

const OUTCOME_LABEL_KEYS = { scored: "scoredLabel", received: "receivedLabel" } as const;

function AttackPathMosaic({ panel }: { panel: AttackPathPanel }) {
  const { title, description } = PANEL_COPY[panel.role];

  return (
    <figure className="flex flex-col gap-3">
      <figcaption>
        <p className="font-medium">{title}</p>
        <p className="text-xs text-muted-foreground">{panel.total} {description}</p>
      </figcaption>
      {panel.total === 0 ? (
        <p className="py-8 text-center text-sm text-muted-foreground">No tagged exchanges</p>
      ) : (
        <div className="flex w-full items-end gap-3" aria-label={`${title}: touch counts by defense, attack path and outcome`}>
          {panel.groups.filter((group) => group.total > 0).map((group) => (
            <div key={group.defense} className="min-w-0" style={{ flex: `${group.total} 0 0` }}>
              <div className="mb-0.5 border-b pb-1">
                <p className="text-xs font-semibold">{group.label}</p>
                <p className="whitespace-nowrap text-xs tabular-nums text-muted-foreground">{group.total} · {formatShare(group.total, panel.total)}</p>
              </div>
              <div className="flex gap-0.5">
                {group.columns.filter((column) => column.total > 0).map((column) => (
                  <div key={column.path} className="flex min-w-1.5 flex-col" style={{ flex: `${column.total} 0 0` }}>
                    <div className={cn(styles.head, "flex h-14 flex-col justify-end overflow-hidden pb-1")}>
                      <div className={styles.headText}>
                        <p className="text-xs font-medium leading-tight">{column.label}</p>
                        <p className="whitespace-nowrap text-xs tabular-nums text-muted-foreground">{column.total} · {formatShare(column.total, panel.total)}</p>
                      </div>
                    </div>
                    <div className="flex h-[280px] flex-col gap-0.5">
                      {MOSAIC_OUTCOMES.map((outcome) => {
                        const count = column[outcome.key];
                        const what = column[OUTCOME_LABEL_KEYS[outcome.key]];
                        return (
                          <MosaicCell
                            key={outcome.key}
                            context={`${group.label} · ${column.label}`}
                            label={outcome.label}
                            count={count}
                            color={outcome.color}
                            className="rounded-sm"
                            summary={what}
                            details={[
                              ...(what ? [what] : []),
                              `${formatShare(count, column.total)} of this path`,
                            ]}
                          />
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </figure>
  );
}

export function AttackPathsChart({ panels }: { panels: AttackPathPanels }) {
  return (
    <TooltipProvider>
      <Card>
        <CardHeader>
          <CardTitle>Attack Paths</CardTitle>
          <CardDescription>How each attack played out against the defense it met, and who got the touch</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-8">
          <AttackPathMosaic panel={panels.attacking} />
          <AttackPathMosaic panel={panels.defending} />
          <div className="flex flex-col gap-2 text-xs text-muted-foreground">
            <div className="flex flex-wrap gap-4">
              {MOSAIC_OUTCOMES.map((outcome) => (
                <span key={outcome.key} className="inline-flex items-center gap-1.5">
                  <span className="size-2 shrink-0 rounded-sm" style={{ background: outcome.color }} />
                  {outcome.label}
                </span>
              ))}
            </div>
            <p>Width = how often the exchange went that way · Height = who got the touch · Area = touches</p>
            <p>Attack against attack, cards and back-line touches are left out. Hover or focus a cell for details.</p>
          </div>
        </CardContent>
      </Card>
    </TooltipProvider>
  );
}
