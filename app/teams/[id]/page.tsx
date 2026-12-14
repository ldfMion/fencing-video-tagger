import { Suspense } from "react";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import { RouteLoading } from "@/components/route-loading";
import { getTeamMatch } from "@/lib/server/team-match-service";
import { TeamMatchWorkspace } from "@/app/teams/[id]/team-match-workspace";

async function TeamMatchContent({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await connection();
  const { id } = await params;
  const detail = await getTeamMatch(id);
  if (!detail) notFound();
  return <TeamMatchWorkspace initialDetail={detail} />;
}
export default function TeamMatchPage(props: {
  params: Promise<{ id: string }>;
}) {
  return (
    <Suspense fallback={<RouteLoading />}>
      <TeamMatchContent {...props} />
    </Suspense>
  );
}
