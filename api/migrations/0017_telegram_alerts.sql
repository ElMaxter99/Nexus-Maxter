CREATE TABLE `telegram_accounts` (
	`user_id` text PRIMARY KEY NOT NULL,
	`chat_id` text NOT NULL,
	`name` text NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`alerts` text NOT NULL,
	`last_alert_at` integer,
	`lost_access_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `telegram_accounts_chat` ON `telegram_accounts` (`chat_id`);--> statement-breakpoint
CREATE TABLE `telegram_links` (
	`user_id` text PRIMARY KEY NOT NULL,
	`code_hash` text NOT NULL,
	`expires_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `telegram_links_code_hash_unique` ON `telegram_links` (`code_hash`);--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_alerts` (
	`user_id` text NOT NULL,
	`channel` text DEFAULT 'mail' NOT NULL,
	`key` text NOT NULL,
	`content` text,
	`attempts` integer NOT NULL,
	`attempt_at` integer,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `channel`, `key`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_alerts`("user_id", "channel", "key", "content", "attempts", "attempt_at", "created_at") SELECT "user_id", 'mail', "key", "content", "attempts", "attempt_at", "created_at" FROM `alerts`;--> statement-breakpoint
DROP TABLE `alerts`;--> statement-breakpoint
ALTER TABLE `__new_alerts` RENAME TO `alerts`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `alerts_due` ON `alerts` (`attempt_at`);--> statement-breakpoint
ALTER TABLE `projects` ADD `telegram_alerts` integer DEFAULT true NOT NULL;