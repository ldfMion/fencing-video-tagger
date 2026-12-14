"use client";

import { CartesianGrid, Line, LineChart, XAxis, YAxis } from "recharts";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
} from "@/components/ui/chart";
import { getRelaySummary, type TeamMatchDetail } from "@/lib/team-relay";

export function TeamScoreChart({ detail }: { detail: TeamMatchDetail }) {
  const { legs } = getRelaySummary(detail);
  const points = [
    { leg: 0, left: 0, right: 0 },
    ...legs
      .filter((leg) => leg.recorded || leg.session.tags.length > 0)
      .map((leg) => ({ leg: leg.leg, ...leg.end })),
  ];
  const config = {
    left: { label: detail.match.leftTeam, color: "var(--chart-1)" },
    right: { label: detail.match.rightTeam, color: "var(--chart-2)" },
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle>Match progression</CardTitle>
        <CardDescription>
          Cumulative team score after each recorded or tagged leg.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ChartContainer config={config} className="h-56 w-full aspect-auto">
          <LineChart
            accessibilityLayer
            data={points}
            margin={{ top: 12, right: 12, left: 0, bottom: 0 }}
          >
            <CartesianGrid vertical={false} />
            <XAxis
              dataKey="leg"
              type="number"
              domain={[0, 9]}
              ticks={[0, 1, 2, 3, 4, 5, 6, 7, 8, 9]}
              tickLine={false}
              axisLine={false}
              tickFormatter={(value) => (value === 0 ? "Start" : `L${value}`)}
            />
            <YAxis
              domain={[0, 46]}
              width={30}
              tickLine={false}
              axisLine={false}
            />
            <ChartTooltip
              content={
                <ChartTooltipContent
                  labelFormatter={(label) =>
                    Number(label) === 0 ? "Start" : `After leg ${label}`
                  }
                />
              }
            />
            <ChartLegend content={<ChartLegendContent />} />
            <Line
              dataKey="left"
              type="linear"
              stroke="var(--color-left)"
              strokeWidth={2}
              isAnimationActive={false}
            />
            <Line
              dataKey="right"
              type="linear"
              stroke="var(--color-right)"
              strokeWidth={2}
              isAnimationActive={false}
            />
          </LineChart>
        </ChartContainer>
      </CardContent>
    </Card>
  );
}
