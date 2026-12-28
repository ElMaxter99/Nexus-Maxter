CREATE TABLE `nexus_steps` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`version` text,
	`deployment_id` text,
	`run_id` text,
	`user_id` text,
	`username` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`run_id`) REFERENCES `nexus_runs`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `nexus_steps_version` ON `nexus_steps` (`version`);--> statement-breakpoint
CREATE INDEX `nexus_steps_date` ON `nexus_steps` (`created_at`);--> statement-breakpoint
ALTER TABLE `nexus_schedules` ADD `user_id` text REFERENCES users(id) ON DELETE set null;--> statement-breakpoint
ALTER TABLE `nexus_schedules` ADD `username` text;