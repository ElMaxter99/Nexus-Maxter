CREATE TABLE `awaited_versions` (
	`user_id` text NOT NULL,
	`component_id` text NOT NULL,
	`version_id` text NOT NULL,
	`tag` text NOT NULL,
	`commit_sha` text NOT NULL,
	`deploy_pre` integer NOT NULL,
	`status` text NOT NULL,
	`reason` text,
	`device` text NOT NULL,
	`place` text,
	`created_at` integer NOT NULL,
	`attempt_at` integer,
	PRIMARY KEY(`user_id`, `component_id`),
	FOREIGN KEY (`user_id`,`component_id`) REFERENCES `components`(`user_id`,`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `awaited_versions_due` ON `awaited_versions` (`attempt_at`);--> statement-breakpoint
CREATE TABLE `nexus_awaited` (
	`id` integer PRIMARY KEY NOT NULL,
	`version` text NOT NULL,
	`commit_sha` text NOT NULL,
	`deploy` integer NOT NULL,
	`status` text NOT NULL,
	`reason` text,
	`deployment_id` text,
	`user_id` text NOT NULL,
	`username` text NOT NULL,
	`device` text NOT NULL,
	`place` text,
	`created_at` integer NOT NULL,
	`attempt_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
