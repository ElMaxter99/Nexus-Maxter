ALTER TABLE `users` ADD `optional_email` text;--> statement-breakpoint
UPDATE `users` SET `optional_email` = `email`;--> statement-breakpoint
DROP INDEX `users_email_unique`;--> statement-breakpoint
ALTER TABLE `users` DROP COLUMN `email`;--> statement-breakpoint
ALTER TABLE `users` RENAME COLUMN `optional_email` TO `email`;--> statement-breakpoint
CREATE UNIQUE INDEX `users_email_unique` ON `users` (`email`);
