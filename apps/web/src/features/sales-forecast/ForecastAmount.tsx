import { Tag, Tooltip, Typography } from 'antd';
import type { ForecastConfidenceLevel } from '../../types';
import { EXPECTATION_NOTE, confidenceShortLabels, moneyText } from './sales-forecast-shared';
import './sales-forecast-v2.css';

/**
 * 成交预估里**所有金额的唯一出口**。
 *
 * 规格 7.2 的两条硬要求都落在这里，而不是散在各个表格的 render 里：
 * 1. 每个金额下方必须写清「期望值，不是保证成交金额」——一个数字摆在面前，不写清楚就会被当成承诺；
 * 2. 按可信度分级：RELIABLE 正常显示；DIRECTIONAL 弱化金额、突出方向；
 *    INSUFFICIENT 隐藏金额并说明缺什么。
 *
 * 另外，`value === null` 一律显示成「无可用参数」而不是 0：
 * 0 会被读成「预估为零」，与「没有依据算」是完全不同的结论。
 */
export function ForecastAmount({ value, level, size = 'inline', insufficientReason, suffixNote }: {
  value: number | null | undefined;
  level: ForecastConfidenceLevel;
  size?: 'hero' | 'inline';
  /** INSUFFICIENT 时说明缺什么，来自 confidence.reason 或模型的 reason。 */
  insufficientReason?: string;
  /** 额外的口径说明，例如「含复购」「冲刺潜力」。 */
  suffixNote?: string;
}) {
  if (level === 'INSUFFICIENT') {
    return <span className={`forecast-amount is-hidden ${size === 'hero' ? 'is-hero' : ''}`}>
      <span className="forecast-amount-value">金额已隐藏</span>
      <Typography.Text className="forecast-amount-note">
        证据不足：{insufficientReason || '回测与样本未达到展示标准'}。这里不显示数字，避免把没有依据的金额当成预估。
      </Typography.Text>
    </span>;
  }

  const text = moneyText(value);
  const weak = level === 'DIRECTIONAL';

  if (text == null) {
    return <span className={`forecast-amount is-missing ${size === 'hero' ? 'is-hero' : ''}`}>
      <span className="forecast-amount-value">没有依据算</span>
      <Typography.Text className="forecast-amount-note">
        该项目缺少可用参数，未计入金额——这里不给 0，因为 0 会被读成「预估为零」。
      </Typography.Text>
    </span>;
  }

  return <span className={`forecast-amount ${weak ? 'is-weak' : ''} ${size === 'hero' ? 'is-hero' : ''}`}>
    <span className="forecast-amount-value">{text}</span>
    {weak && <Tooltip title="当前可信度只支持判断项目结构方向，金额不作为目标管理依据。">
      <Tag color="gold" className="forecast-amount-tag">仅方向参考</Tag>
    </Tooltip>}
    {suffixNote && <Typography.Text className="forecast-amount-suffix">{suffixNote}</Typography.Text>}
    <Typography.Text className="forecast-amount-note">{EXPECTATION_NOTE}</Typography.Text>
  </span>;
}

/** 表格单元格里的紧凑金额：同样遵守分级规则，但只占一行。 */
export function ForecastAmountCell({ value, level }: { value: number | null | undefined; level: ForecastConfidenceLevel }) {
  if (level === 'INSUFFICIENT') return <Typography.Text type="secondary">已隐藏</Typography.Text>;
  const text = moneyText(value);
  if (text == null) return <Typography.Text type="secondary">没有依据算</Typography.Text>;
  return <span className={level === 'DIRECTIONAL' ? 'forecast-cell-amount is-weak' : 'forecast-cell-amount'}>{text}</span>;
}

/** 金额区共用的可信度说明条，避免只给一个标签不给依据。 */
export function ConfidenceBadge({ level, label }: { level: ForecastConfidenceLevel; label?: string }) {
  return <Tag color={level === 'RELIABLE' ? 'green' : level === 'DIRECTIONAL' ? 'gold' : 'red'}>{label ?? confidenceShortLabels[level]}</Tag>;
}

/**
 * 表格与金额区块下方的免责说明。
 * 表格单元格放不下「期望值，不是保证成交金额」这句完整的话，就统一挂在表格下方，
 * 保证每一处出现金额的地方都能读到它——这是规格 7.2 的硬要求，不是装饰。
 */
export function AmountDisclaimer({ extra }: { extra?: string }) {
  return <Typography.Text type="secondary" className="forecast-amount-disclaimer">
    表中金额均为{EXPECTATION_NOTE}。{extra}
  </Typography.Text>;
}
