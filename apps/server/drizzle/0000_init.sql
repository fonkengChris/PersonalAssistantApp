CREATE TYPE "public"."bill_event_status" AS ENUM('upcoming', 'covered', 'paid');--> statement-breakpoint
CREATE TYPE "public"."bill_frequency" AS ENUM('monthly', 'quarterly', 'annual', 'custom');--> statement-breakpoint
CREATE TYPE "public"."bill_method" AS ENUM('direct_debit', 'standing_order', 'manual');--> statement-breakpoint
CREATE TYPE "public"."contact_channel" AS ENUM('phone', 'sms', 'whatsapp', 'in_person');--> statement-breakpoint
CREATE TYPE "public"."contact_direction" AS ENUM('out', 'in');--> statement-breakpoint
CREATE TYPE "public"."contact_mode" AS ENUM('call', 'text');--> statement-breakpoint
CREATE TYPE "public"."contact_outcome" AS ENUM('reached', 'message', 'no_answer');--> statement-breakpoint
CREATE TYPE "public"."contact_source" AS ENUM('manual', 'tasker');--> statement-breakpoint
CREATE TYPE "public"."contact_type" AS ENUM('call', 'text', 'visit');--> statement-breakpoint
CREATE TYPE "public"."plan_item_status" AS ENUM('planned', 'done', 'skipped', 'carried');--> statement-breakpoint
CREATE TYPE "public"."scheduler_run_status" AS ENUM('running', 'succeeded', 'failed');--> statement-breakpoint
CREATE TABLE "user" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"email_verified" boolean DEFAULT false NOT NULL,
	"image" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "bank_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"bank" text,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bank_accounts_user_id_name_unique" UNIQUE("user_id","name")
);
--> statement-breakpoint
CREATE TABLE "bill_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"bill_id" uuid NOT NULL,
	"nominal_on" date NOT NULL,
	"due_on" date NOT NULL,
	"amount_pence" integer NOT NULL,
	"status" "bill_event_status" DEFAULT 'upcoming' NOT NULL,
	"covered_at" timestamp with time zone,
	"paid_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bill_events_bill_id_nominal_on_unique" UNIQUE("bill_id","nominal_on"),
	CONSTRAINT "bill_events_amount_nonneg" CHECK ("bill_events"."amount_pence" >= 0)
);
--> statement-breakpoint
CREATE TABLE "bills" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"account_id" uuid NOT NULL,
	"name" text NOT NULL,
	"amount_pence" integer NOT NULL,
	"currency" char(3) DEFAULT 'GBP' NOT NULL,
	"frequency" "bill_frequency" NOT NULL,
	"interval_months" smallint,
	"collection_day" smallint NOT NULL,
	"starts_on" date NOT NULL,
	"method" "bill_method" DEFAULT 'direct_debit' NOT NULL,
	"renewal_on" date,
	"trial_ends_on" date,
	"active" boolean DEFAULT true NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bills_amount_nonneg" CHECK ("bills"."amount_pence" >= 0),
	CONSTRAINT "bills_collection_day" CHECK ("bills"."collection_day" between 1 and 31),
	CONSTRAINT "bills_custom_interval" CHECK (("bills"."frequency" = 'custom') = ("bills"."interval_months" is not null) and ("bills"."interval_months" is null or "bills"."interval_months" > 0))
);
--> statement-breakpoint
CREATE TABLE "payday_cover" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"account_id" uuid NOT NULL,
	"period_start" date NOT NULL,
	"covered_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payday_cover_account_id_period_start_unique" UNIQUE("account_id","period_start")
);
--> statement-breakpoint
CREATE TABLE "circles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"default_rhythm_days" smallint NOT NULL,
	"default_mode" "contact_mode" NOT NULL,
	"closeness_weight" real NOT NULL,
	"sort_order" smallint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "circles_user_id_name_unique" UNIQUE("user_id","name"),
	CONSTRAINT "circles_rhythm_positive" CHECK ("circles"."default_rhythm_days" > 0)
);
--> statement-breakpoint
CREATE TABLE "contacts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"person_id" uuid NOT NULL,
	"type" "contact_type" NOT NULL,
	"channel" "contact_channel" NOT NULL,
	"direction" "contact_direction" NOT NULL,
	"outcome" "contact_outcome" NOT NULL,
	"duration_sec" integer,
	"note" text,
	"at" timestamp with time zone NOT NULL,
	"source" "contact_source" DEFAULT 'manual' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "contacts_duration_nonneg" CHECK ("contacts"."duration_sec" is null or "contacts"."duration_sec" >= 0)
);
--> statement-breakpoint
CREATE TABLE "follow_ups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"person_id" uuid NOT NULL,
	"text" text NOT NULL,
	"due_after" date,
	"done_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "people" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"circle_id" uuid NOT NULL,
	"name" text NOT NULL,
	"phone_e164" text,
	"whatsapp_e164" text,
	"time_zone" text DEFAULT 'Europe/London' NOT NULL,
	"acceptable_start" time DEFAULT '09:00' NOT NULL,
	"acceptable_end" time DEFAULT '21:00' NOT NULL,
	"rhythm_days" smallint NOT NULL,
	"mode" "contact_mode" NOT NULL,
	"expected_call_minutes" smallint DEFAULT 15 NOT NULL,
	"birth_month" smallint,
	"birth_day" smallint,
	"birth_year" smallint,
	"anniversary_month" smallint,
	"anniversary_day" smallint,
	"notes" text,
	"clock_started_at" timestamp with time zone NOT NULL,
	"last_contact_at" timestamp with time zone,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "people_rhythm_positive" CHECK ("people"."rhythm_days" > 0),
	CONSTRAINT "people_phone_e164" CHECK ("people"."phone_e164" is null or "people"."phone_e164" ~ '^\+[1-9][0-9]{6,14}$'),
	CONSTRAINT "people_whatsapp_e164" CHECK ("people"."whatsapp_e164" is null or "people"."whatsapp_e164" ~ '^\+[1-9][0-9]{6,14}$'),
	CONSTRAINT "people_birthday_valid" CHECK (("people"."birth_month" is null) = ("people"."birth_day" is null) and ("people"."birth_month" is null or ("people"."birth_month" between 1 and 12 and "people"."birth_day" between 1 and 31))),
	CONSTRAINT "people_anniversary_valid" CHECK (("people"."anniversary_month" is null) = ("people"."anniversary_day" is null) and ("people"."anniversary_month" is null or ("people"."anniversary_month" between 1 and 12 and "people"."anniversary_day" between 1 and 31)))
);
--> statement-breakpoint
CREATE TABLE "plan_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"slot_id" uuid NOT NULL,
	"occurs_on" date NOT NULL,
	"person_id" uuid NOT NULL,
	"mode" "contact_mode" NOT NULL,
	"status" "plan_item_status" DEFAULT 'planned' NOT NULL,
	"position" smallint DEFAULT 0 NOT NULL,
	"carried_from_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "plan_items_slot_id_occurs_on_person_id_unique" UNIQUE("slot_id","occurs_on","person_id")
);
--> statement-breakpoint
CREATE TABLE "time_slots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"weekday" smallint NOT NULL,
	"start_time" time NOT NULL,
	"length_min" smallint NOT NULL,
	"allowed_modes" "contact_mode"[] NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "time_slots_weekday" CHECK ("time_slots"."weekday" between 1 and 7),
	CONSTRAINT "time_slots_length_positive" CHECK ("time_slots"."length_min" > 0)
);
--> statement-breakpoint
CREATE TABLE "user_settings" (
	"user_id" text PRIMARY KEY NOT NULL,
	"time_zone" text DEFAULT 'Europe/London' NOT NULL,
	"payday_rule" jsonb DEFAULT '{"kind":"fixed_day","day":28,"adjust":"previous_working_day"}'::jsonb NOT NULL,
	"weekly_target_minutes" smallint DEFAULT 240 NOT NULL,
	"text_reset_percent" smallint DEFAULT 40 NOT NULL,
	"bill_warning_days" smallint DEFAULT 3 NOT NULL,
	"quiet_hours_start" time DEFAULT '21:30' NOT NULL,
	"quiet_hours_end" time DEFAULT '08:00' NOT NULL,
	"weekly_email" boolean DEFAULT true NOT NULL,
	"webhook_token_hash" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_settings_webhook_token_hash_unique" UNIQUE("webhook_token_hash")
);
--> statement-breakpoint
CREATE TABLE "bank_holidays" (
	"division" text NOT NULL,
	"date" date NOT NULL,
	"title" text NOT NULL,
	CONSTRAINT "bank_holidays_division_date_pk" PRIMARY KEY("division","date")
);
--> statement-breakpoint
CREATE TABLE "push_subscriptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"endpoint" text NOT NULL,
	"p256dh" text NOT NULL,
	"auth" text NOT NULL,
	"device_label" text,
	"last_success_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "push_subscriptions_endpoint_unique" UNIQUE("endpoint")
);
--> statement-breakpoint
CREATE TABLE "reminders_sent" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"kind" text NOT NULL,
	"ref_id" text NOT NULL,
	"scheduled_for" timestamp with time zone NOT NULL,
	"sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reminders_sent_kind_ref_id_scheduled_for_unique" UNIQUE("kind","ref_id","scheduled_for")
);
--> statement-breakpoint
CREATE TABLE "scheduler_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"job" text NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"status" "scheduler_run_status" DEFAULT 'running' NOT NULL,
	"error" text
);
--> statement-breakpoint
ALTER TABLE "bank_accounts" ADD CONSTRAINT "bank_accounts_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bill_events" ADD CONSTRAINT "bill_events_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bill_events" ADD CONSTRAINT "bill_events_bill_id_bills_id_fk" FOREIGN KEY ("bill_id") REFERENCES "public"."bills"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bills" ADD CONSTRAINT "bills_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bills" ADD CONSTRAINT "bills_account_id_bank_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."bank_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payday_cover" ADD CONSTRAINT "payday_cover_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payday_cover" ADD CONSTRAINT "payday_cover_account_id_bank_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."bank_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "circles" ADD CONSTRAINT "circles_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "follow_ups" ADD CONSTRAINT "follow_ups_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "follow_ups" ADD CONSTRAINT "follow_ups_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "people" ADD CONSTRAINT "people_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "people" ADD CONSTRAINT "people_circle_id_circles_id_fk" FOREIGN KEY ("circle_id") REFERENCES "public"."circles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_items" ADD CONSTRAINT "plan_items_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_items" ADD CONSTRAINT "plan_items_slot_id_time_slots_id_fk" FOREIGN KEY ("slot_id") REFERENCES "public"."time_slots"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_items" ADD CONSTRAINT "plan_items_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "time_slots" ADD CONSTRAINT "time_slots_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_settings" ADD CONSTRAINT "user_settings_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "push_subscriptions" ADD CONSTRAINT "push_subscriptions_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reminders_sent" ADD CONSTRAINT "reminders_sent_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bill_events_user_due_idx" ON "bill_events" USING btree ("user_id","due_on");--> statement-breakpoint
CREATE INDEX "bills_user_account_idx" ON "bills" USING btree ("user_id","account_id");--> statement-breakpoint
CREATE INDEX "contacts_user_person_at_idx" ON "contacts" USING btree ("user_id","person_id","at");--> statement-breakpoint
CREATE INDEX "follow_ups_user_person_idx" ON "follow_ups" USING btree ("user_id","person_id");--> statement-breakpoint
CREATE INDEX "people_user_circle_idx" ON "people" USING btree ("user_id","circle_id");--> statement-breakpoint
CREATE INDEX "people_user_phone_idx" ON "people" USING btree ("user_id","phone_e164");--> statement-breakpoint
CREATE INDEX "plan_items_user_occurs_idx" ON "plan_items" USING btree ("user_id","occurs_on");--> statement-breakpoint
CREATE INDEX "time_slots_user_idx" ON "time_slots" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "push_subscriptions_user_idx" ON "push_subscriptions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "scheduler_runs_job_started_idx" ON "scheduler_runs" USING btree ("job","started_at");