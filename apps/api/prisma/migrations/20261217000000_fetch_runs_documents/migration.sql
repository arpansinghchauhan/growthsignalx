-- CreateEnum
CREATE TYPE "FetchErrorKind" AS ENUM ('network', 'tls', 'http_4xx', 'http_5xx', 'parse', 'blocked', 'timeout');

-- CreateTable
CREATE TABLE "FetchRun" (
    "id" UUID NOT NULL,
    "sourceId" UUID NOT NULL,
    "startedAt" TIMESTAMPTZ(3) NOT NULL,
    "finishedAt" TIMESTAMPTZ(3) NOT NULL,
    "httpStatus" INTEGER,
    "itemsSeen" INTEGER NOT NULL,
    "itemsNew" INTEGER NOT NULL,
    "errorKind" "FetchErrorKind",
    "error" TEXT,
    "jobId" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FetchRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Document" (
    "id" UUID NOT NULL,
    "sourceId" UUID NOT NULL,
    "originUrl" TEXT NOT NULL,
    "fetchedAt" TIMESTAMPTZ(3) NOT NULL,
    "sha256" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "titleRaw" TEXT,
    "listedDate" DATE,
    "listingExtra" JSONB,
    "pageCount" INTEGER,
    "pageImageKeys" TEXT[],
    "containsPersonalData" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Document_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FetchRun_sourceId_startedAt_idx" ON "FetchRun"("sourceId", "startedAt");

-- CreateIndex
CREATE INDEX "Document_sourceId_fetchedAt_idx" ON "Document"("sourceId", "fetchedAt");

-- CreateIndex
CREATE INDEX "Document_sha256_idx" ON "Document"("sha256");

-- CreateIndex
CREATE UNIQUE INDEX "Document_originUrl_sha256_key" ON "Document"("originUrl", "sha256");

-- AddForeignKey
ALTER TABLE "FetchRun" ADD CONSTRAINT "FetchRun_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "Source"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Document" ADD CONSTRAINT "Document_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "Source"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A fetch run is a record of what happened: refuse any change or removal of a row (TRUNCATE is not
-- covered, so the test database can still be reset).
CREATE FUNCTION "fetch_run_append_only"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'FetchRun is append-only';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "FetchRun_append_only"
  BEFORE UPDATE OR DELETE ON "FetchRun"
  FOR EACH ROW EXECUTE FUNCTION "fetch_run_append_only"();
