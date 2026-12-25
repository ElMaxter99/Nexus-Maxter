CREATE TABLE `activity` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text,
	`action` text NOT NULL,
	`area` text NOT NULL,
	`summary` text NOT NULL,
	`status` text NOT NULL,
	`device` text,
	`place` text,
	`change` text,
	`operation_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `activity_date` ON `activity` (`created_at`);--> statement-breakpoint
CREATE INDEX `activity_operation` ON `activity` (`operation_id`);--> statement-breakpoint
CREATE TABLE `sent_mails` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text,
	`recipient` text NOT NULL,
	`kind` text NOT NULL,
	`subject` text NOT NULL,
	`sender` text,
	`provider` text,
	`status` text NOT NULL,
	`reason` text,
	`attempts` text NOT NULL,
	`alert_key` text,
	`alert` text,
	`preview` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `sent_mails_date` ON `sent_mails` (`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `sent_mails_alert` ON `sent_mails` (`user_id`,`alert_key`);