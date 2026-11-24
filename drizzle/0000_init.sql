CREATE TABLE "apply_forms" (
	"vacancy_id" uuid PRIMARY KEY NOT NULL,
	"source" text NOT NULL,
	"url" text,
	"fields" jsonb NOT NULL,
	"parse_id" uuid NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "inbox" (
	"consumer" text NOT NULL,
	"event_id" uuid NOT NULL,
	"type" text NOT NULL,
	"processed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inbox_consumer_event_id_pk" PRIMARY KEY("consumer","event_id")
);
--> statement-breakpoint
CREATE TABLE "outbox" (
	"event_id" uuid PRIMARY KEY NOT NULL,
	"type" text NOT NULL,
	"exchange" text NOT NULL,
	"envelope" jsonb NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"lease_token" uuid,
	"lease_until" timestamp with time zone,
	"available_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"published_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "raw_vacancies" (
	"raw_id" uuid PRIMARY KEY NOT NULL,
	"vacancy_id" uuid NOT NULL,
	"outcome" text NOT NULL,
	"version" integer NOT NULL,
	"added_by" uuid,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "raw_vacancies_outcome" CHECK ("raw_vacancies"."outcome" in ('created', 'updated', 'duplicate'))
);
--> statement-breakpoint
CREATE TABLE "vacancies" (
	"id" uuid PRIMARY KEY NOT NULL,
	"state" text DEFAULT 'open' NOT NULL,
	"closed_at" timestamp (3) with time zone,
	"version" integer NOT NULL,
	"url" text,
	"url_key" text,
	"duplicate_of" uuid,
	"added_by" uuid,
	"source_kind" text NOT NULL,
	"kind" text NOT NULL,
	"title" text,
	"company" text,
	"role" text NOT NULL,
	"primary_tech" text,
	"seniority" text,
	"remote" text NOT NULL,
	"location" text,
	"language" text,
	"ai_role" boolean NOT NULL,
	"ai_requirements" boolean NOT NULL,
	"tags" text[] NOT NULL,
	"technologies" text[] NOT NULL,
	"same_key" text,
	"search_text" text NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vacancies_state" CHECK ("vacancies"."state" in ('open', 'closed'))
);
--> statement-breakpoint
CREATE TABLE "vacancy_versions" (
	"vacancy_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"raw_id" uuid NOT NULL,
	"raw_revision" integer NOT NULL,
	"parse_id" uuid NOT NULL,
	"format_version" integer NOT NULL,
	"prompt_version" integer NOT NULL,
	"model" text NOT NULL,
	"document" jsonb NOT NULL,
	"sha256" text NOT NULL,
	"quote_check" jsonb NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vacancy_versions_vacancy_id_version_pk" PRIMARY KEY("vacancy_id","version")
);
--> statement-breakpoint
ALTER TABLE "apply_forms" ADD CONSTRAINT "apply_forms_vacancy_id_vacancies_id_fk" FOREIGN KEY ("vacancy_id") REFERENCES "public"."vacancies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "raw_vacancies" ADD CONSTRAINT "raw_vacancies_vacancy_id_vacancies_id_fk" FOREIGN KEY ("vacancy_id") REFERENCES "public"."vacancies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vacancy_versions" ADD CONSTRAINT "vacancy_versions_vacancy_id_vacancies_id_fk" FOREIGN KEY ("vacancy_id") REFERENCES "public"."vacancies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "outbox_pending_idx" ON "outbox" USING btree ("available_at","created_at") WHERE "outbox"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "outbox_published_idx" ON "outbox" USING btree ("published_at") WHERE "outbox"."status" = 'published';--> statement-breakpoint
CREATE INDEX "raw_vacancies_vacancy_idx" ON "raw_vacancies" USING btree ("vacancy_id");--> statement-breakpoint
CREATE UNIQUE INDEX "vacancies_url_key_idx" ON "vacancies" USING btree ("url_key") WHERE "vacancies"."url_key" is not null;--> statement-breakpoint
CREATE INDEX "vacancies_same_key_idx" ON "vacancies" USING btree ("same_key");--> statement-breakpoint
CREATE INDEX "vacancies_state_id_idx" ON "vacancies" USING btree ("state","id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "vacancies_role_idx" ON "vacancies" USING btree ("role");--> statement-breakpoint
CREATE INDEX "vacancies_tags_idx" ON "vacancies" USING gin ("tags");