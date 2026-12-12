-- AlterTable
ALTER TABLE "Category" ADD COLUMN     "isSystem" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "key" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Category_key_key" ON "Category"("key");
