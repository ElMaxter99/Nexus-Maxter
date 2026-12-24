CREATE TABLE `alerts` (
	`user_id` text NOT NULL,
	`key` text NOT NULL,
	`content` text,
	`attempts` integer NOT NULL,
	`attempt_at` integer,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `key`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `alerts_due` ON `alerts` (`attempt_at`);--> statement-breakpoint
DROP TABLE `failure_alerts`;