CREATE TABLE `vaults` (
	`user_id` text PRIMARY KEY NOT NULL,
	`repository` text NOT NULL,
	`recovery` text NOT NULL,
	`viewer` text,
	`places` text NOT NULL,
	`created_at` integer NOT NULL,
	`checked_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE `passkeys` ADD `viewer_key` text;