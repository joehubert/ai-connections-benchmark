CREATE TABLE `app_meta` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `game_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`game_id` text NOT NULL,
	`seq` integer NOT NULL,
	`type` text NOT NULL,
	`payload` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`game_id`) REFERENCES `games`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `game_events_game_seq_idx` ON `game_events` (`game_id`,`seq`);--> statement-breakpoint
CREATE TABLE `games` (
	`id` text PRIMARY KEY NOT NULL,
	`status` text NOT NULL,
	`puzzle_id` text NOT NULL,
	`player_profile_id` text,
	`judge_profile_id` text,
	`config` text NOT NULL,
	`puzzle_snapshot` text NOT NULL,
	`player_profile_snapshot` text NOT NULL,
	`judge_profile_snapshot` text NOT NULL,
	`seed` integer NOT NULL,
	`initial_board` text NOT NULL,
	`summary` text,
	`error` text,
	`started_at` text,
	`ended_at` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`puzzle_id`) REFERENCES `puzzles`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `games_status_idx` ON `games` (`status`);--> statement-breakpoint
CREATE INDEX `games_created_idx` ON `games` (`created_at`);--> statement-breakpoint
CREATE TABLE `model_profiles` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`provider` text NOT NULL,
	`model` text NOT NULL,
	`base_url` text,
	`api_key_encrypted` text,
	`api_key_hint` text,
	`api_key_env` text,
	`temperature` real,
	`max_output_tokens` integer NOT NULL,
	`timeout_ms` integer NOT NULL,
	`extra_params` text DEFAULT '{}' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `model_profiles_name_unique` ON `model_profiles` (`name`);--> statement-breakpoint
CREATE TABLE `puzzles` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text,
	`source` text,
	`data` text NOT NULL,
	`created_at` text NOT NULL
);
