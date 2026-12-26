CREATE TABLE `telegram_moderation` (
	`id` text PRIMARY KEY NOT NULL,
	`chat_id` text NOT NULL,
	`summary` text NOT NULL,
	`moderator` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`chat_id`) REFERENCES `telegram_people`(`chat_id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `telegram_moderation_chat` ON `telegram_moderation` (`chat_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `telegram_people` (
	`chat_id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`username` text,
	`status` text DEFAULT 'open' NOT NULL,
	`muted_until` integer,
	`warnings` integer DEFAULT 0 NOT NULL,
	`mutes` integer DEFAULT 0 NOT NULL,
	`moderated_at` integer,
	`day` text NOT NULL,
	`messages_today` integer DEFAULT 0 NOT NULL,
	`minute_started_at` integer NOT NULL,
	`messages_in_minute` integer DEFAULT 0 NOT NULL,
	`last_update_id` integer,
	`first_message_at` integer NOT NULL,
	`last_message_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `telegram_people_last_message` ON `telegram_people` (`last_message_at`);--> statement-breakpoint
CREATE TABLE `telegram_settings` (
	`id` text PRIMARY KEY NOT NULL,
	`texts` text,
	`replies` text,
	`limits` text
);
--> statement-breakpoint
INSERT INTO `telegram_people` (`chat_id`, `name`, `username`, `day`, `minute_started_at`, `first_message_at`, `last_message_at`) SELECT `chat_id`, max(ltrim(`name`, '@')), max(CASE WHEN `name` LIKE '@%' THEN substr(`name`, 2) END), '', 0, min(`created_at`), max(`created_at`) FROM `telegram_accounts` GROUP BY `chat_id`;
