"use client";

import { useEffect, useRef, useState } from "react";
import { useSaveTeamScoreSheet } from "@/hooks/use-team-matches";
import {
  buildScoreSheetRows,
  parseScoreSheetRows,
  scoreSheetRowsEqual,
} from "@/lib/relay-score-sheet";
import type { TeamMatchDetail } from "@/lib/team-relay";

export function useTeamScoreSheet(detail: TeamMatchDetail) {
  const formRef = useRef<HTMLFormElement>(null);
  const mutation = useSaveTeamScoreSheet();
  const [rows, setRows] = useState(() => buildScoreSheetRows(detail.sessions));
  const [matchVideo, setMatchVideo] = useState(detail.match.video);
  const [notes, setNotes] = useState(detail.match.notes);
  const [priority, setPriority] = useState(
    detail.match.priorityWinner ?? "none",
  );
  const [message, setMessage] = useState<string>();
  const [error, setError] = useState<string>();
  const saving = mutation.isPending;
  const dirty =
    matchVideo?.relativePath !== detail.match.video?.relativePath ||
    notes !== detail.match.notes ||
    priority !== (detail.match.priorityWinner ?? "none") ||
    !scoreSheetRowsEqual(rows, buildScoreSheetRows(detail.sessions));
  useEffect(() => {
    function handleSaveShortcut(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        if (dirty && !saving) formRef.current?.requestSubmit();
      }
    }
    window.addEventListener("keydown", handleSaveShortcut);
    return () => window.removeEventListener("keydown", handleSaveShortcut);
  }, [dirty, saving]);
  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(undefined);
    setMessage(undefined);
    try {
      const next = await mutation.mutateAsync({
        matchId: detail.match.id,
        lastModified: detail.match.lastModified,
        boundaries: parseScoreSheetRows(rows),
        notes,
        video: matchVideo ?? null,
        priorityWinner:
          priority === "L" || priority === "R" ? priority : undefined,
      });
      setRows(buildScoreSheetRows(next.sessions));
      setMatchVideo(next.match.video);
      setNotes(next.match.notes);
      setPriority(next.match.priorityWinner ?? "none");
      setMessage("Score sheet saved. Individual results updated.");
    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : "Could not save the score sheet.",
      );
    }
  }
  return {
    formRef,
    rows,
    setRows,
    matchVideo,
    setMatchVideo,
    notes,
    setNotes,
    priority,
    setPriority,
    message,
    error,
    saving,
    dirty,
    save,
  };
}
