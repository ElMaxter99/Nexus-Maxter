CREATE TABLE `configuration_drafts` (
	`user_id` text NOT NULL,
	`component_id` text NOT NULL,
	`environment` text NOT NULL,
	`changes` text NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `component_id`, `environment`),
	FOREIGN KEY (`user_id`,`component_id`,`environment`) REFERENCES `environments`(`user_id`,`component_id`,`name`) ON UPDATE no action ON DELETE cascade
);
