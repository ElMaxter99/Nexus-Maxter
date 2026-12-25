CREATE TABLE `phone_access_requests` (
	`code_hash` text PRIMARY KEY NOT NULL,
	`secret_hash` text NOT NULL,
	`number` text NOT NULL,
	`status` text NOT NULL,
	`device` text NOT NULL,
	`place` text,
	`network_hash` text NOT NULL,
	`same_network` integer,
	`phone_session_id` text,
	`expires_at` integer NOT NULL,
	FOREIGN KEY (`phone_session_id`) REFERENCES `sessions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `phone_access_requests_secret_hash_unique` ON `phone_access_requests` (`secret_hash`);--> statement-breakpoint
CREATE INDEX `phone_access_requests_session` ON `phone_access_requests` (`phone_session_id`);--> statement-breakpoint
CREATE INDEX `phone_access_requests_expiry` ON `phone_access_requests` (`expires_at`);