CREATE TABLE `schedule_runs` (
	`user_id` text NOT NULL,
	`id` text NOT NULL,
	`schedule_id` text NOT NULL,
	`component_id` text NOT NULL,
	`status` text NOT NULL,
	`planned_at` integer NOT NULL,
	`deploy_at` integer,
	`started_at` integer NOT NULL,
	`attempt_at` integer,
	`approved` integer DEFAULT false NOT NULL,
	`version_id` text,
	`tag` text,
	`previous_tag` text,
	`commit_sha` text,
	`tagged_at` integer,
	`pre_operation_id` text,
	`operation_id` text,
	`reason` text,
	`branches` text,
	PRIMARY KEY(`user_id`, `id`),
	FOREIGN KEY (`user_id`,`schedule_id`) REFERENCES `schedules`(`user_id`,`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `schedule_runs_planned` ON `schedule_runs` (`user_id`,`schedule_id`,`planned_at`);--> statement-breakpoint
CREATE INDEX `schedule_runs_due` ON `schedule_runs` (`attempt_at`);--> statement-breakpoint
ALTER TABLE `schedules` ADD `action` text DEFAULT 'deploy' NOT NULL;--> statement-breakpoint
ALTER TABLE `schedules` ADD `level` text;--> statement-breakpoint
ALTER TABLE `schedules` ADD `latest` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `schedules` ADD `deploy_time` text;--> statement-breakpoint
ALTER TABLE `versions` ADD `trigger` text DEFAULT 'manual' NOT NULL;