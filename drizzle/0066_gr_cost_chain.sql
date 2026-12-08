CREATE TABLE "goods_receipt_charge" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"goods_receipt_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"label" text NOT NULL,
	"amount" bigint NOT NULL,
	CONSTRAINT "uq_goods_receipt_charge__line_no" UNIQUE("goods_receipt_id","line_no"),
	CONSTRAINT "ck_goods_receipt_charge__line_no" CHECK ("goods_receipt_charge"."line_no" > 0),
	CONSTRAINT "ck_goods_receipt_charge__label_len" CHECK (char_length("goods_receipt_charge"."label") BETWEEN 1 AND 60),
	CONSTRAINT "ck_goods_receipt_charge__amount" CHECK ("goods_receipt_charge"."amount" >= 0)
);
--> statement-breakpoint
ALTER TABLE "goods_receipt_line" DROP CONSTRAINT "ck_goods_receipt_line__qty";--> statement-breakpoint
ALTER TABLE "goods_receipt_line" DROP CONSTRAINT "ck_goods_receipt_line__qty_base";--> statement-breakpoint
ALTER TABLE "goods_receipt" ALTER COLUMN "supplier_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "goods_receipt" ADD COLUMN "no_invoice_reason" text;--> statement-breakpoint
ALTER TABLE "goods_receipt" ADD COLUMN "supplier_invoice_date" date;--> statement-breakpoint
ALTER TABLE "goods_receipt" ADD COLUMN "is_pkp" boolean;--> statement-breakpoint
ALTER TABLE "goods_receipt" ADD COLUMN "gross_total" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "goods_receipt" ADD COLUMN "line_discount_total" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "goods_receipt" ADD COLUMN "doc_discount_type" text;--> statement-breakpoint
ALTER TABLE "goods_receipt" ADD COLUMN "doc_discount_pct" numeric(7, 4);--> statement-breakpoint
ALTER TABLE "goods_receipt" ADD COLUMN "doc_discount_input" bigint;--> statement-breakpoint
ALTER TABLE "goods_receipt" ADD COLUMN "doc_discount_amount" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "goods_receipt" ADD COLUMN "charges_total" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "goods_receipt" ADD COLUMN "ppn_amount" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "goods_receipt" ADD COLUMN "invoice_total" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "goods_receipt" ADD COLUMN "alloc_mode" text DEFAULT 'AUTO' NOT NULL;--> statement-breakpoint
ALTER TABLE "goods_receipt_line" ADD COLUMN "qty_bonus" numeric(18, 4) DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "goods_receipt_line" ADD COLUMN "qty_bonus_base" numeric(18, 4) DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "goods_receipt_line" ADD COLUMN "discount_type" text;--> statement-breakpoint
ALTER TABLE "goods_receipt_line" ADD COLUMN "discount_pct" numeric(7, 4);--> statement-breakpoint
ALTER TABLE "goods_receipt_line" ADD COLUMN "discount_input" bigint;--> statement-breakpoint
ALTER TABLE "goods_receipt_line" ADD COLUMN "line_discount" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "goods_receipt_line" ADD COLUMN "line_net" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "goods_receipt_line" ADD COLUMN "doc_discount_alloc" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "goods_receipt_line" ADD COLUMN "charge_alloc" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "goods_receipt_line" ADD COLUMN "taxable" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "goods_receipt_line" ADD COLUMN "ppn_alloc" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "goods_receipt_line" ADD COLUMN "cost_value" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "goods_receipt" ADD CONSTRAINT "ck_goods_receipt__no_invoice_reason_len" CHECK ("goods_receipt"."no_invoice_reason" IS NULL OR char_length("goods_receipt"."no_invoice_reason") BETWEEN 1 AND 200);--> statement-breakpoint
ALTER TABLE "goods_receipt" ADD CONSTRAINT "ck_goods_receipt__invoice_ref" CHECK ("goods_receipt"."status" <> 'POSTED' OR (("goods_receipt"."supplier_ref" IS NULL) <> ("goods_receipt"."no_invoice_reason" IS NULL)));--> statement-breakpoint
ALTER TABLE "goods_receipt" ADD CONSTRAINT "ck_goods_receipt__pkp_posted" CHECK ("goods_receipt"."status" <> 'POSTED' OR "goods_receipt"."is_pkp" IS NOT NULL);--> statement-breakpoint
ALTER TABLE "goods_receipt" ADD CONSTRAINT "ck_goods_receipt__doc_discount_type" CHECK (doc_discount_type IS NULL OR doc_discount_type IN ('PERCENT', 'NOMINAL'));--> statement-breakpoint
ALTER TABLE "goods_receipt" ADD CONSTRAINT "ck_goods_receipt__doc_discount_pct" CHECK ("goods_receipt"."doc_discount_pct" IS NULL OR ("goods_receipt"."doc_discount_pct" >= 0 AND "goods_receipt"."doc_discount_pct" <= 100));--> statement-breakpoint
ALTER TABLE "goods_receipt" ADD CONSTRAINT "ck_goods_receipt__doc_discount_input" CHECK ("goods_receipt"."doc_discount_input" IS NULL OR "goods_receipt"."doc_discount_input" >= 0);--> statement-breakpoint
ALTER TABLE "goods_receipt" ADD CONSTRAINT "ck_goods_receipt__doc_discount_pair" CHECK (("goods_receipt"."doc_discount_type" IS NULL) = ("goods_receipt"."doc_discount_pct" IS NULL AND "goods_receipt"."doc_discount_input" IS NULL));--> statement-breakpoint
ALTER TABLE "goods_receipt" ADD CONSTRAINT "ck_goods_receipt__amounts" CHECK ("goods_receipt"."gross_total" >= 0 AND "goods_receipt"."line_discount_total" >= 0 AND "goods_receipt"."doc_discount_amount" >= 0 AND "goods_receipt"."charges_total" >= 0 AND "goods_receipt"."ppn_amount" >= 0 AND "goods_receipt"."invoice_total" >= 0);--> statement-breakpoint
ALTER TABLE "goods_receipt" ADD CONSTRAINT "ck_goods_receipt__alloc_mode" CHECK (alloc_mode IN ('AUTO', 'MANUAL'));--> statement-breakpoint
ALTER TABLE "goods_receipt_line" ADD CONSTRAINT "ck_goods_receipt_line__qty_bonus" CHECK ("goods_receipt_line"."qty_bonus" >= 0);--> statement-breakpoint
ALTER TABLE "goods_receipt_line" ADD CONSTRAINT "ck_goods_receipt_line__qty_total" CHECK ("goods_receipt_line"."qty" + "goods_receipt_line"."qty_bonus" > 0);--> statement-breakpoint
ALTER TABLE "goods_receipt_line" ADD CONSTRAINT "ck_goods_receipt_line__qty_bonus_base" CHECK ("goods_receipt_line"."qty_bonus_base" >= 0);--> statement-breakpoint
ALTER TABLE "goods_receipt_line" ADD CONSTRAINT "ck_goods_receipt_line__discount_type" CHECK (discount_type IS NULL OR discount_type IN ('PERCENT', 'NOMINAL'));--> statement-breakpoint
ALTER TABLE "goods_receipt_line" ADD CONSTRAINT "ck_goods_receipt_line__discount_pct" CHECK ("goods_receipt_line"."discount_pct" IS NULL OR ("goods_receipt_line"."discount_pct" >= 0 AND "goods_receipt_line"."discount_pct" <= 100));--> statement-breakpoint
ALTER TABLE "goods_receipt_line" ADD CONSTRAINT "ck_goods_receipt_line__discount_input" CHECK ("goods_receipt_line"."discount_input" IS NULL OR "goods_receipt_line"."discount_input" >= 0);--> statement-breakpoint
ALTER TABLE "goods_receipt_line" ADD CONSTRAINT "ck_goods_receipt_line__discount_pair" CHECK (("goods_receipt_line"."discount_type" IS NULL) = ("goods_receipt_line"."discount_pct" IS NULL AND "goods_receipt_line"."discount_input" IS NULL));--> statement-breakpoint
ALTER TABLE "goods_receipt_line" ADD CONSTRAINT "ck_goods_receipt_line__line_discount" CHECK ("goods_receipt_line"."line_discount" >= 0);--> statement-breakpoint
ALTER TABLE "goods_receipt_line" ADD CONSTRAINT "ck_goods_receipt_line__line_net" CHECK ("goods_receipt_line"."line_net" = "goods_receipt_line"."line_value" - "goods_receipt_line"."line_discount" AND "goods_receipt_line"."line_net" >= 0);--> statement-breakpoint
ALTER TABLE "goods_receipt_line" ADD CONSTRAINT "ck_goods_receipt_line__doc_discount_alloc" CHECK ("goods_receipt_line"."doc_discount_alloc" >= 0 AND "goods_receipt_line"."doc_discount_alloc" <= "goods_receipt_line"."line_net");--> statement-breakpoint
ALTER TABLE "goods_receipt_line" ADD CONSTRAINT "ck_goods_receipt_line__charge_alloc" CHECK ("goods_receipt_line"."charge_alloc" >= 0);--> statement-breakpoint
ALTER TABLE "goods_receipt_line" ADD CONSTRAINT "ck_goods_receipt_line__ppn_alloc" CHECK ("goods_receipt_line"."ppn_alloc" >= 0);--> statement-breakpoint
ALTER TABLE "goods_receipt_line" ADD CONSTRAINT "ck_goods_receipt_line__cost_value" CHECK ("goods_receipt_line"."cost_value" >= 0);--> statement-breakpoint
ALTER TABLE "goods_receipt_line" ADD CONSTRAINT "ck_goods_receipt_line__qty" CHECK ("goods_receipt_line"."qty" >= 0);--> statement-breakpoint
ALTER TABLE "goods_receipt_line" ADD CONSTRAINT "ck_goods_receipt_line__qty_base" CHECK ("goods_receipt_line"."qty_base" >= 0);