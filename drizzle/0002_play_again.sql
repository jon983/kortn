ALTER TABLE "match_players" ADD COLUMN "wants_rematch" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "matches" ADD COLUMN "call_room" text;--> statement-breakpoint
ALTER TABLE "matches" ADD COLUMN "rematch_id" uuid;--> statement-breakpoint
ALTER TABLE "matches" ADD COLUMN "rematch_closed_by" text;--> statement-breakpoint
ALTER TABLE "matches" ADD CONSTRAINT "matches_rematch_closed_by_users_id_fk" FOREIGN KEY ("rematch_closed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;