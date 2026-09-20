-- 成交预估快照增加对象维度：BRAND / TEAM / MEMBER。
-- 规格第 1 节要求组员只看本人、组长看本团队及成员，因此同一个品牌同一个基准月
-- 需要能同时存品牌级、团队级与成员级快照，而不是把品牌平均当成团队数字。
-- 已有历史行都是品牌级，带默认值的加列让它们原地升级，不需要数据迁移。

-- DropIndex
DROP INDEX "SalesForecastSnapshot_brand_baseMonth_modelVersion_key";

-- AlterTable
ALTER TABLE "SalesForecastSnapshot" ADD COLUMN     "targetId" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "targetType" TEXT NOT NULL DEFAULT 'BRAND';

-- CreateIndex
CREATE INDEX "SalesForecastSnapshot_targetType_targetId_generatedAt_idx" ON "SalesForecastSnapshot"("targetType", "targetId", "generatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "SalesForecastSnapshot_brand_baseMonth_modelVersion_targetTy_key" ON "SalesForecastSnapshot"("brand", "baseMonth", "modelVersion", "targetType", "targetId");
