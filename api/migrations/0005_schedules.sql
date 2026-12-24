CREATE TABLE `alert_preferences` (
	`user_id` text PRIMARY KEY NOT NULL,
	`pro_failure` integer NOT NULL,
	`pre_failure` integer NOT NULL,
	`approval_pending` integer NOT NULL,
	`success` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `failure_alerts` (
	`user_id` text NOT NULL,
	`deployment_id` text NOT NULL,
	`content` text,
	`attempts` integer NOT NULL,
	`attempt_at` integer,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `deployment_id`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `failure_alerts_due` ON `failure_alerts` (`attempt_at`);--> statement-breakpoint
CREATE TABLE `rule_components` (
	`user_id` text NOT NULL,
	`rule_id` text NOT NULL,
	`component_id` text NOT NULL,
	PRIMARY KEY(`user_id`, `rule_id`, `component_id`),
	FOREIGN KEY (`user_id`,`rule_id`) REFERENCES `rules`(`user_id`,`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`,`component_id`) REFERENCES `components`(`user_id`,`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `rules` (
	`user_id` text NOT NULL,
	`id` text NOT NULL,
	`kind` text NOT NULL,
	`enabled` integer NOT NULL,
	`everywhere` integer NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `id`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `schedules` (
	`user_id` text NOT NULL,
	`id` text NOT NULL,
	`component_id` text NOT NULL,
	`environment` text NOT NULL,
	`branch` text,
	`commit_sha` text,
	`version` text,
	`date` text NOT NULL,
	`time` text NOT NULL,
	`repeat` text NOT NULL,
	`require_ci` integer NOT NULL,
	`require_pre` integer NOT NULL,
	`require_idle` integer NOT NULL,
	`require_approval` integer NOT NULL,
	`status` text NOT NULL,
	`next_run_at` integer NOT NULL,
	`attempt_at` integer NOT NULL,
	`blocked_by` text NOT NULL,
	`last_run_at` integer,
	`last_deployment_id` text,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `id`),
	FOREIGN KEY (`user_id`,`component_id`,`environment`) REFERENCES `environments`(`user_id`,`component_id`,`name`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `schedules_due` ON `schedules` (`status`,`attempt_at`);