ALTER TABLE "login" ALTER COLUMN "theme" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "login" ALTER COLUMN "theme" DROP NOT NULL;--> statement-breakpoint
-- no one had picked: light was only the default, so everyone follows their phone
UPDATE "login" SET "theme" = NULL;
