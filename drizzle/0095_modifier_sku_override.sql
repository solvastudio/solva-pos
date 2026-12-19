CREATE TABLE "modifier_sku_override" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"updated_at" timestamptz DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"deleted_at" timestamptz,
	"menu_sku_id" uuid NOT NULL,
	"modifier_id" uuid NOT NULL,
	CONSTRAINT "uq_modifier_sku_override__tenant_id_id" UNIQUE("tenant_id","id")
);
--> statement-breakpoint
CREATE TABLE "modifier_sku_override_item" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"updated_at" timestamptz DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"deleted_at" timestamptz,
	"override_id" uuid NOT NULL,
	"ingredient_sku_id" uuid NOT NULL,
	"replacement_sku_id" uuid,
	"adjust_type" text NOT NULL,
	"qty" numeric(18, 4),
	CONSTRAINT "uq_modifier_sku_override_item__tenant_id_id" UNIQUE("tenant_id","id"),
	CONSTRAINT "ck_modifier_sku_override_item__adjust_type" CHECK (adjust_type IN ('ADD', 'REDUCE', 'REMOVE', 'REPLACE')),
	CONSTRAINT "ck_modifier_sku_override_item__adjust_qty" CHECK (("modifier_sku_override_item"."adjust_type" = 'REMOVE' AND "modifier_sku_override_item"."qty" IS NULL) OR ("modifier_sku_override_item"."adjust_type" IN ('ADD', 'REDUCE', 'REPLACE') AND "modifier_sku_override_item"."qty" IS NOT NULL AND "modifier_sku_override_item"."qty" > 0)),
	CONSTRAINT "ck_modifier_sku_override_item__replacement" CHECK (("modifier_sku_override_item"."adjust_type" = 'REPLACE' AND "modifier_sku_override_item"."replacement_sku_id" IS NOT NULL AND "modifier_sku_override_item"."replacement_sku_id" <> "modifier_sku_override_item"."ingredient_sku_id") OR ("modifier_sku_override_item"."adjust_type" <> 'REPLACE' AND "modifier_sku_override_item"."replacement_sku_id" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "modifier_sku_override" ADD CONSTRAINT "fk_modifier_sku_override__menu_sku" FOREIGN KEY ("tenant_id","menu_sku_id") REFERENCES "public"."sku"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "modifier_sku_override" ADD CONSTRAINT "fk_modifier_sku_override__modifier" FOREIGN KEY ("tenant_id","modifier_id") REFERENCES "public"."modifier"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "modifier_sku_override_item" ADD CONSTRAINT "fk_modifier_sku_override_item__override" FOREIGN KEY ("tenant_id","override_id") REFERENCES "public"."modifier_sku_override"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "modifier_sku_override_item" ADD CONSTRAINT "fk_modifier_sku_override_item__ingredient_sku" FOREIGN KEY ("tenant_id","ingredient_sku_id") REFERENCES "public"."sku"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "modifier_sku_override_item" ADD CONSTRAINT "fk_modifier_sku_override_item__replacement_sku" FOREIGN KEY ("tenant_id","replacement_sku_id") REFERENCES "public"."sku"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_modifier_sku_override__sku_modifier" ON "modifier_sku_override" USING btree ("menu_sku_id","modifier_id") WHERE "modifier_sku_override"."deleted_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_modifier_sku_override_item__ingredient" ON "modifier_sku_override_item" USING btree ("override_id","ingredient_sku_id") WHERE "modifier_sku_override_item"."deleted_at" IS NULL;