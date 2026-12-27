ALTER TABLE "cash_cashier" ADD COLUMN "closed_by" uuid;--> statement-breakpoint
ALTER TABLE "cash_cashier" ADD CONSTRAINT "fk_cash_cashier__closed_by" FOREIGN KEY ("tenant_id", "closed_by") REFERENCES "app_user" ("tenant_id", "id") MATCH SIMPLE ON DELETE NO ACTION;--> statement-breakpoint
GRANT UPDATE ("closed_by") ON "cash_cashier" TO solva_app;
