"use client";

import { useState, type ReactNode } from "react";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Crosshair,
  FastForward,
  Pause,
  Play,
  Rewind,
  StepBack,
  StepForward,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Slider } from "@/components/ui/slider";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { PLAYBACK_SPEEDS, ZOOM_LEVELS, type UseVideoReturn } from "@/hooks/use-video";
import { formatTime } from "@/lib/utils";
import styles from "./video-controls.module.css";

interface VideoControlsProps {
  video: UseVideoReturn;
  elapsed: number;
  duration: number;
  onSeek: (seconds: number) => void;
  onToggle: () => void;
  onStep: UseVideoReturn["stepFrame"];
  onSkip: UseVideoReturn["skip"];
}

function Control({
  label,
  shortcut,
  onClick,
  children,
  disabled,
  className,
}: {
  label: string;
  shortcut: string;
  onClick: () => void;
  children: ReactNode;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label={label}
          onClick={onClick}
          disabled={disabled}
          className={className}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>
        {label} ({shortcut})
      </TooltipContent>
    </Tooltip>
  );
}

function Timeline({
  elapsed,
  duration,
  onSeek,
}: Pick<VideoControlsProps, "elapsed" | "duration" | "onSeek">) {
  const [preview, setPreview] = useState<number | null>(null);
  const position = preview ?? elapsed;

  return (
    <>
      <Slider
        thumbLabels={["Playback position"]}
        disabled={duration <= 0}
        max={duration || 1}
        step={0.01}
        value={[position]}
        onPointerDown={() => setPreview(elapsed)}
        onValueChange={([seconds]) => setPreview((active) => (active === null ? null : seconds))}
        onValueCommit={([seconds]) => onSeek(seconds)}
        onLostPointerCapture={(event) => {
          setPreview(null);
          // Return arrow keys to frame stepping after a pointer seek.
          const focused = document.activeElement;
          if (focused instanceof HTMLElement && event.currentTarget.contains(focused)) {
            focused.blur();
          }
        }}
        className={styles.timeline}
      />
      <span className={styles.time}>
        {formatTime(position)}
        <span className="opacity-75"> / {formatTime(duration)}</span>
      </span>
    </>
  );
}

function ViewControls({ video }: { video: UseVideoReturn }) {
  const { zoomLevel, zoomOut, zoomIn, resetZoom, panLeft, panRight, panUp, panDown, centerPan } =
    video;
  return (
    <div className={styles.view}>
      {zoomLevel > 1 && (
        <>
          <Control label="Pan left" shortcut="A or Shift+←" onClick={panLeft}>
            <ArrowLeft />
          </Control>
          <Control label="Pan up" shortcut="W or Shift+↑" onClick={panUp}>
            <ArrowUp />
          </Control>
          <Control label="Pan down" shortcut="S or Shift+↓" onClick={panDown}>
            <ArrowDown />
          </Control>
          <Control label="Pan right" shortcut="D or Shift+→" onClick={panRight}>
            <ArrowRight />
          </Control>
          <Control label="Center pan" shortcut="C" onClick={centerPan}>
            <Crosshair />
          </Control>
          <Separator orientation="vertical" className="mx-1 my-2" />
        </>
      )}
      <Control
        label="Zoom out"
        shortcut="−"
        onClick={zoomOut}
        disabled={zoomLevel === ZOOM_LEVELS[0]}
      >
        <ZoomOut />
      </Control>
      <Control
        label="Reset zoom and pan"
        shortcut="0"
        onClick={resetZoom}
        className="w-11 tabular-nums"
      >
        {Math.round(zoomLevel * 100)}%
      </Control>
      <Control
        label="Zoom in"
        shortcut="+"
        onClick={zoomIn}
        disabled={zoomLevel === ZOOM_LEVELS.at(-1)}
      >
        <ZoomIn />
      </Control>
    </div>
  );
}

function SpeedSelect({ video }: { video: UseVideoReturn }) {
  return (
    <Select
      value={String(video.playbackSpeed)}
      onValueChange={(value) => {
        const speed = PLAYBACK_SPEEDS.find((speed) => String(speed) === value);
        if (speed) video.setPlaybackSpeed(speed);
      }}
    >
      <SelectTrigger aria-label="Playback speed" className="w-16">
        <SelectValue />
      </SelectTrigger>
      <SelectContent align="end" className="min-w-24">
        <SelectGroup>
          {PLAYBACK_SPEEDS.map((speed) => (
            <SelectItem key={speed} value={String(speed)}>
              {speed}×
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  );
}

export function VideoControls({
  video,
  elapsed,
  duration,
  onToggle,
  onStep,
  onSkip,
  onSeek,
}: VideoControlsProps) {
  const { isPlaying, zoomLevel } = video;
  const skipBackKey = zoomLevel > 1 ? "J" : "J or Shift+←";
  const skipForwardKey = zoomLevel > 1 ? "L" : "L or Shift+→";

  return (
    <div
      className={styles.overlay}
      data-playing={isPlaying}
      role="group"
      aria-label="Video controls"
    >
      <div className={styles.transport}>
        <Control label="Back 5 seconds" shortcut={skipBackKey} onClick={() => onSkip("backward")}>
          <Rewind />
        </Control>
        <Control label="Previous frame" shortcut="←" onClick={() => onStep("backward")}>
          <StepBack />
        </Control>
        <Control
          label={isPlaying ? "Pause" : "Play"}
          shortcut="Space or K"
          onClick={onToggle}
          className={styles.play}
        >
          {isPlaying ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
        </Control>
        <Control label="Next frame" shortcut="→" onClick={() => onStep("forward")}>
          <StepForward />
        </Control>
        <Control
          label="Forward 5 seconds"
          shortcut={skipForwardKey}
          onClick={() => onSkip("forward")}
        >
          <FastForward />
        </Control>
      </div>
      <Timeline elapsed={elapsed} duration={duration} onSeek={onSeek} />
      <div className={styles.settings}>
        <div className={styles.wide}>
          <ViewControls video={video} />
        </div>
        <Popover>
          <PopoverTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Zoom and pan"
              className={styles.compact}
            >
              <ZoomIn />
            </Button>
          </PopoverTrigger>
          <PopoverContent side="top" align="end" className="w-fit p-1" aria-label="Zoom and pan">
            <ViewControls video={video} />
          </PopoverContent>
        </Popover>
        <SpeedSelect video={video} />
      </div>
    </div>
  );
}
