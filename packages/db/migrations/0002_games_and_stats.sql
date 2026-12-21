CREATE TABLE "game_events" (
	"game_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"type" text NOT NULL,
	"payload" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "game_events_game_id_seq_pk" PRIMARY KEY("game_id","seq")
);
--> statement-breakpoint
CREATE TABLE "game_players" (
	"game_id" uuid NOT NULL,
	"seat" integer NOT NULL,
	"player_id" text NOT NULL,
	"kind" text NOT NULL,
	"user_id" text,
	"bot_name" text,
	"bot_level" text,
	"final_cash" bigint NOT NULL,
	"final_net_worth" bigint NOT NULL,
	"placement" integer NOT NULL,
	CONSTRAINT "game_players_game_id_seat_pk" PRIMARY KEY("game_id","seat")
);
--> statement-breakpoint
CREATE TABLE "games" (
	"id" uuid PRIMARY KEY NOT NULL,
	"room_code" text NOT NULL,
	"settings" jsonb NOT NULL,
	"seed" text NOT NULL,
	"rules_version" integer NOT NULL,
	"status" text DEFAULT 'finished' NOT NULL,
	"counts_for_leaderboard" boolean NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_stats" (
	"user_id" text PRIMARY KEY NOT NULL,
	"games_played" integer DEFAULT 0 NOT NULL,
	"wins" integer DEFAULT 0 NOT NULL,
	"placement_sum" integer DEFAULT 0 NOT NULL,
	"leaderboard_wins" integer DEFAULT 0 NOT NULL,
	"best_net_worth" bigint DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "profiles" ADD COLUMN "avatar_icon" text;--> statement-breakpoint
ALTER TABLE "profiles" ADD COLUMN "avatar_color" text;--> statement-breakpoint
ALTER TABLE "profiles" ADD COLUMN "policy_version" text;--> statement-breakpoint
ALTER TABLE "profiles" ADD COLUMN "policy_accepted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "profiles" ADD COLUMN "inactivity_notice_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "game_events" ADD CONSTRAINT "game_events_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_players" ADD CONSTRAINT "game_players_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_players" ADD CONSTRAINT "game_players_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_stats" ADD CONSTRAINT "user_stats_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "game_players_user_id_idx" ON "game_players" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "games_finished_at_idx" ON "games" USING btree ("finished_at");--> statement-breakpoint
-- Added by hand (docs/PERSISTENCE_PLAN.md section 4): game_events is append-only. The app role got
-- UPDATE and DELETE from the default privileges when the table was created; take them back from
-- every role but the owner. Deleting a whole game still removes its rows: Postgres runs ON DELETE
-- CASCADE as the table's owner. `pnpm db:roles` repeats the revoke after its blanket grant.
DO $$
DECLARE grantee_name text;
BEGIN
  FOR grantee_name IN
    SELECT DISTINCT grantee FROM information_schema.role_table_grants
    WHERE table_schema = 'public' AND table_name = 'game_events'
      AND privilege_type IN ('UPDATE', 'DELETE', 'TRUNCATE') AND grantee <> current_user
  LOOP
    EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON TABLE public.game_events FROM %I', grantee_name);
  END LOOP;
END $$;
