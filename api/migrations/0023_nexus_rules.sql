CREATE TABLE `nexus_rules` (
	`id` integer PRIMARY KEY NOT NULL,
	`avoid_weekends` integer NOT NULL,
	`avoid_hours` integer NOT NULL,
	`closes_at` text NOT NULL,
	`opens_at` text NOT NULL
);
--> statement-breakpoint
ALTER TABLE `nexus_runs` ADD `moved_from` integer;--> statement-breakpoint
ALTER TABLE `nexus_runs` ADD `moved_by` text;--> statement-breakpoint
ALTER TABLE `nexus_schedules` ADD `deploy_day` integer;