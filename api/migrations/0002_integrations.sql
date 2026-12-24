CREATE TABLE `integrations` (
	`provider` text PRIMARY KEY NOT NULL,
	`encrypted_configuration` text NOT NULL,
	`updated_at` integer NOT NULL
);
