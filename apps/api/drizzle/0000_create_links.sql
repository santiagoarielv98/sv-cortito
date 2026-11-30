CREATE TABLE "links" (
	"code" varchar(32) PRIMARY KEY NOT NULL,
	"target_url" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone,
	"clicks" bigint DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE INDEX "links_created_at_idx" ON "links" USING btree ("created_at" DESC NULLS LAST);