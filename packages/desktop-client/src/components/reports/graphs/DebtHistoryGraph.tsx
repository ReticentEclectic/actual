import { useId } from 'react';
import { useTranslation, Trans } from 'react-i18next';

import type { CSSProperties } from '@actual-app/components/styles';
import { theme } from '@actual-app/components/theme';
import { css } from '@emotion/css';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

import { FinancialText } from '#components/FinancialText';
import { useRechartsAnimation } from '#components/reports/chart-theme';
import { Container } from '#components/reports/Container';
import type { DebtHistoryGraphPoint } from '#components/reports/spreadsheets/debt-history-spreadsheet';
import { useFormat } from '#hooks/useFormat';
import { usePrivacyMode } from '#hooks/usePrivacyMode';

type PayloadItem = {
  payload: DebtHistoryGraphPoint;
};

type CustomTooltipProps = {
  active?: boolean;
  payload?: PayloadItem[];
};

function CustomTooltip({ active, payload }: CustomTooltipProps) {
  const { t } = useTranslation();
  const format = useFormat();

  if (active && payload && payload.length) {
    const point = payload[0].payload;
    return (
      <div
        className={css({
          zIndex: 1000,
          pointerEvents: 'none',
          borderRadius: 2,
          // oxlint-disable-next-line actual/no-color-literals
          boxShadow: '0 1px 6px rgba(0, 0, 0, .20)',
          backgroundColor: theme.menuBackground,
          color: theme.menuItemText,
          padding: 10,
        })}
      >
        <div style={{ marginBottom: 5 }}>
          <strong>{point.label}</strong>
        </div>
        <div>
          {<Trans>Tracked debt:</Trans>}{' '}
          <FinancialText>{format(point.amount, 'financial')}</FinancialText>
        </div>
      </div>
    );
  }
  return null;
}

type DebtHistoryGraphProps = {
  style?: CSSProperties;
  data: DebtHistoryGraphPoint[];
  compact?: boolean;
  showTooltip?: boolean;
};

export function DebtHistoryGraph({
  style,
  data,
  compact = false,
  showTooltip = true,
}: DebtHistoryGraphProps) {
  const animationProps = useRechartsAnimation();
  const privacyMode = usePrivacyMode();
  const format = useFormat();
  const id = useId();
  const gradientId = `debt-history-gradient-${id}`;

  const maxDebt = Math.max(...data.map(point => point.amount), 0);
  const yAxisMax = maxDebt === 0 ? 100 : Math.ceil(maxDebt * 1.1);

  return (
    <Container
      style={{
        ...style,
        ...(compact && { height: 'auto' }),
      }}
    >
      {(width, height) =>
        data.length > 0 ? (
          <div>
            {!compact && <div style={{ marginTop: '15px' }} />}
            <AreaChart
              width={width}
              height={height}
              data={data}
              margin={{
                top: 10,
                right: 10,
                left: compact ? 0 : 10,
                bottom: 10,
              }}
            >
              <defs>
                <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                  <stop
                    offset="0%"
                    stopColor={theme.reportsChartFill}
                    stopOpacity={0.35}
                  />
                  <stop
                    offset="100%"
                    stopColor={theme.reportsChartFill}
                    stopOpacity={0}
                  />
                </linearGradient>
              </defs>
              <CartesianGrid
                strokeDasharray="3 3"
                vertical={false}
                stroke={theme.tableBorder}
              />
              <XAxis
                dataKey="label"
                hide={compact}
                tick={{ fill: theme.pageTextSubdued, fontSize: 11 }}
                tickLine={false}
                axisLine={false}
                minTickGap={24}
              />
              <YAxis
                hide={compact}
                domain={[0, yAxisMax]}
                tickFormatter={value =>
                  privacyMode ? '...' : format(value, 'financial')
                }
                tick={{ fill: theme.pageTextSubdued, fontSize: 11 }}
                tickLine={false}
                axisLine={false}
                width={70}
              />
              {showTooltip && <Tooltip content={<CustomTooltip />} />}
              <Area
                type="monotone"
                dataKey="amount"
                stroke={theme.reportsChartFill}
                fill={`url(#${gradientId})`}
                fillOpacity={1}
                strokeWidth={2}
                {...animationProps}
              />
            </AreaChart>
          </div>
        ) : null
      }
    </Container>
  );
}
