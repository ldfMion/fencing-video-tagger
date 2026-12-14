ALTER TABLE `team_matches` ADD `video` text;--> statement-breakpoint
UPDATE team_matches SET video = (
  SELECT json_object('relativePath', video_relative_path, 'fileName', COALESCE(file_name, video_relative_path), 'mimeType', COALESCE(video_mime_type, 'application/octet-stream'))
  FROM bouts WHERE team_match_id = team_matches.id AND video_relative_path IS NOT NULL
  ORDER BY relay_leg LIMIT 1
);
--> statement-breakpoint
UPDATE bouts SET file_name = NULL, video_relative_path = NULL, video_mime_type = NULL, video_source_type = NULL
WHERE team_match_id IS NOT NULL;
