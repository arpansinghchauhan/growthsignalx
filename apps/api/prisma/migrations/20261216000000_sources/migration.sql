-- CreateEnum
CREATE TYPE "SourceTier" AS ENUM ('A', 'B', 'C', 'D');

-- CreateEnum
CREATE TYPE "SourcePriority" AS ENUM ('daily_core', 'daily', 'weekly', 'event_driven', 'later', 'internal_only');

-- CreateEnum
CREATE TYPE "SourceMethod" AS ENUM ('html_list', 'html_js', 'rss', 'api', 'manual', 'offline');

-- CreateEnum
CREATE TYPE "SourceStatus" AS ENUM ('active', 'paused', 'unavailable');

-- CreateTable
CREATE TABLE "Source" (
    "id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "cityId" UUID,
    "stateCode" TEXT,
    "category" TEXT NOT NULL,
    "tier" "SourceTier" NOT NULL,
    "priority" "SourcePriority" NOT NULL,
    "method" "SourceMethod" NOT NULL,
    "url" TEXT,
    "extraUrls" TEXT[],
    "schedule" TEXT,
    "expectedMaxGapHours" INTEGER,
    "needsJs" BOOLEAN NOT NULL DEFAULT false,
    "status" "SourceStatus" NOT NULL DEFAULT 'active',
    "consecutiveFailures" INTEGER NOT NULL DEFAULT 0,
    "lastSuccessAt" TIMESTAMPTZ(3),
    "lastNewItemAt" TIMESTAMPTZ(3),
    "notes" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "createdBy" TEXT,
    "updatedBy" TEXT,
    "deletedAt" TIMESTAMPTZ(3),

    CONSTRAINT "Source_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Source_key_key" ON "Source"("key");

-- CreateIndex
CREATE INDEX "Source_cityId_idx" ON "Source"("cityId");

-- AddForeignKey
ALTER TABLE "Source" ADD CONSTRAINT "Source_cityId_fkey" FOREIGN KEY ("cityId") REFERENCES "City"("id") ON DELETE SET NULL ON UPDATE CASCADE;

