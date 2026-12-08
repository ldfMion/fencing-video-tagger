"use client";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { TooltipProvider } from "@/components/ui/tooltip";
import { MOSAIC_OUTCOMES, MosaicCell, formatShare } from "@/components/mosaic-cell";
import type { TacticalIntent } from "@/lib/action-classifications";
import type { StatRow } from "@/lib/stats";

export function TacticalOutcomesChart({ tacticalStats }: { tacticalStats: StatRow<TacticalIntent>[] }) {
  const roles = [
    { category: "offense", label: "Offense" },
    { category: "defense", label: "Defense" },
  ].map(({ category, label }) => {
    const row = tacticalStats.find((stat) => stat.category === category);
    const scored = row?.hitsFor ?? 0;
    const received = row?.hitsAgainst ?? 0;
    return { label, scored, received, total: scored + received };
  });
  const totalTouches = roles.reduce((total, role) => total + role.total, 0);
  const totals = {
    scored: roles.reduce((total, role) => total + role.scored, 0),
    received: roles.reduce((total, role) => total + role.received, 0),
  };

  return (
    <TooltipProvider>
    <Card>
      <CardHeader>
        <CardTitle>Tactical Outcomes</CardTitle>
        <CardDescription>Scored and received touches within offense and defense</CardDescription>
      </CardHeader>
      <CardContent>
        {totalTouches === 0 ? (
          <p className="py-8 text-center text-muted-foreground">No tagged scoring exchanges</p>
        ) : (
          <figure className="flex flex-col gap-3">
            <div className="grid grid-cols-2 gap-3">
              {roles.map((role) => (
                <div key={role.label}>
                  <p className="font-medium">{role.label}</p>
                  <p className="text-xs text-muted-foreground">{role.total} touches · {formatShare(role.total, totalTouches)} of all</p>
                </div>
              ))}
            </div>
            <div className="flex h-[320px] w-full" aria-label="Touch counts by tactical role and outcome">
              {roles.filter((role) => role.total > 0).map((role) => (
                <div key={role.label} className="flex h-full min-w-0 flex-col" style={{ width: `${role.total / totalTouches * 100}%` }}>
                  {MOSAIC_OUTCOMES.map((outcome) => (
                    <MosaicCell
                      key={outcome.key}
                      context={role.label}
                      label={outcome.label}
                      count={role[outcome.key]}
                      color={outcome.color}
                      details={[
                        `${formatShare(role[outcome.key], role.total)} of ${role.label.toLowerCase()}`,
                        `${formatShare(role[outcome.key], totals[outcome.key])} of all ${outcome.label.toLowerCase()}`,
                      ]}
                    />
                  ))}
                </div>
              ))}
            </div>
            <figcaption className="flex flex-col gap-2 text-xs text-muted-foreground">
              <div className="flex flex-wrap gap-4">
                {MOSAIC_OUTCOMES.map((outcome) => (
                  <span key={outcome.key} className="inline-flex items-center gap-1.5">
                    <span className="size-2 shrink-0 rounded-sm" style={{ background: outcome.color }} />
                    {outcome.label} · {totals[outcome.key]}
                  </span>
                ))}
              </div>
              <p>Width = role volume · Height = outcome share · Area = touches</p>
              <p>{totalTouches} tagged scoring exchanges. Hover or focus a cell for details.</p>
            </figcaption>
          </figure>
        )}
      </CardContent>
    </Card>
    </TooltipProvider>
  );
}
