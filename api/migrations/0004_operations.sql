CREATE TABLE `auto_deploy_pauses` (
	`user_id` text NOT NULL,
	`component_id` text NOT NULL,
	`operation_id` text NOT NULL,
	`previous_trigger` text,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `component_id`),
	FOREIGN KEY (`user_id`,`component_id`) REFERENCES `components`(`user_id`,`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `operations` (
	`user_id` text NOT NULL,
	`id` text NOT NULL,
	`component_id` text NOT NULL,
	`environment` text NOT NULL,
	`kind` text NOT NULL,
	`method` text NOT NULL,
	`trigger` text NOT NULL,
	`idempotency_key` text,
	`source_id` text,
	`commit_sha` text NOT NULL,
	`version` text,
	`title` text NOT NULL,
	`replaced_commit` text,
	`replaced_version` text,
	`target_id` text,
	`external_id` text,
	`attempt` integer DEFAULT 1 NOT NULL,
	`status` text NOT NULL,
	`stages` text NOT NULL,
	`switch_requested` integer DEFAULT false NOT NULL,
	`url` text,
	`failure` text,
	`created_at` integer NOT NULL,
	`checked_at` integer,
	`finished_at` integer,
	PRIMARY KEY(`user_id`, `id`),
	FOREIGN KEY (`user_id`,`component_id`,`environment`) REFERENCES `environments`(`user_id`,`component_id`,`name`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `operations_running` ON `operations` (`user_id`,`component_id`,`environment`) WHERE status = 'running';--> statement-breakpoint
CREATE UNIQUE INDEX `operations_idempotency` ON `operations` (`user_id`,`idempotency_key`);--> statement-breakpoint
CREATE INDEX `operations_component` ON `operations` (`user_id`,`component_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `release_notes` (
	`user_id` text NOT NULL,
	`component_id` text NOT NULL,
	`base_commit` text NOT NULL,
	`head_commit` text NOT NULL,
	`notes` text NOT NULL,
	PRIMARY KEY(`user_id`, `component_id`, `base_commit`, `head_commit`),
	FOREIGN KEY (`user_id`,`component_id`) REFERENCES `components`(`user_id`,`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE `environments` ADD `workflow_input` text;--> statement-breakpoint
ALTER TABLE `environments` ADD `workflow_accepts` text;