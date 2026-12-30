CREATE TABLE `linked_servers` (
	`user_id` text NOT NULL,
	`component_id` text NOT NULL,
	`environment` text NOT NULL,
	`name` text NOT NULL,
	`recipient` text NOT NULL,
	`passkey` text NOT NULL,
	`version` integer,
	`applied_at` integer,
	PRIMARY KEY(`user_id`, `component_id`, `environment`),
	FOREIGN KEY (`user_id`,`component_id`,`environment`) REFERENCES `environments`(`user_id`,`component_id`,`name`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `server_links` (
	`id` text PRIMARY KEY NOT NULL,
	`code_hash` text NOT NULL,
	`token_hash` text,
	`status` text NOT NULL,
	`machine` text,
	`user_id` text,
	`component_id` text,
	`environment` text,
	`path` text,
	`approval` text,
	`report` text,
	`application` text,
	`seen_at` integer,
	`expires_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `server_links_code_hash_unique` ON `server_links` (`code_hash`);--> statement-breakpoint
CREATE UNIQUE INDEX `server_links_token_hash_unique` ON `server_links` (`token_hash`);--> statement-breakpoint
CREATE INDEX `server_links_expiry` ON `server_links` (`expires_at`);