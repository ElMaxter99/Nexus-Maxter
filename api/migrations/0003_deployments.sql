CREATE TABLE `deployments` (
	`user_id` text NOT NULL,
	`component_id` text NOT NULL,
	`environment` text NOT NULL,
	`external_id` text NOT NULL,
	`number` integer NOT NULL,
	`version` text,
	`commit_sha` text,
	`branch` text,
	`title` text NOT NULL,
	`status` text NOT NULL,
	`url` text,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `component_id`, `environment`, `external_id`),
	FOREIGN KEY (`user_id`,`component_id`,`environment`) REFERENCES `environments`(`user_id`,`component_id`,`name`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `deployments_user_id_component_id_environment_number_unique` ON `deployments` (`user_id`,`component_id`,`environment`,`number`);--> statement-breakpoint
ALTER TABLE `environments` ADD `workflow` text;--> statement-breakpoint
ALTER TABLE `environments` ADD `deployed_at` integer;--> statement-breakpoint
ALTER TABLE `environments` ADD `last_status` text;--> statement-breakpoint
ALTER TABLE `environments` ADD `available_commit` text;--> statement-breakpoint
ALTER TABLE `environments` ADD `available_version` text;--> statement-breakpoint
ALTER TABLE `environments` ADD `comparison` text;--> statement-breakpoint
ALTER TABLE `environments` ADD `pending_commits` integer;--> statement-breakpoint
ALTER TABLE `environments` ADD `check_failure` text;