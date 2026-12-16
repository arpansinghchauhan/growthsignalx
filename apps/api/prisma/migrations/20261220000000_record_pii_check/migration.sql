-- AlterTable: durable completion of the pii step (null = pending or failed).
ALTER TABLE "Record" ADD COLUMN "piiCheckedAt" TIMESTAMPTZ(3),
ADD COLUMN "piiCheckedVersion" INTEGER;
