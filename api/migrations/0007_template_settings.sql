ALTER TABLE `components` ADD `template_settings` text;--> statement-breakpoint
ALTER TABLE `environments` ADD `requires_approval` integer DEFAULT true NOT NULL;