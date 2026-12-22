-- Texts are sent straight to the text provider from the POS server, so the
-- Truedesk Cloud connection, conversations and retry bookkeeping are not needed.

-- DropTable
DROP TABLE "public"."sms_connections";

-- DropTable
DROP TABLE "public"."sms_threads";

-- DropIndex
DROP INDEX "public"."sms_messages_tenantId_threadId_sentAt_idx";

-- DropIndex
DROP INDEX "public"."sms_messages_pushState_idx";

-- AlterTable
UPDATE "public"."sms_messages" SET "status" = 'failed' WHERE "status" IS NULL;
ALTER TABLE "public"."sms_messages" DROP COLUMN "threadId",
DROP COLUMN "direction",
DROP COLUMN "reply",
DROP COLUMN "threadMutationId",
DROP COLUMN "messageMutationId",
DROP COLUMN "pushState",
DROP COLUMN "pushError",
DROP COLUMN "pushAttempts",
ADD COLUMN "providerMessageId" TEXT,
ALTER COLUMN "status" SET NOT NULL;

-- CreateIndex
CREATE INDEX "sms_messages_tenantId_phone_sentAt_idx" ON "public"."sms_messages"("tenantId", "phone", "sentAt");
