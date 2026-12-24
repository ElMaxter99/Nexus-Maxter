CREATE TABLE `deployments` (
	`user_id` text NOT NULL,
	`component_id` text NOT NULL,
	`environment` text NOT NULL,
	`external_id` text NOT NULL,
	`number` integer,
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
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_environments` (
	`user_id` text NOT NULL,
	`component_id` text NOT NULL,
	`name` text NOT NULL,
	`branch` text,
	`workflow` text,
	`url` text,
	`deployed_id` text,
	`deployed_commit` text,
	`deployed_version` text,
	`deployed_at` integer,
	`last_status` text,
	`available_commit` text,
	`available_version` text,
	`comparison` text,
	`pending_commits` integer,
	`checked_at` integer,
	`check_failure` text,
	PRIMARY KEY(`user_id`, `component_id`, `name`),
	FOREIGN KEY (`user_id`,`component_id`) REFERENCES `components`(`user_id`,`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_environments`("user_id", "component_id", "name", "branch", "url", "deployed_commit", "deployed_version", "checked_at") SELECT "user_id", "component_id", "name", "branch", "url", "deployed_commit", "deployed_version", "checked_at" FROM `environments`;--> statement-breakpoint
DROP TABLE `environments`;--> statement-breakpoint
ALTER TABLE `__new_environments` RENAME TO `environments`;--> statement-breakpoint
PRAGMA foreign_keys=ON;