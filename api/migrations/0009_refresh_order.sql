ALTER TABLE `environments` ADD `attempted_at` integer;--> statement-breakpoint
CREATE INDEX `deployments_recent` ON `deployments` (`user_id`,`component_id`,`environment`,`created_at`);--> statement-breakpoint
CREATE INDEX `operations_waiting` ON `operations` (`user_id`,`created_at`) WHERE status = 'waiting';