-- AlterEnum
ALTER TYPE "ChequeLineSource" ADD VALUE 'CREDIT_REFUND';

-- AlterEnum
ALTER TYPE "ChequePayeeType" ADD VALUE 'CUSTOMER';

-- AlterTable
ALTER TABLE "cheque_lines" ADD COLUMN     "creditMemoId" TEXT;

-- AlterTable
ALTER TABLE "cheques" ADD COLUMN     "customerId" TEXT;

-- AddForeignKey
ALTER TABLE "cheques" ADD CONSTRAINT "cheques_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "customers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cheque_lines" ADD CONSTRAINT "cheque_lines_creditMemoId_fkey" FOREIGN KEY ("creditMemoId") REFERENCES "credit_memos"("id") ON DELETE SET NULL ON UPDATE CASCADE;
