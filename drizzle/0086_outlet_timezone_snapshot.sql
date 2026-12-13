-- touches-existing-data
-- Snapshot of the outlet time zone on dated documents (BR-TIM-007).

-- 1) Add nullable column to the 10 dated document header tables.
ALTER TABLE "sale" ADD COLUMN "outlet_timezone" text;--> statement-breakpoint
ALTER TABLE "credit_note" ADD COLUMN "outlet_timezone" text;--> statement-breakpoint
ALTER TABLE "cash_cashier" ADD COLUMN "outlet_timezone" text;--> statement-breakpoint
ALTER TABLE "bill" ADD COLUMN "outlet_timezone" text;--> statement-breakpoint
ALTER TABLE "goods_receipt" ADD COLUMN "outlet_timezone" text;--> statement-breakpoint
ALTER TABLE "gr_adjustment" ADD COLUMN "outlet_timezone" text;--> statement-breakpoint
ALTER TABLE "purchase_return" ADD COLUMN "outlet_timezone" text;--> statement-breakpoint
ALTER TABLE "stock_adjustment" ADD COLUMN "outlet_timezone" text;--> statement-breakpoint
ALTER TABLE "transfer" ADD COLUMN "outlet_timezone" text;--> statement-breakpoint
ALTER TABLE "stocktake" ADD COLUMN "outlet_timezone" text;--> statement-breakpoint

-- 2) Backfill from the current outlet time zone (dev data only; no production clients yet).
-- The migrator role is NOBYPASSRLS and tables use FORCE RLS: lift FORCE only for the backfill.
ALTER TABLE "outlet" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "sale" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
UPDATE "sale" AS t SET "outlet_timezone" = o."timezone"
FROM "outlet" AS o
WHERE o."tenant_id" = t."tenant_id" AND o."id" = t."outlet_id";--> statement-breakpoint
ALTER TABLE "sale" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "credit_note" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
UPDATE "credit_note" AS t SET "outlet_timezone" = o."timezone"
FROM "outlet" AS o
WHERE o."tenant_id" = t."tenant_id" AND o."id" = t."outlet_id";--> statement-breakpoint
ALTER TABLE "credit_note" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "cash_cashier" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
UPDATE "cash_cashier" AS t SET "outlet_timezone" = o."timezone"
FROM "outlet" AS o
WHERE o."tenant_id" = t."tenant_id" AND o."id" = t."outlet_id";--> statement-breakpoint
ALTER TABLE "cash_cashier" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "bill" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
UPDATE "bill" AS t SET "outlet_timezone" = o."timezone"
FROM "outlet" AS o
WHERE o."tenant_id" = t."tenant_id" AND o."id" = t."outlet_id";--> statement-breakpoint
ALTER TABLE "bill" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "goods_receipt" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "goods_receipt" DISABLE TRIGGER USER;--> statement-breakpoint
UPDATE "goods_receipt" AS t SET "outlet_timezone" = o."timezone"
FROM "outlet" AS o
WHERE o."tenant_id" = t."tenant_id" AND o."id" = t."outlet_id";--> statement-breakpoint
ALTER TABLE "goods_receipt" ENABLE TRIGGER USER;--> statement-breakpoint
ALTER TABLE "goods_receipt" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "gr_adjustment" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "gr_adjustment" DISABLE TRIGGER USER;--> statement-breakpoint
UPDATE "gr_adjustment" AS t SET "outlet_timezone" = o."timezone"
FROM "outlet" AS o
WHERE o."tenant_id" = t."tenant_id" AND o."id" = t."outlet_id";--> statement-breakpoint
ALTER TABLE "gr_adjustment" ENABLE TRIGGER USER;--> statement-breakpoint
ALTER TABLE "gr_adjustment" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "purchase_return" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "purchase_return" DISABLE TRIGGER USER;--> statement-breakpoint
UPDATE "purchase_return" AS t SET "outlet_timezone" = o."timezone"
FROM "outlet" AS o
WHERE o."tenant_id" = t."tenant_id" AND o."id" = t."outlet_id";--> statement-breakpoint
ALTER TABLE "purchase_return" ENABLE TRIGGER USER;--> statement-breakpoint
ALTER TABLE "purchase_return" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "stock_adjustment" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "stock_adjustment" DISABLE TRIGGER USER;--> statement-breakpoint
UPDATE "stock_adjustment" AS t SET "outlet_timezone" = o."timezone"
FROM "outlet" AS o
WHERE o."tenant_id" = t."tenant_id" AND o."id" = t."outlet_id";--> statement-breakpoint
ALTER TABLE "stock_adjustment" ENABLE TRIGGER USER;--> statement-breakpoint
ALTER TABLE "stock_adjustment" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "transfer" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "transfer" DISABLE TRIGGER USER;--> statement-breakpoint
UPDATE "transfer" AS t SET "outlet_timezone" = o."timezone"
FROM "outlet" AS o
WHERE o."tenant_id" = t."tenant_id" AND o."id" = t."outlet_id";--> statement-breakpoint
ALTER TABLE "transfer" ENABLE TRIGGER USER;--> statement-breakpoint
ALTER TABLE "transfer" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "stocktake" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "stocktake" DISABLE TRIGGER USER;--> statement-breakpoint
UPDATE "stocktake" AS t SET "outlet_timezone" = o."timezone"
FROM "outlet" AS o
WHERE o."tenant_id" = t."tenant_id" AND o."id" = t."outlet_id";--> statement-breakpoint
ALTER TABLE "stocktake" ENABLE TRIGGER USER;--> statement-breakpoint
ALTER TABLE "stocktake" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "outlet" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

