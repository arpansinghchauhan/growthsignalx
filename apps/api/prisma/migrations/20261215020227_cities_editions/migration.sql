-- CreateEnum
CREATE TYPE "CityStatus" AS ENUM ('live', 'coming_soon');

-- CreateEnum
CREATE TYPE "EditionStatus" AS ENUM ('live', 'planned');

-- CreateTable
CREATE TABLE "City" (
    "id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "nameHi" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "stateCode" TEXT NOT NULL,
    "centreLat" DOUBLE PRECISION NOT NULL,
    "centreLng" DOUBLE PRECISION NOT NULL,
    "status" "CityStatus" NOT NULL,
    "promiseLineHi" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "createdBy" TEXT,
    "updatedBy" TEXT,
    "deletedAt" TIMESTAMPTZ(3),

    CONSTRAINT "City_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Edition" (
    "id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nameLatin" TEXT NOT NULL,
    "domains" TEXT[],
    "defaultLanguage" TEXT NOT NULL,
    "languages" TEXT[],
    "theme" TEXT NOT NULL,
    "tagline" TEXT NOT NULL,
    "footerLine" TEXT NOT NULL,
    "parentLine" TEXT NOT NULL,
    "voice" TEXT NOT NULL,
    "contentTypeWeights" JSONB NOT NULL,
    "bannedWords" TEXT[],
    "status" "EditionStatus" NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "createdBy" TEXT,
    "updatedBy" TEXT,

    CONSTRAINT "Edition_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "City_slug_key" ON "City"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "Edition_slug_key" ON "Edition"("slug");
