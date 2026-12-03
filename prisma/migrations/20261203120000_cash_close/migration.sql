-- CreateTable
CREATE TABLE "cash_closes" (
    "id" TEXT NOT NULL,
    "closeDate" DATE NOT NULL,
    "openingFloat" DECIMAL(14,4) NOT NULL,
    "cashReceived" DECIMAL(14,4) NOT NULL,
    "paidOut" DECIMAL(14,4) NOT NULL DEFAULT 0,
    "expectedCash" DECIMAL(14,4) NOT NULL,
    "countedCash" DECIMAL(14,4) NOT NULL,
    "variance" DECIMAL(14,4) NOT NULL,
    "tenders" JSONB NOT NULL,
    "denominations" JSONB,
    "notes" TEXT,
    "closedById" TEXT,
    "closedByName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cash_closes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "cash_closes_closeDate_key" ON "cash_closes"("closeDate");
