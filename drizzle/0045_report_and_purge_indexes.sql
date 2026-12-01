CREATE INDEX "ix_audit_log__tenant_outlet_seq" ON "audit_log" USING btree ("tenant_id","outlet_id","chain_seq");--> statement-breakpoint
CREATE INDEX "ix_audit_log__tenant_occurred" ON "audit_log" USING btree ("tenant_id","occurred_at");--> statement-breakpoint
CREATE INDEX "ix_member_code__tenant_settled" ON "member_code" USING btree ("tenant_id",COALESCE("used_at", "revoked_at", "expires_at"));--> statement-breakpoint
CREATE INDEX "ix_data_flag__tenant_code_bdate" ON "data_flag" USING btree ("tenant_id","flag_code","business_date");