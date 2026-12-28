ALTER TABLE `rules` ADD `closes_at` text;--> statement-breakpoint
ALTER TABLE `rules` ADD `opens_at` text;--> statement-breakpoint
ALTER TABLE `schedule_runs` ADD `moved_from` integer;--> statement-breakpoint
ALTER TABLE `schedule_runs` ADD `moved_by` text;--> statement-breakpoint
ALTER TABLE `schedules` ADD `moved_to` integer;