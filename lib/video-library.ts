import { z } from "zod";
import type { VideoSession } from "@/lib/types";

export const VideoLibraryItemSchema = z.object({
  relativePath: z.string(),
  fileName: z.string(),
  size: z.number(),
  modifiedAt: z.number(),
  mimeType: z.string(),
});
export type VideoLibraryItem = z.infer<typeof VideoLibraryItemSchema>;

export interface VideoLibraryResponse {
  rootName: string;
  items: VideoLibraryItem[];
}

export function buildSessionVideoUrl(
  session: Pick<VideoSession, "id">,
): string {
  return `/api/videos/${encodeURIComponent(session.id)}`;
}
