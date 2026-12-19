CREATE TABLE "modifier_outlet_block" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"version" bigint NOT NULL,
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"updated_at" timestamptz DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"deleted_at" timestamptz,
	"outlet_id" uuid NOT NULL,
	"modifier_id" uuid NOT NULL,
	CONSTRAINT "uq_modifier_outlet_block__tenant_id_id" UNIQUE("tenant_id","id"),
	CONSTRAINT "uq_modifier_outlet_block__pair" UNIQUE("outlet_id","modifier_id"),
	CONSTRAINT "ck_modifier_outlet_block__version" CHECK ("modifier_outlet_block"."version" > 0)
);
--> statement-breakpoint
ALTER TABLE "modifier_outlet_block" ADD CONSTRAINT "fk_mod_outlet_block__modifier" FOREIGN KEY ("tenant_id","modifier_id") REFERENCES "public"."modifier"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ix_modifier_outlet_block__feed" ON "modifier_outlet_block" USING btree ("tenant_id","outlet_id","version","id");