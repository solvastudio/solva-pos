ALTER TABLE "idempotency_command" DROP CONSTRAINT "ck_idempotency_command__type";--> statement-breakpoint
ALTER TABLE "idempotency_command" ADD CONSTRAINT "ck_idempotency_command__type" CHECK (command_type IN ('FinalizeSale', 'VoidSale', 'FinalizeCreditNote', 'OpenShift', 'CorrectOpeningCash', 'RecordCashMovement', 'CloseShift', 'AppendBillEvents', 'HandOverBill', 'AcceptBill', 'CancelBillHandover', 'AppendAudit', 'ReportPinState', 'ReportUnknownBarcodes'));--> statement-breakpoint
GRANT UPDATE ("opening_cash") ON "cash_cashier" TO solva_app;
