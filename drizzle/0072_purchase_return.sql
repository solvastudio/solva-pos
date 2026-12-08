CREATE TABLE "purchase_return" (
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
	"supplier_id" uuid NOT NULL,
	"is_pkp" boolean NOT NULL,
	"ppn_amount" bigint DEFAULT 0 NOT NULL,
	"total_value" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "uq_purchase_return__doc_no" UNIQUE("tenant_id","doc_no"),
	CONSTRAINT "ck_purchase_return__status" CHECK ("purchase_return"."status" IN ('DRAFT', 'POSTED')),
	CONSTRAINT "ck_purchase_return__ppn_amount" CHECK ("purchase_return"."ppn_amount" >= 0),
	CONSTRAINT "ck_purchase_return__ppn_pkp" CHECK ("purchase_return"."is_pkp" OR "purchase_return"."ppn_amount" = 0),
	CONSTRAINT "ck_purchase_return__total_value" CHECK ("purchase_return"."total_value" >= 0)
);
--> statement-breakpoint
CREATE TABLE "purchase_return_line" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"purchase_return_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"gr_line_id" uuid NOT NULL,
	"sku_id" uuid NOT NULL,
	"uom_id" uuid NOT NULL,
	"conversion_factor" numeric(18, 4) NOT NULL,
	"qty" numeric(18, 4) NOT NULL,
	"qty_base" numeric(18, 4) NOT NULL,
	"ppn_alloc" bigint DEFAULT 0 NOT NULL,
	"cost_value" bigint,
	"stock_value_delta" bigint,
	"cogs_delta" bigint,
	CONSTRAINT "uq_purchase_return_line__line_no" UNIQUE("purchase_return_id","line_no"),
	CONSTRAINT "uq_purchase_return_line__gr_line" UNIQUE("purchase_return_id","gr_line_id"),
	CONSTRAINT "ck_purchase_return_line__line_no" CHECK ("purchase_return_line"."line_no" > 0),
	CONSTRAINT "ck_purchase_return_line__factor" CHECK ("purchase_return_line"."conversion_factor" > 0),
	CONSTRAINT "ck_purchase_return_line__qty" CHECK ("purchase_return_line"."qty" > 0),
	CONSTRAINT "ck_purchase_return_line__qty_base" CHECK ("purchase_return_line"."qty_base" > 0),
	CONSTRAINT "ck_purchase_return_line__ppn_alloc" CHECK ("purchase_return_line"."ppn_alloc" >= 0),
	CONSTRAINT "ck_purchase_return_line__cost_value" CHECK ("purchase_return_line"."cost_value" IS NULL OR "purchase_return_line"."cost_value" >= 0),
	CONSTRAINT "ck_purchase_return_line__stock_value_delta" CHECK ("purchase_return_line"."stock_value_delta" IS NULL OR "purchase_return_line"."stock_value_delta" <= 0),
	CONSTRAINT "ck_purchase_return_line__cost_split" CHECK ("purchase_return_line"."cost_value" IS NULL OR -"purchase_return_line"."cost_value" = "purchase_return_line"."stock_value_delta" + "purchase_return_line"."cogs_delta")
);
--> statement-breakpoint
CREATE INDEX "ix_purchase_return__receipt" ON "purchase_return" USING btree ("tenant_id","goods_receipt_id");--> statement-breakpoint
CREATE INDEX "ix_purchase_return__outlet_date" ON "purchase_return" USING btree ("tenant_id","outlet_id","business_date");--> statement-breakpoint
CREATE INDEX "ix_purchase_return_line__gr_line" ON "purchase_return_line" USING btree ("tenant_id","gr_line_id");