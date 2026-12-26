CREATE TABLE `nexus_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`schedule_id` text,
	`status` text NOT NULL,
	`planned_at` integer NOT NULL,
	`deploy_at` integer,
	`started_at` integer NOT NULL,
	`attempt_at` integer,
	`approved` integer DEFAULT false NOT NULL,
	`version` text,
	`previous_version` text,
	`created_version_at` integer,
	`deployment_id` text,
	`deployed_at` integer,
	`returned` integer DEFAULT false NOT NULL,
	`reason` text,
	FOREIGN KEY (`schedule_id`) REFERENCES `nexus_schedules`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `nexus_runs_planned` ON `nexus_runs` (`schedule_id`,`planned_at`);--> statement-breakpoint
CREATE INDEX `nexus_runs_due` ON `nexus_runs` (`attempt_at`);--> statement-breakpoint
CREATE TABLE `nexus_schedules` (
	`id` text PRIMARY KEY NOT NULL,
	`action` text NOT NULL,
	`level` text,
	`date` text NOT NULL,
	`time` text NOT NULL,
	`deploy_time` text,
	`repeat` text NOT NULL,
	`require_idle` integer NOT NULL,
	`require_approval` integer NOT NULL,
	`status` text NOT NULL,
	`next_run_at` integer NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `nexus_schedules_due` ON `nexus_schedules` (`status`,`next_run_at`);