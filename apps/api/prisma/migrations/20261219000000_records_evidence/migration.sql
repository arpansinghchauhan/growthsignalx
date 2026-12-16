
-- CreateEnum
CREATE TYPE "ContentType" AS ENUM ('benefit', 'opportunity', 'deadline', 'price_change', 'alert', 'land', 'project_progress', 'court_order', 'civic_notice');

-- CreateEnum
CREATE TYPE "Pillar" AS ENUM ('money_benefit', 'opportunity', 'civic');

-- CreateEnum
CREATE TYPE "RecordScope" AS ENUM ('city', 'city_area', 'up_state', 'national');

-- CreateEnum
CREATE TYPE "RecordLifecycle" AS ENUM ('draft', 'in_review', 'approved', 'published', 'unpublished', 'rejected');

-- CreateEnum
CREATE TYPE "Availability" AS ENUM ('open', 'closing_soon', 'closed', 'evergreen', 'unknown');

-- CreateEnum
CREATE TYPE "UrgencyLane" AS ENUM ('fast', 'normal', 'deep');

-- CreateEnum
CREATE TYPE "EvidenceAuthor" AS ENUM ('model', 'editor');

-- CreateEnum
CREATE TYPE "RecordSourceRole" AS ENUM ('primary', 'supporting', 'lead');

-- CreateTable
CREATE TABLE "Record" (
    "id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "contentType" "ContentType" NOT NULL,
    "pillar" "Pillar" NOT NULL,
    "scope" "RecordScope" NOT NULL,
    "issuingBody" TEXT,
    "tags" TEXT[],
    "titleHi" TEXT NOT NULL,
    "summaryHi" TEXT,
    "whatToDoHi" TEXT,
    "suggestedAudiences" TEXT[],
    "suggestedAreas" TEXT[],
    "lifecycle" "RecordLifecycle" NOT NULL DEFAULT 'draft',
    "availability" "Availability" NOT NULL DEFAULT 'unknown',
    "attentionScore" INTEGER NOT NULL DEFAULT 0,
    "urgencyLane" "UrgencyLane" NOT NULL DEFAULT 'deep',
    "visualPotential" BOOLEAN NOT NULL DEFAULT false,
    "hasPersonalDataRisk" BOOLEAN NOT NULL DEFAULT false,
    "verifiedBy" TEXT,
    "verifiedAt" TIMESTAMPTZ(3),
    "publishedAt" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "createdBy" TEXT,
    "updatedBy" TEXT,
    "deletedAt" TIMESTAMPTZ(3),

    CONSTRAINT "Record_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RecordFieldEvidence" (
    "id" UUID NOT NULL,
    "recordId" UUID NOT NULL,
    "fieldName" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "documentId" UUID NOT NULL,
    "pageNumber" INTEGER NOT NULL,
    "quote" TEXT NOT NULL,
    "bbox" JSONB,
    "extractedBy" "EvidenceAuthor" NOT NULL,
    "verified" BOOLEAN NOT NULL DEFAULT false,
    "verifiedBy" TEXT,
    "verifiedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "createdBy" TEXT,
    "updatedBy" TEXT,

    CONSTRAINT "RecordFieldEvidence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RecordSource" (
    "id" UUID NOT NULL,
    "recordId" UUID NOT NULL,
    "sourceId" UUID NOT NULL,
    "documentId" UUID,
    "tier" "SourceTier" NOT NULL,
    "role" "RecordSourceRole" NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "createdBy" TEXT,
    "updatedBy" TEXT,

    CONSTRAINT "RecordSource_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Record_slug_key" ON "Record"("slug");

-- CreateIndex
CREATE INDEX "Record_lifecycle_urgencyLane_attentionScore_idx" ON "Record"("lifecycle", "urgencyLane", "attentionScore");

-- CreateIndex
CREATE INDEX "Record_contentType_idx" ON "Record"("contentType");

-- CreateIndex
CREATE INDEX "RecordFieldEvidence_documentId_idx" ON "RecordFieldEvidence"("documentId");

-- CreateIndex
CREATE UNIQUE INDEX "RecordFieldEvidence_recordId_fieldName_key" ON "RecordFieldEvidence"("recordId", "fieldName");

-- CreateIndex
CREATE INDEX "RecordSource_sourceId_idx" ON "RecordSource"("sourceId");

-- CreateIndex
CREATE UNIQUE INDEX "RecordSource_recordId_sourceId_documentId_key" ON "RecordSource"("recordId", "sourceId", "documentId");

-- CreateIndex
CREATE INDEX "IntakeItem_recordId_idx" ON "IntakeItem"("recordId");

-- AddForeignKey
ALTER TABLE "IntakeItem" ADD CONSTRAINT "IntakeItem_recordId_fkey" FOREIGN KEY ("recordId") REFERENCES "Record"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecordFieldEvidence" ADD CONSTRAINT "RecordFieldEvidence_recordId_fkey" FOREIGN KEY ("recordId") REFERENCES "Record"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecordFieldEvidence" ADD CONSTRAINT "RecordFieldEvidence_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecordSource" ADD CONSTRAINT "RecordSource_recordId_fkey" FOREIGN KEY ("recordId") REFERENCES "Record"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecordSource" ADD CONSTRAINT "RecordSource_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "Source"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecordSource" ADD CONSTRAINT "RecordSource_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE SET NULL ON UPDATE CASCADE;

