-- 回测记录增加覆盖率：这次预测覆盖了多少派单量（0—1，含品牌整体参数回退之后）。
-- 规格 10.1 的回测必须能分开「模型不准」与「有派单量没算进去」——
-- 早期月份只有少数项目过样本门槛，缺了覆盖率就会把覆盖缺口读成模型误差。
-- 历史行留空（NULL）：那时还没有覆盖率口径，不补猜。

-- AlterTable
ALTER TABLE "SalesForecastBacktest" ADD COLUMN     "coverage" DOUBLE PRECISION;
