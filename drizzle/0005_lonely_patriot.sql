CREATE TABLE `team_matches` (
	`id` text PRIMARY KEY NOT NULL,
	`left_team` text NOT NULL,
	`right_team` text NOT NULL,
	`left_roster` text NOT NULL,
	`right_roster` text NOT NULL,
	`bout_date` text,
	`event` text NOT NULL,
	`notes` text NOT NULL,
	`priority_winner` text,
	`last_modified` integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE `bouts` ADD `team_match_id` text REFERENCES team_matches(id) ON DELETE cascade;--> statement-breakpoint
ALTER TABLE `bouts` ADD `relay_leg` integer;--> statement-breakpoint
ALTER TABLE `bouts` ADD `result_left` integer;--> statement-breakpoint
ALTER TABLE `bouts` ADD `result_right` integer;--> statement-breakpoint
CREATE UNIQUE INDEX `bouts_team_match_leg_unique` ON `bouts` (`team_match_id`,`relay_leg`);