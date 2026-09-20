-- 成交预估 V2：模型快照、预估运行与回测结果。
-- payload 只存结构化聚合参数与样本量，不含任何 CRM 客户级明细。

-- CreateTable
CREATE TABLE "SalesForecastSnapshot" (
    "id" TEXT NOT NULL,
    "brand" TEXT NOT NULL,
    "baseMonth" TEXT NOT NULL,
    "dataCutoffMonth" TEXT NOT NULL,
    "modelVersion" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'SUCCESS',
    "error" TEXT,
    "payload" JSONB NOT NULL,
    "durationMs" INTEGER,
    "generatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SalesForecastSnapshot_pkey" PRIMARY KEY ("id")
);
-- CreateTable
CREATE TABLE "SalesForecastRun" (
    "id" TEXT NOT NULL,
    "brand" TEXT NOT NULL,
    "baseMonth" TEXT NOT NULL,
    "modelVersion" TEXT NOT NULL,
    "targetType" TEXT NOT NULL,
    "targetId" TEXT,
    "inputSummary" JSONB NOT NULL,
    "result" JSONB NOT NULL,
    "confidence" TEXT NOT NULL,
    "confidenceNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SalesForecastRun_pkey" PRIMARY KEY ("id")
);
-- CreateTable
CREATE TABLE "SalesForecastBacktest" (
    "id" TEXT NOT NULL,
    "brand" TEXT NOT NULL,
    "modelVersion" TEXT NOT NULL,
    "asOfMonth" TEXT NOT NULL,
    "targetMonth" TEXT NOT NULL,
    "lag" INTEGER NOT NULL,
    "wape" DOUBLE PRECISION,
    "amountBias" DOUBLE PRECISION,
    "samples" INTEGER NOT NULL DEFAULT 0,
    "baselineWape" DOUBLE PRECISION,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SalesForecastBacktest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SalesForecastSnapshot_brand_baseMonth_idx" ON "SalesForecastSnapshot"("brand", "baseMonth");
-- CreateIndex
CREATE INDEX "SalesForecastSnapshot_status_generatedAt_idx" ON "SalesForecastSnapshot"("status", "generatedAt");
-- CreateIndex
CREATE UNIQUE INDEX "SalesForecastSnapshot_brand_baseMonth_modelVersion_key" ON "SalesForecastSnapshot"("brand", "baseMonth", "modelVersion");
-- CreateIndex
CREATE INDEX "SalesForecastRun_brand_baseMonth_idx" ON "SalesForecastRun"("brand", "baseMonth");
-- CreateIndex
CREATE INDEX "SalesForecastRun_targetType_targetId_idx" ON "SalesForecastRun"("targetType", "targetId");
-- CreateIndex
CREATE INDEX "SalesForecastRun_createdAt_idx" ON "SalesForecastRun"("createdAt");
-- CreateIndex
CREATE INDEX "SalesForecastBacktest_brand_asOfMonth_idx" ON "SalesForecastBacktest"("brand", "asOfMonth");
-- CreateIndex
CREATE UNIQUE INDEX "SalesForecastBacktest_brand_modelVersion_asOfMonth_targetMo_key" ON "SalesForecastBacktest"("brand", "modelVersion", "asOfMonth", "targetMonth", "lag");
