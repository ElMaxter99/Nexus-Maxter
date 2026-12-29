ALTER TABLE `version_settings` ADD `changelog` integer DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `versions` ADD `notes` text;--> statement-breakpoint
ALTER TABLE `versions` ADD `changelog` text;