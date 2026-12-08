ALTER TABLE "supplier" ADD COLUMN "is_system" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_supplier__tenant_system" ON "supplier" USING btree ("tenant_id") WHERE "supplier"."is_system";--> statement-breakpoint
ALTER TABLE "supplier" ADD CONSTRAINT "ck_supplier__system_not_deleted" CHECK (NOT "supplier"."is_system" OR "supplier"."deleted_at" IS NULL);