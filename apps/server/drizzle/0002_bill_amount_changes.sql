CREATE TABLE "bill_amount_changes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"bill_id" uuid NOT NULL,
	"amount_pence" integer NOT NULL,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bill_amount_changes_nonneg" CHECK ("bill_amount_changes"."amount_pence" >= 0)
);
--> statement-breakpoint
ALTER TABLE "bill_amount_changes" ADD CONSTRAINT "bill_amount_changes_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bill_amount_changes" ADD CONSTRAINT "bill_amount_changes_bill_id_bills_id_fk" FOREIGN KEY ("bill_id") REFERENCES "public"."bills"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bill_amount_changes_bill_idx" ON "bill_amount_changes" USING btree ("bill_id","changed_at");