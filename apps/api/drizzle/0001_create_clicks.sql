CREATE TABLE "clicks" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "clicks_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"link_code" varchar(32) NOT NULL,
	"clicked_at" timestamp with time zone NOT NULL,
	"device" text NOT NULL,
	"country" char(2),
	CONSTRAINT "clicks_device_check" CHECK ("clicks"."device" in ('desktop', 'mobile', 'tablet', 'other'))
);
--> statement-breakpoint
ALTER TABLE "clicks" ADD CONSTRAINT "clicks_link_code_links_code_fk" FOREIGN KEY ("link_code") REFERENCES "public"."links"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "clicks_link_code_idx" ON "clicks" USING btree ("link_code");