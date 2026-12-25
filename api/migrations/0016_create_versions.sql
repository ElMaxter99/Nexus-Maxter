CREATE TABLE `version_settings` (
	`user_id` text NOT NULL,
	`component_id` text NOT NULL,
	`source` text NOT NULL,
	`target` text NOT NULL,
	`align` text NOT NULL,
	`manifest` text NOT NULL,
	`workflow` text NOT NULL,
	PRIMARY KEY(`user_id`, `component_id`),
	FOREIGN KEY (`user_id`,`component_id`) REFERENCES `components`(`user_id`,`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `versions` (
	`user_id` text NOT NULL,
	`id` text NOT NULL,
	`component_id` text NOT NULL,
	`tag` text NOT NULL,
	`previous_tag` text,
	`source` text NOT NULL,
	`target` text NOT NULL,
	`workflow` text NOT NULL,
	`commit_sha` text NOT NULL,
	`heads` text NOT NULL,
	`checks` text NOT NULL,
	`merges` text NOT NULL,
	`rehearsed` integer DEFAULT 0 NOT NULL,
	`status` text NOT NULL,
	`refusal` text,
	`created_at` integer NOT NULL,
	`rehearsed_at` integer,
	`started_at` integer,
	`finished_at` integer,
	PRIMARY KEY(`user_id`, `id`),
	FOREIGN KEY (`user_id`,`component_id`) REFERENCES `components`(`user_id`,`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `versions_component` ON `versions` (`user_id`,`component_id`);