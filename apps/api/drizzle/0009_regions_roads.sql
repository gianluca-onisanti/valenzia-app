ALTER TYPE "public"."layer_kind" ADD VALUE 'continente';--> statement-breakpoint
ALTER TYPE "public"."layer_kind" ADD VALUE 'regiao';--> statement-breakpoint
ALTER TYPE "public"."layer_kind" ADD VALUE 'subregiao';--> statement-breakpoint
CREATE TABLE "regions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"body_id" uuid NOT NULL,
	"level" text NOT NULL,
	"slot" integer NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"color" text NOT NULL,
	"descricao" text,
	"label_x" real,
	"label_y" real,
	CONSTRAINT "regions_body_level_slot" UNIQUE("body_id","level","slot")
);
--> statement-breakpoint
CREATE TABLE "roads" (
	"id" uuid PRIMARY KEY NOT NULL,
	"body_id" uuid NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"points" jsonb NOT NULL,
	"descricao" text
);
--> statement-breakpoint
ALTER TABLE "regions" ADD CONSTRAINT "regions_body_id_bodies_id_fk" FOREIGN KEY ("body_id") REFERENCES "public"."bodies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "roads" ADD CONSTRAINT "roads_body_id_bodies_id_fk" FOREIGN KEY ("body_id") REFERENCES "public"."bodies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "roads_body_idx" ON "roads" USING btree ("body_id");