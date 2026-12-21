-- Additive schema for the review, editionize, checklist and monitoring stories (owner approval
-- GSX-26 comment 10079 + the 21 Dec 2026 additions). Only new types, new tables, new nullable
-- columns, new indexes and new foreign keys: no existing column, row or constraint is changed or
-- dropped, so code from before this migration keeps working.
--   GSX-26 RecordCity          GSX-27 RecordEditionCopy      GSX-29 ChecklistItem, ChecklistTick
--   GSX-30 Record.lockedBy/lockedUntil                       GSX-39 HealthAlert

-- CreateEnum
CREATE TYPE "RecordEditionCopyStatus" AS ENUM ('draft', 'approved', 'published', 'withdrawn');

-- CreateEnum
CREATE TYPE "ChecklistFrequency" AS ENUM ('daily', 'weekly');

-- CreateEnum
CREATE TYPE "HealthAlertKind" AS ENUM ('source_failing', 'source_tls', 'source_blocked', 'source_stale', 'expiring_source_missed', 'queue_backlog', 'ai_failures', 'review_backlog', 'checklist_missed', 'deadline_soon_unpublished');

-- CreateEnum
CREATE TYPE "HealthAlertSeverity" AS ENUM ('warning', 'critical');

-- CreateEnum
CREATE TYPE "HealthAlertStatus" AS ENUM ('open', 'acknowledged', 'resolved');

