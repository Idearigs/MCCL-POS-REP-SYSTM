-- Texts to customers through Truedesk Cloud (replaces VoodooSMS)

-- CreateTable
CREATE TABLE "public"."sms_connections" (
    "tenantId" TEXT NOT NULL,
    "tokenEncrypted" TEXT NOT NULL,
    "deviceId" TEXT,
    "deviceCode" TEXT,
    "cloudTenantSlug" TEXT,
    "cloudTenantName" TEXT,
    "smsEnabled" BOOLEAN NOT NULL DEFAULT false,
    "smsNumber" TEXT,
    "profileVersion" INTEGER NOT NULL DEFAULT 0,
    "profileCheckedAt" TIMESTAMP(3),
    "pullCursor" INTEGER NOT NULL DEFAULT 0,
    "disconnectedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sms_connections_pkey" PRIMARY KEY ("tenantId")
);

-- CreateTable
CREATE TABLE "public"."sms_threads" (
    "tenantId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "name" TEXT,
    "optedOut" BOOLEAN NOT NULL DEFAULT false,
    "lastReply" TEXT,
    "lastReplyAt" TIMESTAMP(3),
    "lastMessageAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sms_threads_pkey" PRIMARY KEY ("tenantId","id")
);

-- CreateTable
CREATE TABLE "public"."sms_messages" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "threadId" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "direction" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "senderName" TEXT,
    "sentAt" TIMESTAMP(3) NOT NULL,
    "status" TEXT,
    "statusDetail" TEXT,
    "reply" TEXT,
    "repairId" TEXT,
    "customerId" TEXT,
    "createdBy" TEXT,
    "threadMutationId" TEXT,
    "messageMutationId" TEXT,
    "pushState" TEXT NOT NULL DEFAULT 'pending',
    "pushError" TEXT,
    "pushAttempts" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sms_messages_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "sms_messages_tenantId_repairId_idx" ON "public"."sms_messages"("tenantId", "repairId");

-- CreateIndex
CREATE INDEX "sms_messages_tenantId_threadId_sentAt_idx" ON "public"."sms_messages"("tenantId", "threadId", "sentAt");

-- CreateIndex
CREATE INDEX "sms_messages_pushState_idx" ON "public"."sms_messages"("pushState");
