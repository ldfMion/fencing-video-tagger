"use client";

import { useCallback, useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Loader2 } from "lucide-react";
import { VideoControls } from "@/components/video-controls";
import { TooltipProvider } from "@/components/ui/tooltip";
import { type PlaybackSpeed, type UseVideoReturn } from "@/hooks/use-video";

// Map keyboard numbers to speed values
const SPEED_KEY_MAP: Record<string, PlaybackSpeed> = {
  "1": 0.2,
  "2": 0.4,
  "3": 0.5,
  "4": 0.7,
  "5": 1,
  "6": 2,
  "7": 3,
};

interface VideoPlayerProps {
  videoUrl: string | null;
  video: UseVideoReturn;
  maximized?: boolean;
  playbackWindow?: {
    start: number;
    end: number;
    autoPlay?: boolean;
  };
}

export function VideoPlayer({
  videoUrl,
  video,
  maximized = false,
  playbackWindow,
}: VideoPlayerProps) {
  const {
    setVideoElement,
    currentTime,
    duration,
    isPlaying,
    isSeeking,
    zoomLevel,
    panX,
    panY,
    error,
    play,
    playAt,
    pause,
    togglePlay,
    seek,
    setPlaybackSpeed,
    stepFrame,
    skip,
    zoomIn,
    zoomOut,
    resetZoom,
    panUp,
    panDown,
    panLeft,
    panRight,
    centerPan,
    clearError,
  } = video;
  const videoElementRef = useRef<HTMLVideoElement | null>(null);
  const windowStart = playbackWindow?.start ?? 0;
  const windowEnd = playbackWindow?.end ?? duration;
  const handleVideoElement = useCallback((element: HTMLVideoElement | null) => {
    videoElementRef.current = element;
    setVideoElement(element);
  }, [setVideoElement]);

  const seekWithinWindow = useCallback(
    (time: number) => {
      seek(playbackWindow ? Math.max(windowStart, Math.min(time, windowEnd)) : time);
    },
    [playbackWindow, seek, windowEnd, windowStart],
  );

  const toggleWindowPlayback = useCallback(() => {
    if (!playbackWindow) {
      togglePlay();
      return;
    }
    if (isPlaying) {
      pause();
      return;
    }
    const actualCurrentTime = videoElementRef.current?.currentTime ?? currentTime;
    if (actualCurrentTime < windowStart || actualCurrentTime >= windowEnd - 0.05) {
      playAt(windowStart);
      return;
    }
    play();
  }, [currentTime, isPlaying, pause, play, playAt, playbackWindow, togglePlay, windowEnd, windowStart]);

  const stepWithinWindow = useCallback(
    (direction: "forward" | "backward") => {
      if (!playbackWindow) {
        stepFrame(direction);
        return;
      }
      pause();
      seekWithinWindow(currentTime + (direction === "forward" ? 1 / 30 : -1 / 30));
    },
    [currentTime, pause, playbackWindow, seekWithinWindow, stepFrame],
  );

  const skipWithinWindow = useCallback(
    (direction: "forward" | "backward") => {
      if (!playbackWindow) {
        skip(direction);
        return;
      }
      seekWithinWindow(currentTime + (direction === "forward" ? 5 : -5));
    },
    [currentTime, playbackWindow, seekWithinWindow, skip],
  );

  // Keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Ignore video shortcuts while an editable or dropdown control is active.
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        (e.target instanceof HTMLElement &&
          e.target.closest('[data-slot^="select-"]'))
      ) {
        return;
      }

      if (e.defaultPrevented) return;

      switch (e.key) {
        case " ": // Space - play/pause
          e.preventDefault();
          toggleWindowPlayback();
          break;
        case "ArrowLeft": // Left arrow - frame back or skip back/pan left with shift
          e.preventDefault();
          if (e.shiftKey && zoomLevel > 1) {
            panLeft();
          } else if (e.shiftKey) {
            skipWithinWindow("backward");
          } else {
            stepWithinWindow("backward");
          }
          break;
        case "ArrowRight": // Right arrow - frame forward or skip forward/pan right with shift
          e.preventDefault();
          if (e.shiftKey && zoomLevel > 1) {
            panRight();
          } else if (e.shiftKey) {
            skipWithinWindow("forward");
          } else {
            stepWithinWindow("forward");
          }
          break;
        case "ArrowUp": // Up arrow - pan up with shift when zoomed
          if (e.shiftKey && zoomLevel > 1) {
            e.preventDefault();
            panUp();
          }
          break;
        case "ArrowDown": // Down arrow - pan down with shift when zoomed
          if (e.shiftKey && zoomLevel > 1) {
            e.preventDefault();
            panDown();
          }
          break;
        case "j": // j - skip backward
          e.preventDefault();
          skipWithinWindow("backward");
          break;
        case "l": // l - skip forward
          e.preventDefault();
          skipWithinWindow("forward");
          break;
        case "k": // k - play/pause (YouTube style)
          e.preventDefault();
          toggleWindowPlayback();
          break;
        case "+":
        case "=": // Plus/equals - zoom in
          e.preventDefault();
          zoomIn();
          break;
        case "-": // Minus - zoom out
          e.preventDefault();
          zoomOut();
          break;
        case "0": // Zero - reset zoom and pan
          e.preventDefault();
          resetZoom();
          break;
        case "w":
        case "W": // W - pan up when zoomed
          if (zoomLevel > 1) {
            e.preventDefault();
            panUp();
          }
          break;
        case "a":
        case "A": // A - pan left when zoomed
          if (zoomLevel > 1) {
            e.preventDefault();
            panLeft();
          }
          break;
        case "s":
        case "S": // S - pan down when zoomed
          if (zoomLevel > 1) {
            e.preventDefault();
            panDown();
          }
          break;
        case "d":
        case "D": // D - pan right when zoomed
          if (zoomLevel > 1) {
            e.preventDefault();
            panRight();
          }
          break;
        case "c":
        case "C": // C - center pan when zoomed
          if (zoomLevel > 1) {
            e.preventDefault();
            centerPan();
          }
          break;
        default:
          // Number keys for speed
          if (SPEED_KEY_MAP[e.key]) {
            e.preventDefault();
            setPlaybackSpeed(SPEED_KEY_MAP[e.key]);
          }
          break;
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    toggleWindowPlayback,
    stepWithinWindow,
    skipWithinWindow,
    setPlaybackSpeed,
    zoomIn,
    zoomOut,
    resetZoom,
    panUp,
    panDown,
    panLeft,
    panRight,
    centerPan,
    zoomLevel,
  ]);

  const displayDuration = playbackWindow ? windowEnd - windowStart : duration;
  const displayCurrentTime = playbackWindow
    ? Math.max(0, Math.min(currentTime - windowStart, displayDuration))
    : currentTime;

  if (!videoUrl) {
    return (
      <div
        className={`${maximized ? "h-full" : "aspect-video"} bg-muted rounded-lg flex items-center justify-center`}
      >
        <p className="text-muted-foreground">Select a video file to begin</p>
      </div>
    );
  }

  if (error) {
    return (
      <div
        className={`${maximized ? "h-full" : "aspect-video"} bg-muted rounded-lg flex flex-col items-center justify-center gap-4`}
      >
        <p className="text-destructive">{error}</p>
        <Button variant="outline" onClick={clearError}>
          Dismiss
        </Button>
      </div>
    );
  }

  return (
    <TooltipProvider delayDuration={300}>
      <div
        className={
          maximized ? "h-full min-h-0" : ""
        }
      >
        <div
          className={`${maximized ? "h-full min-h-0" : "aspect-video"} video-frame bg-black overflow-hidden flex items-center justify-center relative`}
        >
          <video
            ref={handleVideoElement}
            src={videoUrl}
            preload="auto"
            className="w-full h-full object-contain"
            style={{
              transform: `scale(${zoomLevel}) translate(${panX}%, ${panY}%)`,
              transition: "transform 0.1s ease-out",
            }}
            onClick={toggleWindowPlayback}
            onLoadedMetadata={(event) => {
              if (!playbackWindow) return;
              event.currentTarget.currentTime = windowStart;
              if (playbackWindow.autoPlay) {
                void event.currentTarget.play().catch(() => undefined);
              }
            }}
            onTimeUpdate={(event) => {
              if (playbackWindow && event.currentTarget.currentTime >= windowEnd) {
                event.currentTarget.pause();
              }
            }}
          />
          {isSeeking && (
            <div className="absolute inset-0 flex items-center justify-center bg-black/30">
              <Loader2 className="h-12 w-12 text-white animate-spin" />
            </div>
          )}

          <VideoControls
            video={video}
            elapsed={displayCurrentTime}
            duration={displayDuration}
            onSeek={(seconds) => seekWithinWindow(windowStart + seconds)}
            onToggle={toggleWindowPlayback}
            onSkip={skipWithinWindow}
            onStep={stepWithinWindow}
          />
        </div>
      </div>
    </TooltipProvider>
  );
}
