CREATE TABLE `admin_alerts` (
	`user_id` text NOT NULL,
	`channel` text NOT NULL,
	`alerts` text NOT NULL,
	PRIMARY KEY(`user_id`, `channel`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE `integrations` ADD `checked_at` integer;--> statement-breakpoint
ALTER TABLE `integrations` ADD `lost_access_at` integer;--> statement-breakpoint
ALTER TABLE `mail_settings` ADD `lost_access_at` integer;--> statement-breakpoint
ALTER TABLE `nexus_steps` ADD `follow_at` integer;--> statement-breakpoint
CREATE INDEX `nexus_steps_follow` ON `nexus_steps` (`follow_at`);