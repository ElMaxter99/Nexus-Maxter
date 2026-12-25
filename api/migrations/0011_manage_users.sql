ALTER TABLE `passwords` ADD `must_change` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `passwords` ADD `expires_at` integer;