-- 3) Enforce NOT NULL and valid IANA timezone CHECK constraint.
ALTER TABLE "sale" ALTER COLUMN "outlet_timezone" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "sale" ADD CONSTRAINT "ck_sale__outlet_timezone" CHECK ("sale"."outlet_timezone" IN ('Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura'));--> statement-breakpoint
ALTER TABLE "credit_note" ALTER COLUMN "outlet_timezone" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "credit_note" ADD CONSTRAINT "ck_credit_note__outlet_timezone" CHECK ("credit_note"."outlet_timezone" IN ('Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura'));--> statement-breakpoint
ALTER TABLE "cash_cashier" ALTER COLUMN "outlet_timezone" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "cash_cashier" ADD CONSTRAINT "ck_cash_cashier__outlet_timezone" CHECK ("cash_cashier"."outlet_timezone" IN ('Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura'));--> statement-breakpoint
ALTER TABLE "bill" ALTER COLUMN "outlet_timezone" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "bill" ADD CONSTRAINT "ck_bill__outlet_timezone" CHECK ("bill"."outlet_timezone" IN ('Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura'));--> statement-breakpoint
ALTER TABLE "goods_receipt" ALTER COLUMN "outlet_timezone" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "goods_receipt" ADD CONSTRAINT "ck_goods_receipt__outlet_timezone" CHECK ("goods_receipt"."outlet_timezone" IN ('Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura'));--> statement-breakpoint
ALTER TABLE "gr_adjustment" ALTER COLUMN "outlet_timezone" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "gr_adjustment" ADD CONSTRAINT "ck_gr_adjustment__outlet_timezone" CHECK ("gr_adjustment"."outlet_timezone" IN ('Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura'));--> statement-breakpoint
ALTER TABLE "purchase_return" ALTER COLUMN "outlet_timezone" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "purchase_return" ADD CONSTRAINT "ck_purchase_return__outlet_timezone" CHECK ("purchase_return"."outlet_timezone" IN ('Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura'));--> statement-breakpoint
ALTER TABLE "stock_adjustment" ALTER COLUMN "outlet_timezone" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "stock_adjustment" ADD CONSTRAINT "ck_stock_adjustment__outlet_timezone" CHECK ("stock_adjustment"."outlet_timezone" IN ('Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura'));--> statement-breakpoint
ALTER TABLE "transfer" ALTER COLUMN "outlet_timezone" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "transfer" ADD CONSTRAINT "ck_transfer__outlet_timezone" CHECK ("transfer"."outlet_timezone" IN ('Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura'));--> statement-breakpoint
ALTER TABLE "stocktake" ALTER COLUMN "outlet_timezone" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "stocktake" ADD CONSTRAINT "ck_stocktake__outlet_timezone" CHECK ("stocktake"."outlet_timezone" IN ('Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura'));--> statement-breakpoint

-- 4) Fill outlet_timezone from the outlet when an insert omits it (raw SQL, older devices) and make the
-- fact immutable afterwards. The NOT NULL check runs after BEFORE INSERT triggers.
CREATE OR REPLACE FUNCTION solva_fill_outlet_timezone() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.outlet_timezone IS NULL THEN
    SELECT o.timezone INTO NEW.outlet_timezone
    FROM outlet AS o
    WHERE o.tenant_id = NEW.tenant_id AND o.id = NEW.outlet_id;
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER "trg_sale__fill_outlet_timezone" BEFORE INSERT ON "sale"
  FOR EACH ROW EXECUTE FUNCTION solva_fill_outlet_timezone();--> statement-breakpoint
CREATE TRIGGER "trg_credit_note__fill_outlet_timezone" BEFORE INSERT ON "credit_note"
  FOR EACH ROW EXECUTE FUNCTION solva_fill_outlet_timezone();--> statement-breakpoint