-- AlterTable
ALTER TABLE "Record" ADD COLUMN     "lockedBy" UUID,
ADD COLUMN     "lockedUntil" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "RecordEditionCopy" (
    "id" UUID NOT NULL,
    "recordId" UUID NOT NULL,
    "editionId" UUID NOT NULL,
    "fits" BOOLEAN NOT NULL,
    "fitReason" TEXT,
    "title" TEXT,
    "summary" TEXT,
    "whyItMatters" TEXT,
    "whatToDo" TEXT,
    "language" TEXT NOT NULL,
    "status" "RecordEditionCopyStatus" NOT NULL DEFAULT 'draft',
    "publishedAt" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "createdBy" TEXT,
    "updatedBy" TEXT,
    "deletedAt" TIMESTAMPTZ(3),

    CONSTRAINT "RecordEditionCopy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RecordCity" (
    "id" UUID NOT NULL,
    "recordId" UUID NOT NULL,
    "cityId" UUID NOT NULL,
    "isPrimary" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "createdBy" TEXT,
    "updatedBy" TEXT,
    "deletedAt" TIMESTAMPTZ(3),

    CONSTRAINT "RecordCity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChecklistItem" (
    "id" UUID NOT NULL,
    "cityId" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "labelHi" TEXT NOT NULL,
    "labelEn" TEXT NOT NULL,
    "url" TEXT,
    "sourceKey" TEXT,
    "frequency" "ChecklistFrequency" NOT NULL,
    "sortOrder" INTEGER NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "createdBy" TEXT,
    "updatedBy" TEXT,
    "deletedAt" TIMESTAMPTZ(3),

    CONSTRAINT "ChecklistItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChecklistTick" (
    "id" UUID NOT NULL,
    "itemId" UUID NOT NULL,
    "date" DATE NOT NULL,
    "tickedBy" UUID NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChecklistTick_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HealthAlert" (
    "id" UUID NOT NULL,
    "kind" "HealthAlertKind" NOT NULL,
    "severity" "HealthAlertSeverity" NOT NULL,
    "sourceId" UUID,
    "message" TEXT NOT NULL,
    "details" JSONB NOT NULL DEFAULT '{}',
    "firstSeenAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "occurrences" INTEGER NOT NULL DEFAULT 1,
    "status" "HealthAlertStatus" NOT NULL DEFAULT 'open',
    "acknowledgedBy" UUID,
    "acknowledgedAt" TIMESTAMPTZ(3),
    "resolvedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "createdBy" TEXT,
    "updatedBy" TEXT,
    "deletedAt" TIMESTAMPTZ(3),

    CONSTRAINT "HealthAlert_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "RecordEditionCopy_editionId_status_idx" ON "RecordEditionCopy"("editionId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "RecordEditionCopy_recordId_editionId_key" ON "RecordEditionCopy"("recordId", "editionId");

-- CreateIndex
CREATE INDEX "RecordCity_cityId_idx" ON "RecordCity"("cityId");

-- CreateIndex
CREATE UNIQUE INDEX "RecordCity_recordId_cityId_key" ON "RecordCity"("recordId", "cityId");

-- CreateIndex
CREATE UNIQUE INDEX "ChecklistItem_cityId_key_key" ON "ChecklistItem"("cityId", "key");

-- CreateIndex
CREATE INDEX "ChecklistTick_date_idx" ON "ChecklistTick"("date");

-- CreateIndex
CREATE UNIQUE INDEX "ChecklistTick_itemId_date_key" ON "ChecklistTick"("itemId", "date");

-- CreateIndex
CREATE INDEX "HealthAlert_status_severity_idx" ON "HealthAlert"("status", "severity");

-- CreateIndex
CREATE INDEX "HealthAlert_sourceId_idx" ON "HealthAlert"("sourceId");

-- CreateIndex
CREATE INDEX "Record_lockedBy_lockedUntil_idx" ON "Record"("lockedBy", "lockedUntil");

-- AddForeignKey
ALTER TABLE "RecordEditionCopy" ADD CONSTRAINT "RecordEditionCopy_recordId_fkey" FOREIGN KEY ("recordId") REFERENCES "Record"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecordEditionCopy" ADD CONSTRAINT "RecordEditionCopy_editionId_fkey" FOREIGN KEY ("editionId") REFERENCES "Edition"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecordCity" ADD CONSTRAINT "RecordCity_recordId_fkey" FOREIGN KEY ("recordId") REFERENCES "Record"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecordCity" ADD CONSTRAINT "RecordCity_cityId_fkey" FOREIGN KEY ("cityId") REFERENCES "City"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChecklistItem" ADD CONSTRAINT "ChecklistItem_cityId_fkey" FOREIGN KEY ("cityId") REFERENCES "City"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChecklistTick" ADD CONSTRAINT "ChecklistTick_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "ChecklistItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HealthAlert" ADD CONSTRAINT "HealthAlert_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "Source"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Hand-written (Prisma cannot express these).

-- HealthAlert: one unresolved alert per (kind, sourceId), and one per kind among alerts with no
-- source (Feature007 §3). A repeat raises `occurrences`; it never adds a row. A resolved alert frees
-- the slot. Two partial indexes, because a single unique index treats NULL sources as distinct (any
-- number of queue_backlog alerts would coexist) and folding NULL to a sentinel uuid would collide
-- with a real source of that id. A soft-deleted unresolved alert still holds its slot.
CREATE UNIQUE INDEX "HealthAlert_one_unresolved_per_kind_source"
  ON "HealthAlert" ("kind", "sourceId")
  WHERE "status" <> 'resolved' AND "sourceId" IS NOT NULL;

CREATE UNIQUE INDEX "HealthAlert_one_unresolved_per_kind_system"
  ON "HealthAlert" ("kind")
  WHERE "status" <> 'resolved' AND "sourceId" IS NULL;

ALTER TABLE "HealthAlert"
  ADD CONSTRAINT "HealthAlert_occurrences_positive" CHECK ("occurrences" >= 1);

-- ChecklistTick is append-only: refuse any change or removal of a row, and any TRUNCATE of the
-- table, including one that reaches it through TRUNCATE "ChecklistItem" CASCADE (the guard fires on
-- every table a TRUNCATE empties). Only this table: AuditLog and FetchRun keep their row-only
-- guards (the gap GSX-78 covers). A test database is reset by dropping it, or by rolling back a
-- transaction, never by TRUNCATE.
CREATE FUNCTION "checklist_tick_append_only"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'ChecklistTick is append-only';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "ChecklistTick_append_only"
  BEFORE UPDATE OR DELETE ON "ChecklistTick"
  FOR EACH ROW EXECUTE FUNCTION "checklist_tick_append_only"();

CREATE TRIGGER "ChecklistTick_no_truncate"
  BEFORE TRUNCATE ON "ChecklistTick"
  FOR EACH STATEMENT EXECUTE FUNCTION "checklist_tick_append_only"();
