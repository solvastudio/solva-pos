CREATE TABLE "unknown_barcode" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"outlet_id" uuid NOT NULL,
	"barcode" text NOT NULL,
	"barcode_key" text NOT NULL,
	"scan_count" integer NOT NULL,
	"first_seen_at" timestamptz NOT NULL,
	"last_seen_at" timestamptz NOT NULL,
	"status" text DEFAULT 'OPEN' NOT NULL,
	"status_changed_at" timestamptz,
	"status_changed_by" uuid,
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"updated_at" timestamptz DEFAULT now() NOT NULL,
	CONSTRAINT "uq_unknown_barcode__tenant_outlet_key" UNIQUE("tenant_id","outlet_id","barcode_key"),
	CONSTRAINT "ck_unknown_barcode__barcode_len" CHECK (char_length("unknown_barcode"."barcode") BETWEEN 1 AND 64),
	CONSTRAINT "ck_unknown_barcode__barcode_key_len" CHECK (char_length("unknown_barcode"."barcode_key") BETWEEN 1 AND 64),
	CONSTRAINT "ck_unknown_barcode__scan_count" CHECK ("unknown_barcode"."scan_count" > 0),
	CONSTRAINT "ck_unknown_barcode__status" CHECK ("unknown_barcode"."status" IN ('OPEN', 'IGNORED', 'RESOLVED'))
);
--> statement-breakpoint
ALTER TABLE "idempotency_command" DROP CONSTRAINT "ck_idempotency_command__type";--> statement-breakpoint
CREATE INDEX "ix_unknown_barcode__tenant_status_seen" ON "unknown_barcode" USING btree ("tenant_id","status","last_seen_at" DESC);--> statement-breakpoint
ALTER TABLE "idempotency_command" ADD CONSTRAINT "ck_idempotency_command__type" CHECK (command_type IN ('FinalizeSale', 'VoidSale', 'FinalizeCreditNote', 'OpenShift', 'RecordCashMovement', 'CloseShift', 'AppendBillEvents', 'HandOverBill', 'AcceptBill', 'CancelBillHandover', 'AppendAudit', 'ReportPinState', 'ReportUnknownBarcodes'));