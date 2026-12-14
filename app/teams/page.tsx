import { listSearchFencers } from "@/lib/server/comment-search-service";
import { Suspense } from "react";
import { connection } from "next/server";
import { RouteLoading } from "@/components/route-loading";
import { listSessions } from "@/lib/server/session-service";
import { listTeamMatches } from "@/lib/server/team-match-service";
import { TeamLibrary } from "@/app/teams/team-library";

async function TeamLibraryContent() {
  await connection();
  const [matches, sessions, fencerNames] = await Promise.all([
    listTeamMatches(),
    listSessions(),
    listSearchFencers(),
  ]);
  return (
    <TeamLibrary
      initialMatches={matches}
      initialSessions={sessions}
      fencerNames={fencerNames}
    />
  );
}
export default function TeamLibraryPage() {
  return (
    <Suspense fallback={<RouteLoading />}>
      <TeamLibraryContent />
    </Suspense>
  );
}
