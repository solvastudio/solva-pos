CREATE TABLE "stock_adjustment" (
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
	"reason" text NOT NULL,
	"total_value_delta" bigint,
	CONSTRAINT "uq_stock_adjustment__doc_no" UNIQUE("tenant_id","doc_no"),
	CONSTRAINT "ck_stock_adjustment__status" CHECK ("stock_adjustment"."status" IN ('DRAFT', 'POSTED')),
	CONSTRAINT "ck_stock_adjustment__reason" CHECK ("stock_adjustment"."reason" IN ('RUSAK', 'KEDALUWARSA', 'KONSUMSI_INTERNAL', 'SAMPEL_PROMO', 'HILANG', 'DITEMUKAN', 'LAINNYA'))
);
--> statement-breakpoint
CREATE TABLE "stock_adjustment_line" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"stock_adjustment_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"sku_id" uuid NOT NULL,
	"uom_id" uuid NOT NULL,
	"conversion_factor" numeric(18, 4) NOT NULL,
	"direction" text NOT NULL,
	"qty" numeric(18, 4) NOT NULL,
	"qty_base" numeric(18, 4) NOT NULL,
	"from_menu_sku_id" uuid,
	"from_menu_portions" numeric(18, 4),
	"value_delta" bigint,
	CONSTRAINT "uq_stock_adjustment_line__line_no" UNIQUE("stock_adjustment_id","line_no"),
	CONSTRAINT "ck_stock_adjustment_line__line_no" CHECK ("stock_adjustment_line"."line_no" > 0),
	CONSTRAINT "ck_stock_adjustment_line__factor" CHECK ("stock_adjustment_line"."conversion_factor" > 0),
	CONSTRAINT "ck_stock_adjustment_line__direction" CHECK ("stock_adjustment_line"."direction" IN ('IN', 'OUT')),
	CONSTRAINT "ck_stock_adjustment_line__qty" CHECK ("stock_adjustment_line"."qty" > 0),
	CONSTRAINT "ck_stock_adjustment_line__qty_base" CHECK ("stock_adjustment_line"."qty_base" > 0),
	CONSTRAINT "ck_stock_adjustment_line__portions" CHECK ("stock_adjustment_line"."from_menu_portions" IS NULL OR "stock_adjustment_line"."from_menu_portions" > 0),
	CONSTRAINT "ck_stock_adjustment_line__menu_pair" CHECK (("stock_adjustment_line"."from_menu_sku_id" IS NULL) = ("stock_adjustment_line"."from_menu_portions" IS NULL)),
	CONSTRAINT "ck_stock_adjustment_line__menu_out" CHECK ("stock_adjustment_line"."from_menu_sku_id" IS NULL OR "stock_adjustment_line"."direction" = 'OUT'),
	CONSTRAINT "ck_stock_adjustment_line__value_sign" CHECK ("stock_adjustment_line"."value_delta" IS NULL OR ("stock_adjustment_line"."direction" = 'OUT' AND "stock_adjustment_line"."value_delta" <= 0) OR ("stock_adjustment_line"."direction" = 'IN' AND "stock_adjustment_line"."value_delta" >= 0))
);
--> statement-breakpoint
CREATE INDEX "ix_stock_adjustment__outlet_date" ON "stock_adjustment" USING btree ("tenant_id","outlet_id","business_date");