CREATE TRIGGER "trg_cash_cashier__fill_outlet_timezone" BEFORE INSERT ON "cash_cashier"
  FOR EACH ROW EXECUTE FUNCTION solva_fill_outlet_timezone();--> statement-breakpoint
CREATE TRIGGER "trg_bill__fill_outlet_timezone" BEFORE INSERT ON "bill"
  FOR EACH ROW EXECUTE FUNCTION solva_fill_outlet_timezone();--> statement-breakpoint
CREATE TRIGGER "trg_goods_receipt__fill_outlet_timezone" BEFORE INSERT ON "goods_receipt"
  FOR EACH ROW EXECUTE FUNCTION solva_fill_outlet_timezone();--> statement-breakpoint
CREATE TRIGGER "trg_gr_adjustment__fill_outlet_timezone" BEFORE INSERT ON "gr_adjustment"
  FOR EACH ROW EXECUTE FUNCTION solva_fill_outlet_timezone();--> statement-breakpoint
CREATE TRIGGER "trg_purchase_return__fill_outlet_timezone" BEFORE INSERT ON "purchase_return"
  FOR EACH ROW EXECUTE FUNCTION solva_fill_outlet_timezone();--> statement-breakpoint
CREATE TRIGGER "trg_stock_adjustment__fill_outlet_timezone" BEFORE INSERT ON "stock_adjustment"
  FOR EACH ROW EXECUTE FUNCTION solva_fill_outlet_timezone();--> statement-breakpoint
CREATE TRIGGER "trg_transfer__fill_outlet_timezone" BEFORE INSERT ON "transfer"
  FOR EACH ROW EXECUTE FUNCTION solva_fill_outlet_timezone();--> statement-breakpoint
CREATE TRIGGER "trg_stocktake__fill_outlet_timezone" BEFORE INSERT ON "stocktake"
  FOR EACH ROW EXECUTE FUNCTION solva_fill_outlet_timezone();--> statement-breakpoint

CREATE OR REPLACE FUNCTION solva_guard_outlet_timezone() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.outlet_timezone IS DISTINCT FROM OLD.outlet_timezone THEN
    RAISE EXCEPTION 'outlet_timezone is an immutable snapshot';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER "trg_sale__outlet_timezone_immutable" BEFORE UPDATE ON "sale"
  FOR EACH ROW EXECUTE FUNCTION solva_guard_outlet_timezone();--> statement-breakpoint
CREATE TRIGGER "trg_credit_note__outlet_timezone_immutable" BEFORE UPDATE ON "credit_note"
  FOR EACH ROW EXECUTE FUNCTION solva_guard_outlet_timezone();--> statement-breakpoint
CREATE TRIGGER "trg_cash_cashier__outlet_timezone_immutable" BEFORE UPDATE ON "cash_cashier"
  FOR EACH ROW EXECUTE FUNCTION solva_guard_outlet_timezone();--> statement-breakpoint
CREATE TRIGGER "trg_bill__outlet_timezone_immutable" BEFORE UPDATE ON "bill"
  FOR EACH ROW EXECUTE FUNCTION solva_guard_outlet_timezone();--> statement-breakpoint
CREATE TRIGGER "trg_goods_receipt__outlet_timezone_immutable" BEFORE UPDATE ON "goods_receipt"
  FOR EACH ROW EXECUTE FUNCTION solva_guard_outlet_timezone();--> statement-breakpoint
CREATE TRIGGER "trg_gr_adjustment__outlet_timezone_immutable" BEFORE UPDATE ON "gr_adjustment"
  FOR EACH ROW EXECUTE FUNCTION solva_guard_outlet_timezone();--> statement-breakpoint
CREATE TRIGGER "trg_purchase_return__outlet_timezone_immutable" BEFORE UPDATE ON "purchase_return"
  FOR EACH ROW EXECUTE FUNCTION solva_guard_outlet_timezone();--> statement-breakpoint
CREATE TRIGGER "trg_stock_adjustment__outlet_timezone_immutable" BEFORE UPDATE ON "stock_adjustment"
  FOR EACH ROW EXECUTE FUNCTION solva_guard_outlet_timezone();--> statement-breakpoint
CREATE TRIGGER "trg_transfer__outlet_timezone_immutable" BEFORE UPDATE ON "transfer"
  FOR EACH ROW EXECUTE FUNCTION solva_guard_outlet_timezone();--> statement-breakpoint
CREATE TRIGGER "trg_stocktake__outlet_timezone_immutable" BEFORE UPDATE ON "stocktake"
  FOR EACH ROW EXECUTE FUNCTION solva_guard_outlet_timezone();
