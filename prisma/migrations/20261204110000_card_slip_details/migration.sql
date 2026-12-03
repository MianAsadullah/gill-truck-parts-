-- AlterTable
ALTER TABLE "customer_payments" ADD COLUMN     "cardAuthCode" TEXT,
ADD COLUMN     "cardBrand" TEXT,
ADD COLUMN     "cardLast4" TEXT,
ADD COLUMN     "cardTerminalRef" TEXT;

-- AlterTable
ALTER TABLE "cash_closes" ADD COLUMN     "cardSettled" DECIMAL(14,4),
ADD COLUMN     "cardVariance" DECIMAL(14,4);

-- The last-4 column holds four digits or nothing. A database-level guard,
-- so no code path can ever put a full card number in it.
ALTER TABLE "customer_payments" ADD CONSTRAINT "customer_payments_cardLast4_four_digits" CHECK ("cardLast4" IS NULL OR "cardLast4" ~ '^[0-9]{4}$');
