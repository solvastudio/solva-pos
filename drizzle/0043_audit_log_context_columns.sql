ALTER TABLE "audit_log" ADD COLUMN "channel" text;--> statement-breakpoint
ALTER TABLE "audit_log" ADD COLUMN "batch_id" uuid;--> statement-breakpoint
ALTER TABLE "audit_log" ADD COLUMN "ip_trunc" text;--> statement-breakpoint
ALTER TABLE "audit_log" ADD COLUMN "ua_family" text;--> statement-breakpoint
ALTER TABLE "audit_log" ADD COLUMN "entity_label" text;--> statement-breakpoint
ALTER TABLE "audit_log" ADD COLUMN "root_entity_type" text;--> statement-breakpoint
ALTER TABLE "audit_log" ADD COLUMN "root_entity_id" uuid;--> statement-breakpoint
CREATE INDEX "ix_audit_log__tenant_actor" ON "audit_log" USING btree ("tenant_id","actor_user_id","recorded_at");--> statement-breakpoint
CREATE INDEX "ix_audit_log__tenant_root" ON "audit_log" USING btree ("tenant_id","root_entity_type","root_entity_id");--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "ck_audit_log__channel" CHECK ("audit_log"."channel" IN ('ADMIN','IMPORT','POS','SYSTEM','PLATFORM'));--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "ck_audit_log__ip_trunc_len" CHECK (char_length("audit_log"."ip_trunc") <= 45);--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "ck_audit_log__ua_family_len" CHECK (char_length("audit_log"."ua_family") <= 40);--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "ck_audit_log__entity_label_len" CHECK (char_length("audit_log"."entity_label") <= 200);--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "ck_audit_log__root_pair" CHECK (("audit_log"."root_entity_type" IS NULL) = ("audit_log"."root_entity_id" IS NULL));