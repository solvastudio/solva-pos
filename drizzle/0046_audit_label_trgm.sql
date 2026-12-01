CREATE EXTENSION IF NOT EXISTS pg_trgm;--> statement-breakpoint
CREATE INDEX "ix_audit_log__entity_label_trgm" ON "audit_log" USING gin ("entity_label" gin_trgm_ops);
