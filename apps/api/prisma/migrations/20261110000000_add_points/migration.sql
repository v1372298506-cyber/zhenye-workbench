CREATE TABLE "PointAccount" (
 "id" TEXT NOT NULL PRIMARY KEY, "brand" TEXT NOT NULL,
 "memberId" TEXT NOT NULL, "balance" INTEGER NOT NULL DEFAULT 0,
 "updatedAt" TIMESTAMP(3) NOT NULL,
 CONSTRAINT "PointAccount_balance_check" CHECK ("balance" >= 0 AND "balance" <= 2000000000),
 CONSTRAINT "PointAccount_brand_check" CHECK ("brand" IN ('ZHENYAN','YEMEI'))
);
CREATE UNIQUE INDEX "PointAccount_brand_memberId_key" ON "PointAccount"("brand","memberId");
CREATE TABLE "PointEntry" (
 "id" TEXT NOT NULL PRIMARY KEY, "accountId" TEXT NOT NULL,
 "brand" TEXT NOT NULL, "memberId" TEXT NOT NULL, "memberName" TEXT NOT NULL,
 "kind" TEXT NOT NULL, "delta" INTEGER NOT NULL, "balanceAfter" INTEGER NOT NULL,
 "reason" TEXT NOT NULL, "businessDate" TEXT NOT NULL,
 "actorId" TEXT NOT NULL, "actorName" TEXT NOT NULL, "requestKey" TEXT NOT NULL,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT "PointEntry_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "PointAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 CONSTRAINT "PointEntry_kind_check" CHECK (("kind"='ADD' AND "delta">0) OR ("kind" IN ('DEDUCT','REDEEM') AND "delta"<0)),
 CONSTRAINT "PointEntry_balance_check" CHECK ("balanceAfter">=0),
 CONSTRAINT "PointEntry_brand_check" CHECK ("brand" IN ('ZHENYAN','YEMEI'))
);
CREATE UNIQUE INDEX "PointEntry_actorId_requestKey_key" ON "PointEntry"("actorId","requestKey");
CREATE INDEX "PointEntry_brand_memberId_createdAt_idx" ON "PointEntry"("brand","memberId","createdAt");
CREATE INDEX "PointEntry_brand_businessDate_idx" ON "PointEntry"("brand","businessDate");
