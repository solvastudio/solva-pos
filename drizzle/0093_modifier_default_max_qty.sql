ALTER TABLE "modifier" ADD COLUMN "is_default" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "modifier" ADD COLUMN "max_qty" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "modifier" ADD CONSTRAINT "ck_modifier__max_qty" CHECK ("modifier"."max_qty" BETWEEN 1 AND 99);