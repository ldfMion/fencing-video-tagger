"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { VideoLibraryPicker } from "@/components/video-library-picker";
import type { TeamMatchVideo } from "@/lib/team-relay";

export function TeamMatchVideoField({
  video,
  onChange,
  disabled = false,
}: {
  video?: TeamMatchVideo;
  onChange: (video: TeamMatchVideo | undefined) => void;
  disabled?: boolean;
}) {
  const [browsing, setBrowsing] = useState(false);
  return (
    <Field>
      <FieldLabel>Match video</FieldLabel>
      <p className="text-xs text-muted-foreground">
        One video for the whole match. Open a leg to tag its moments in this
        video.
      </p>
      {video && <p className="truncate text-sm">{video.fileName}</p>}
      <div className="flex gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={disabled}
          onClick={() => setBrowsing(!browsing)}
        >
          {browsing
            ? "Hide video library"
            : video
              ? "Change match video"
              : "Choose match video"}
        </Button>
        {video && (
          <Button
            type="button"
            variant="ghost"
            disabled={disabled}
            onClick={() => onChange(undefined)}
          >
            Remove video
          </Button>
        )}
      </div>
      {browsing && (
        <VideoLibraryPicker
          open
          disabled={disabled}
          selectedRelativePath={video?.relativePath}
          confirmLabel="Use match video"
          onCancel={() => setBrowsing(false)}
          onConfirm={(item) => {
            onChange(item);
            setBrowsing(false);
          }}
        />
      )}
    </Field>
  );
}
