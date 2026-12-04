CREATE TABLE "barcode_sequence" (
	"tenant_id" uuid PRIMARY KEY NOT NULL,
	"last_value" bigint DEFAULT 0 NOT NULL,
	"updated_at" timestamptz DEFAULT now() NOT NULL,
	CONSTRAINT "ck_barcode_sequence__range" CHECK ("barcode_sequence"."last_value" BETWEEN 0 AND 9999999999)
);
--> statement-breakpoint
CREATE TABLE "sku_uom_barcode" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"version" bigint NOT NULL,
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"updated_at" timestamptz DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"deleted_at" timestamptz,
	"sku_uom_id" uuid NOT NULL,
	"barcode" text NOT NULL,
	"barcode_key" text NOT NULL,
	"is_primary" boolean DEFAULT false NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "uq_sku_uom_barcode__tenant_id_id" UNIQUE("tenant_id","id"),
	CONSTRAINT "ck_sku_uom_barcode__version" CHECK ("sku_uom_barcode"."version" > 0),
	CONSTRAINT "ck_sku_uom_barcode__barcode_len" CHECK (char_length("sku_uom_barcode"."barcode") BETWEEN 1 AND 64),
	CONSTRAINT "ck_sku_uom_barcode__key_len" CHECK (char_length("sku_uom_barcode"."barcode_key") BETWEEN 1 AND 64)
);
--> statement-breakpoint
DROP INDEX "uq_product__tenant_code";--> statement-breakpoint
DROP INDEX "uq_sku__tenant_code";--> statement-breakpoint
ALTER TABLE "sku_uom_barcode" ADD CONSTRAINT "fk_sku_uom_barcode__sku_uom" FOREIGN KEY ("tenant_id","sku_uom_id") REFERENCES "public"."sku_uom"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ix_sku_uom_barcode__feed" ON "sku_uom_barcode" USING btree ("tenant_id","version","id");--> statement-breakpoint
CREATE INDEX "ix_sku_uom_barcode__sku_uom" ON "sku_uom_barcode" USING btree ("tenant_id","sku_uom_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_sku_uom_barcode__tenant_key" ON "sku_uom_barcode" USING btree ("tenant_id","barcode_key") WHERE "sku_uom_barcode"."deleted_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_sku_uom_barcode__primary" ON "sku_uom_barcode" USING btree ("sku_uom_id") WHERE "sku_uom_barcode"."is_primary" AND "sku_uom_barcode"."deleted_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_product__tenant_code" ON "product" USING btree ("tenant_id",lower("code")) WHERE "product"."deleted_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_sku__tenant_code" ON "sku" USING btree ("tenant_id",lower("sku_code")) WHERE "sku"."deleted_at" IS NULL;