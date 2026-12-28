ALTER TABLE `nexus_runs` ADD `action` text;--> statement-breakpoint
ALTER TABLE `schedule_runs` ADD `action` text;--> statement-breakpoint
ALTER TABLE `schedule_runs` ADD `environment` text;--> statement-breakpoint
ALTER TABLE `schedule_runs` ADD `content` text;--> statement-breakpoint
ALTER TABLE `schedules` ADD `deleted_at` integer;--> statement-breakpoint
UPDATE `nexus_runs` SET `action` = (SELECT `action` FROM `nexus_schedules` WHERE `id` = `nexus_runs`.`schedule_id`);--> statement-breakpoint
UPDATE `nexus_runs` SET `status` = 'skipped' WHERE `schedule_id` IS NULL AND `status` = 'review';--> statement-breakpoint
UPDATE `schedule_runs` SET `environment` = 'pro', `action` = CASE WHEN `deploy_at` IS NOT NULL OR `operation_id` IS NOT NULL THEN 'both' ELSE coalesce((SELECT nullif(`action`, 'deploy') FROM `schedules` WHERE `user_id` = `schedule_runs`.`user_id` AND `id` = `schedule_runs`.`schedule_id`), 'create') END;--> statement-breakpoint
INSERT INTO `schedule_runs` (`user_id`, `id`, `schedule_id`, `component_id`, `action`, `environment`, `content`, `status`, `planned_at`, `started_at`, `operation_id`)
SELECT `operations`.`user_id`, `operations`.`id`, `schedules`.`id`, `operations`.`component_id`, 'deploy', `operations`.`environment`, coalesce(`operations`.`version`, `schedules`.`branch`, substr(`operations`.`commit_sha`, 1, 7)), 'launched', CAST(substr(`operations`.`idempotency_key`, 47) AS integer), `operations`.`created_at`, `operations`.`id`
FROM `operations` INNER JOIN `schedules` ON `schedules`.`user_id` = `operations`.`user_id` AND `schedules`.`id` = substr(`operations`.`idempotency_key`, 10, 36)
WHERE `operations`.`idempotency_key` LIKE 'schedule:%'
ON CONFLICT DO NOTHING;
