-- CreateTable
CREATE TABLE "public"."instalment_plans" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "itemDescription" TEXT NOT NULL,
    "totalPrice" DECIMAL(12,2) NOT NULL,
    "deposit" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "depositMethod" TEXT,
    "agreedPlan" TEXT NOT NULL,
    "notes" TEXT,
    "startDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "instalment_plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."instalment_payments" (
    "id" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "paidAt" TIMESTAMP(3) NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "method" TEXT NOT NULL,
    "note" TEXT,
    "recordedBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "instalment_payments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "instalment_plans_tenantId_createdAt_idx" ON "public"."instalment_plans"("tenantId", "createdAt");

-- CreateIndex
CREATE INDEX "instalment_plans_tenantId_customerId_idx" ON "public"."instalment_plans"("tenantId", "customerId");

-- CreateIndex
CREATE UNIQUE INDEX "instalment_plans_tenantId_reference_key" ON "public"."instalment_plans"("tenantId", "reference");

-- CreateIndex
CREATE INDEX "instalment_payments_planId_paidAt_idx" ON "public"."instalment_payments"("planId", "paidAt");

-- AddForeignKey
ALTER TABLE "public"."instalment_payments" ADD CONSTRAINT "instalment_payments_planId_fkey" FOREIGN KEY ("planId") REFERENCES "public"."instalment_plans"("id") ON DELETE CASCADE ON UPDATE CASCADE;

