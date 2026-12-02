-- CreateEnum
CREATE TYPE "BillLineKind" AS ENUM ('RECEIPT', 'ITEM', 'EXPENSE');

-- AlterEnum
ALTER TYPE "BillStatus" ADD VALUE 'DRAFT' BEFORE 'OPEN';

-- AlterTable
ALTER TABLE "bill_lines" ADD COLUMN     "kind" "BillLineKind" NOT NULL DEFAULT 'EXPENSE',
ADD COLUMN     "receiptLineId" TEXT,
ADD COLUMN     "taxAmount" DECIMAL(14,4) NOT NULL DEFAULT 0,
ADD COLUMN     "taxCodeId" TEXT,
ADD COLUMN     "taxRate" DECIMAL(7,6) NOT NULL DEFAULT 0,
ADD COLUMN     "taxRecoverable" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "unitOfMeasure" TEXT;

-- AlterTable
ALTER TABLE "bill_payments" ADD COLUMN     "locationId" TEXT;

-- AlterTable
ALTER TABLE "bills" ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "locationId" TEXT,
ADD COLUMN     "notes" TEXT,
ADD COLUMN     "postedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "company_settings" ADD COLUMN     "currencyCode" TEXT NOT NULL DEFAULT 'USD';

-- AlterTable
ALTER TABLE "purchase_orders" ADD COLUMN     "locationId" TEXT;

-- AlterTable
ALTER TABLE "tax_codes" ADD COLUMN     "purchaseAccountId" TEXT;

-- AlterTable
ALTER TABLE "vendor_credits" ADD COLUMN     "locationId" TEXT;

-- AlterTable
ALTER TABLE "vendors" ADD COLUMN     "creditLimit" DECIMAL(14,4),
ADD COLUMN     "preferredPaymentMethod" "PaymentMethod";

-- CreateTable
CREATE TABLE "bill_attachments" (
    "id" TEXT NOT NULL,
    "billId" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "contentType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "data" BYTEA NOT NULL,
    "uploadedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bill_attachments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "locations" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "locations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "bill_attachments_billId_idx" ON "bill_attachments"("billId");

-- CreateIndex
CREATE UNIQUE INDEX "locations_code_key" ON "locations"("code");

-- AddForeignKey
ALTER TABLE "tax_codes" ADD CONSTRAINT "tax_codes_purchaseAccountId_fkey" FOREIGN KEY ("purchaseAccountId") REFERENCES "accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "locations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bills" ADD CONSTRAINT "bills_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "locations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bill_lines" ADD CONSTRAINT "bill_lines_taxCodeId_fkey" FOREIGN KEY ("taxCodeId") REFERENCES "tax_codes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bill_attachments" ADD CONSTRAINT "bill_attachments_billId_fkey" FOREIGN KEY ("billId") REFERENCES "bills"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bill_payments" ADD CONSTRAINT "bill_payments_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "locations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_credits" ADD CONSTRAINT "vendor_credits_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "locations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ─────────────────────────────────────────────────────────────── data ──
-- Additive only: nothing below changes an amount or a posting.

-- The one location every existing purchasing document belongs to.
INSERT INTO "locations" ("id", "code", "name", "isDefault", "isActive")
VALUES ('loc_main', 'MAIN', 'Main Warehouse', true, true)
ON CONFLICT ("code") DO NOTHING;

UPDATE "purchase_orders" SET "locationId" = (SELECT "id" FROM "locations" WHERE "code" = 'MAIN') WHERE "locationId" IS NULL;
UPDATE "bills"           SET "locationId" = (SELECT "id" FROM "locations" WHERE "code" = 'MAIN') WHERE "locationId" IS NULL;
UPDATE "bill_payments"   SET "locationId" = (SELECT "id" FROM "locations" WHERE "code" = 'MAIN') WHERE "locationId" IS NULL;
UPDATE "vendor_credits"  SET "locationId" = (SELECT "id" FROM "locations" WHERE "code" = 'MAIN') WHERE "locationId" IS NULL;

-- Lines that were copied from an item receipt are receipt lines.
UPDATE "bill_lines" bl SET "kind" = 'RECEIPT'
FROM "bills" b
WHERE bl."billId" = b."id" AND b."receiptId" IS NOT NULL;

-- Every bill that exists today was posted the moment it was saved.
UPDATE "bills" SET "postedAt" = "createdAt" WHERE "postedAt" IS NULL;

-- HST: a recoverable purchase tax. Paid on bills, held as an asset until
-- the return claims it back.
INSERT INTO "accounts" ("id", "number", "name", "type", "subType", "description", "isActive", "balance", "isSystem")
VALUES ('acct_1350_hst_itc', '1350', 'HST Recoverable (ITC)', 'ASSET', 'OTHER_CURRENT_ASSET',
        'HST paid on purchases, held until claimed back as an input tax credit.', true, 0, false)
ON CONFLICT ("number") DO NOTHING;

INSERT INTO "tax_codes" ("id", "code", "name", "rate", "agency", "isActive", "purchaseAccountId")
VALUES ('tax_hst', 'HST', 'HST', 0.130000, 'CRA', true,
        (SELECT "id" FROM "accounts" WHERE "number" = '1350'))
ON CONFLICT ("code") DO NOTHING;
