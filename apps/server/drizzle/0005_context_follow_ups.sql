ALTER TABLE "follow_ups" ADD COLUMN "source_contact_id" uuid;--> statement-breakpoint
ALTER TABLE "follow_ups" ADD COLUMN "done_contact_id" uuid;--> statement-breakpoint
ALTER TABLE "plan_items" ADD COLUMN "retry_contact_id" uuid;--> statement-breakpoint
ALTER TABLE "follow_ups" ADD CONSTRAINT "follow_ups_source_contact_id_contacts_id_fk" FOREIGN KEY ("source_contact_id") REFERENCES "public"."contacts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "follow_ups" ADD CONSTRAINT "follow_ups_done_contact_id_contacts_id_fk" FOREIGN KEY ("done_contact_id") REFERENCES "public"."contacts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_items" ADD CONSTRAINT "plan_items_retry_contact_id_contacts_id_fk" FOREIGN KEY ("retry_contact_id") REFERENCES "public"."contacts"("id") ON DELETE set null ON UPDATE no action;