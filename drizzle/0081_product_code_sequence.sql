CREATE TABLE "product_code_sequence" (
	"tenant_id" uuid NOT NULL,
	"prefix" text NOT NULL,
	"last_value" bigint DEFAULT 0 NOT NULL,
	"updated_at" timestamptz DEFAULT now() NOT NULL,
	CONSTRAINT "pk_product_code_sequence" PRIMARY KEY("tenant_id","prefix"),
	CONSTRAINT "ck_product_code_sequence__prefix" CHECK ("product_code_sequence"."prefix" ~ '^[A-Z0-9]{1,4}$'),
	CONSTRAINT "ck_product_code_sequence__range" CHECK ("product_code_sequence"."last_value" BETWEEN 0 AND 9999999999)
);
