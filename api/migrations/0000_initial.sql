CREATE TABLE `components` (
	`user_id` text NOT NULL,
	`id` text NOT NULL,
	`project_id` text NOT NULL,
	`name` text NOT NULL,
	`repository` text NOT NULL,
	`target` text NOT NULL,
	`connection_id` text,
	`external_id` text,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `id`),
	FOREIGN KEY (`user_id`,`project_id`) REFERENCES `projects`(`user_id`,`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`,`connection_id`) REFERENCES `connections`(`user_id`,`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE INDEX `components_connection` ON `components` (`user_id`,`connection_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `components_user_id_project_id_name_unique` ON `components` (`user_id`,`project_id`,`name`);--> statement-breakpoint
CREATE TABLE `connections` (
	`user_id` text NOT NULL,
	`id` text NOT NULL,
	`provider` text NOT NULL,
	`account` text NOT NULL,
	`encrypted_credential` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `id`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `connections_user_id_provider_account_unique` ON `connections` (`user_id`,`provider`,`account`);--> statement-breakpoint
CREATE TABLE `environments` (
	`user_id` text NOT NULL,
	`component_id` text NOT NULL,
	`name` text NOT NULL,
	`branch` text NOT NULL,
	`url` text,
	`deployed_commit` text,
	`deployed_version` text,
	`checked_at` integer,
	PRIMARY KEY(`user_id`, `component_id`, `name`),
	FOREIGN KEY (`user_id`,`component_id`) REFERENCES `components`(`user_id`,`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `projects` (
	`user_id` text NOT NULL,
	`id` text NOT NULL,
	`name` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `id`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `projects_user_id_name_unique` ON `projects` (`user_id`,`name`);--> statement-breakpoint
CREATE TABLE `users` (
	`id` text PRIMARY KEY NOT NULL,
	`username` text NOT NULL,
	`email` text NOT NULL,
	`role` text NOT NULL,
	`status` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `users_username_unique` ON `users` (`username`);--> statement-breakpoint
CREATE UNIQUE INDEX `users_email_unique` ON `users` (`email`);