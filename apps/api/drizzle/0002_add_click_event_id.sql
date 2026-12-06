ALTER TABLE "clicks" ADD COLUMN "event_id" uuid;--> statement-breakpoint
CREATE UNIQUE INDEX "clicks_event_id_idx" ON "clicks" USING btree ("event_id");