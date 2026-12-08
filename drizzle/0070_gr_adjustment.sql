CREATE TABLE "gr_adjustment" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"outlet_id" uuid NOT NULL,
	"doc_no" text NOT NULL,
	"status" text NOT NULL,
	"business_date" date NOT NULL,
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"updated_at" timestamptz DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	"posted_at" timestamptz,
	"posted_by" uuid,
	"note" text,
	"goods_receipt_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"is_pkp" boolean NOT NULL,
	"total_cost_delta" bigint DEFAULT 0 NOT NULL,
	"total_ppn_delta" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "uq_gr_adjustment__doc_no" UNIQUE("tenant_id","doc_no"),
	CONSTRAINT "ck_gr_adjustment__status" CHECK ("gr_adjustment"."status" IN ('DRAFT', 'POSTED')),
	CONSTRAINT "ck_gr_adjustment__reason" CHECK ("gr_adjustment"."reason" IN ('BIAYA_SUSULAN', 'REBATE', 'KOREKSI_HARGA', 'KOREKSI_PPN', 'KOREKSI_QTY'))
);
--> statement-breakpoint
CREATE TABLE "gr_adjustment_line" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"gr_adjustment_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"gr_line_id" uuid NOT NULL,
	"sku_id" uuid NOT NULL,
	"uom_id" uuid NOT NULL,
	"conversion_factor" numeric(18, 4) NOT NULL,
	"qty_delta" numeric(18, 4) DEFAULT 0 NOT NULL,
	"qty_bonus_delta" numeric(18, 4) DEFAULT 0 NOT NULL,
	"qty_delta_base" numeric(18, 4) DEFAULT 0 NOT NULL,
	"qty_mode" text,
	"value_delta" bigint DEFAULT 0 NOT NULL,
	"ppn_delta" bigint DEFAULT 0 NOT NULL,
	"qty_value" bigint,
	"cost_delta" bigint,
	"stock_value_delta" bigint,
	"cogs_delta" bigint,
	CONSTRAINT "uq_gr_adjustment_line__line_no" UNIQUE("gr_adjustment_id","line_no"),
	CONSTRAINT "uq_gr_adjustment_line__gr_line" UNIQUE("gr_adjustment_id","gr_line_id"),
	CONSTRAINT "ck_gr_adjustment_line__line_no" CHECK ("gr_adjustment_line"."line_no" > 0),
	CONSTRAINT "ck_gr_adjustment_line__factor" CHECK ("gr_adjustment_line"."conversion_factor" > 0),
	CONSTRAINT "ck_gr_adjustment_line__qty_mode" CHECK ("gr_adjustment_line"."qty_mode" IS NULL OR "gr_adjustment_line"."qty_mode" IN ('UNIT_PRICE', 'TOTAL')),
	CONSTRAINT "ck_gr_adjustment_line__qty_mode_required" CHECK ("gr_adjustment_line"."qty_delta" = 0 OR "gr_adjustment_line"."qty_mode" IS NOT NULL),
	CONSTRAINT "ck_gr_adjustment_line__not_empty" CHECK ("gr_adjustment_line"."qty_delta" <> 0 OR "gr_adjustment_line"."qty_bonus_delta" <> 0 OR "gr_adjustment_line"."value_delta" <> 0 OR "gr_adjustment_line"."ppn_delta" <> 0),
	CONSTRAINT "ck_gr_adjustment_line__cost_split" CHECK ("gr_adjustment_line"."cost_delta" IS NULL OR "gr_adjustment_line"."cost_delta" = "gr_adjustment_line"."stock_value_delta" + "gr_adjustment_line"."cogs_delta")
);
--> statement-breakpoint
CREATE INDEX "ix_gr_adjustment__receipt" ON "gr_adjustment" USING btree ("tenant_id","goods_receipt_id");--> statement-breakpoint
CREATE INDEX "ix_gr_adjustment__outlet_date" ON "gr_adjustment" USING btree ("tenant_id","outlet_id","business_date");--> statement-breakpoint
CREATE INDEX "ix_gr_adjustment_line__gr_line" ON "gr_adjustment_line" USING btree ("tenant_id","gr_line_id");