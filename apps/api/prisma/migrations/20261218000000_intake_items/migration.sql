-- CreateEnum
CREATE TYPE "IntakeRoute" AS ENUM ('scraper', 'feed', 'manual_link', 'photo_upload', 'press_note', 'tip');

-- CreateEnum
CREATE TYPE "IntakeStatus" AS ENUM ('new', 'in_processing', 'triaged_out', 'linked', 'failed');

-- CreateEnum
CREATE TYPE "LocalRelevance" AS ENUM ('city', 'city_area', 'up_state', 'national', 'none');

-- CreateTable
CREATE TABLE "IntakeItem" (
    "id" UUID NOT NULL,
    "route" "IntakeRoute" NOT NULL,
    "sourceId" UUID,
    "documentId" UUID,
    "submittedBy" UUID,
    "rawText" TEXT,
    "screenshotKey" TEXT,
    "status" "IntakeStatus" NOT NULL DEFAULT 'new',
    "triageLabel" TEXT,
    "triageReason" TEXT,
    "localRelevance" "LocalRelevance",
    "recordId" UUID,
    "promptVersion" TEXT,
    "model" TEXT,
    "tokensIn" INTEGER,
    "tokensOut" INTEGER,
    "error" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "createdBy" TEXT,
    "updatedBy" TEXT,

    CONSTRAINT "IntakeItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "IntakeItem_documentId_key" ON "IntakeItem"("documentId");

-- CreateIndex
CREATE INDEX "IntakeItem_status_createdAt_idx" ON "IntakeItem"("status", "createdAt");

-- CreateIndex
CREATE INDEX "IntakeItem_sourceId_idx" ON "IntakeItem"("sourceId");

-- AddForeignKey
ALTER TABLE "IntakeItem" ADD CONSTRAINT "IntakeItem_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "Source"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IntakeItem" ADD CONSTRAINT "IntakeItem_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE SET NULL ON UPDATE CASCADE;
