ALTER TABLE "outlet" DROP CONSTRAINT "ck_outlet__tax_profile";--> statement-breakpoint
ALTER TABLE "sale" DROP CONSTRAINT "ck_sale__tax_profile";--> statement-breakpoint
ALTER TABLE "category" ADD COLUMN "tax_code" text;--> statement-breakpoint
ALTER TABLE "product" ADD COLUMN "tax_code" text;--> statement-breakpoint
ALTER TABLE "sale" ADD COLUMN "ppn_rate" numeric(7, 4);--> statement-breakpoint
ALTER TABLE "sale" ADD COLUMN "pb1_rate" numeric(7, 4);--> statement-breakpoint
ALTER TABLE "sale_line" ADD COLUMN "tax_code" text;--> statement-breakpoint
ALTER TABLE "category" ADD CONSTRAINT "ck_category__tax_code" CHECK ("category"."tax_code" IS NULL OR "category"."tax_code" IN ('PPN', 'PB1', 'EXEMPT'));--> statement-breakpoint
ALTER TABLE "product" ADD CONSTRAINT "ck_product__tax_code" CHECK ("product"."tax_code" IS NULL OR "product"."tax_code" IN ('PPN', 'PB1'));--> statement-breakpoint
ALTER TABLE "outlet" ADD CONSTRAINT "ck_outlet__tax_profile" CHECK ("outlet"."tax_profile" IN ('NONE', 'PPN', 'PB1', 'PPN_PB1'));--> statement-breakpoint
ALTER TABLE "sale" ADD CONSTRAINT "ck_sale__dual_tax_rates" CHECK ("sale"."tax_profile" <> 'PPN_PB1' OR ("sale"."ppn_rate" IS NOT NULL AND "sale"."pb1_rate" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "sale" ADD CONSTRAINT "ck_sale__single_tax_rates" CHECK ("sale"."tax_profile" = 'PPN_PB1' OR ("sale"."ppn_rate" IS NULL AND "sale"."pb1_rate" IS NULL));--> statement-breakpoint
ALTER TABLE "sale" ADD CONSTRAINT "ck_sale__dual_tax_rate_range" CHECK (("sale"."ppn_rate" IS NULL OR ("sale"."ppn_rate" >= 0 AND "sale"."ppn_rate" <= 100)) AND ("sale"."pb1_rate" IS NULL OR ("sale"."pb1_rate" >= 0 AND "sale"."pb1_rate" <= 100)));--> statement-breakpoint
ALTER TABLE "sale" ADD CONSTRAINT "ck_sale__tax_profile" CHECK (tax_profile IN ('NONE', 'PPN', 'PB1', 'PPN_PB1'));--> statement-breakpoint
ALTER TABLE "sale_line" ADD CONSTRAINT "ck_sale_line__tax_code" CHECK ("sale_line"."tax_code" IS NULL OR "sale_line"."tax_code" IN ('PPN', 'PB1'));--> statement-breakpoint
ALTER TABLE "sale_line" ADD CONSTRAINT "ck_sale_line__tax_code_taxable" CHECK ("sale_line"."tax_code" IS NULL OR "sale_line"."taxable");--> statement-breakpoint

-- ppn_rate / pb1_rate are snapshot facts like tax_rate (BR-TAX-011).
CREATE OR REPLACE FUNCTION solva_guard_sale_dual_tax_rates() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.ppn_rate IS DISTINCT FROM OLD.ppn_rate OR NEW.pb1_rate IS DISTINCT FROM OLD.pb1_rate THEN
    RAISE EXCEPTION 'sale dual tax rates are immutable snapshots';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER "trg_sale__dual_tax_rates_immutable" BEFORE UPDATE ON "sale"
  FOR EACH ROW EXECUTE FUNCTION solva_guard_sale_dual_tax_rates();