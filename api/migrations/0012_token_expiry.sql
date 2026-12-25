ALTER TABLE `connections` ADD `expiry_known` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `connections` ADD `expires_at` integer;--> statement-breakpoint
ALTER TABLE `connections` ADD `checked_at` integer;--> statement-breakpoint
ALTER TABLE `connections` ADD `lost_access_at` integer;