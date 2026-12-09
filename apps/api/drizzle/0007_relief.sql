ALTER TYPE "public"."layer_kind" ADD VALUE 'relief';--> statement-breakpoint
ALTER TYPE "public"."layer_kind" ADD VALUE 'elevation';--> statement-breakpoint
ALTER TABLE "biome_areas" ADD COLUMN "auto" boolean;--> statement-breakpoint
ALTER TABLE "bodies" ADD COLUMN "relief" jsonb;