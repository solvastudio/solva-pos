ALTER TABLE "audit_log" DROP CONSTRAINT "ck_audit_log__approver_not_actor";--> statement-breakpoint
ALTER TABLE "credit_note" DROP CONSTRAINT "ck_credit_note__approver_distinct";--> statement-breakpoint
ALTER TABLE "sale" DROP CONSTRAINT "ck_sale__void_approver_distinct";