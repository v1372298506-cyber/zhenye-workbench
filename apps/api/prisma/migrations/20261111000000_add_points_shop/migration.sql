CREATE TABLE "PointGift" (
  "id" TEXT NOT NULL PRIMARY KEY, "brand" TEXT NOT NULL,
  "name" TEXT NOT NULL, "cost" INTEGER NOT NULL, "stock" INTEGER NOT NULL,
  "enabled" BOOLEAN NOT NULL DEFAULT true, "version" INTEGER NOT NULL DEFAULT 1,
  "imageBytes" BYTEA NOT NULL, "imageMime" TEXT NOT NULL,
  "createdBy" TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PointGift_brand_check" CHECK ("brand" IN ('ZHENYAN','YEMEI')),
  CONSTRAINT "PointGift_values_check" CHECK ("cost" > 0 AND "cost" <= 1000000000 AND "stock" >= 0 AND "version" > 0),
  CONSTRAINT "PointGift_image_check" CHECK (octet_length("imageBytes") BETWEEN 12 AND 819200 AND "imageMime" IN ('image/jpeg','image/png','image/webp'))
);
CREATE INDEX "PointGift_brand_enabled_createdAt_idx" ON "PointGift"("brand","enabled","createdAt");
CREATE TABLE "PointRedemption" (
  "id" TEXT NOT NULL PRIMARY KEY, "brand" TEXT NOT NULL,
  "giftId" TEXT NOT NULL, "giftName" TEXT NOT NULL, "cost" INTEGER NOT NULL,
  "memberId" TEXT NOT NULL, "memberName" TEXT NOT NULL, "requestKey" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PENDING', "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "reviewedAt" TIMESTAMP(3), "reviewerId" TEXT, "reviewerName" TEXT, "note" TEXT, "entryId" TEXT,
  CONSTRAINT "PointRedemption_giftId_fkey" FOREIGN KEY ("giftId") REFERENCES "PointGift"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "PointRedemption_brand_check" CHECK ("brand" IN ('ZHENYAN','YEMEI')),
  CONSTRAINT "PointRedemption_cost_check" CHECK ("cost" > 0 AND "cost" <= 1000000000),
  CONSTRAINT "PointRedemption_state_check" CHECK (
    ("status"='PENDING' AND "reviewedAt" IS NULL AND "reviewerId" IS NULL AND "entryId" IS NULL)
    OR ("status"='APPROVED' AND "reviewedAt" IS NOT NULL AND "reviewerId" IS NOT NULL AND "entryId" IS NOT NULL)
    OR ("status"='REJECTED' AND "reviewedAt" IS NOT NULL AND "reviewerId" IS NOT NULL AND "entryId" IS NULL)
  )
);
CREATE UNIQUE INDEX "PointRedemption_entryId_key" ON "PointRedemption"("entryId");
CREATE UNIQUE INDEX "PointRedemption_memberId_requestKey_key" ON "PointRedemption"("memberId","requestKey");
CREATE INDEX "PointRedemption_brand_status_createdAt_idx" ON "PointRedemption"("brand","status","createdAt");
CREATE INDEX "PointRedemption_brand_memberId_createdAt_idx" ON "PointRedemption"("brand","memberId","createdAt");
