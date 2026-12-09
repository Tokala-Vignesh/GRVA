import React from 'react';
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { CHART_AXIS_TICK, CHART_GRID_PROPS, CHART_TOOLTIP_STYLE } from './chartTheme';

export interface LineSeriesSpec {
  dataKey: string;
  label?: string;
  color: string;
}

interface ObservabilityLineChartProps {
  data: Array<Record<string, any>>;
  xKey: string;
  series: LineSeriesSpec[];
  showLegend?: boolean;
  yTickFormatter?: (val: any) => string;
}

export const ObservabilityLineChart: React.FC<ObservabilityLineChartProps> = ({
  data,
  xKey,
  series,
  showLegend = true,
  yTickFormatter,
}) => {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <LineChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
        <CartesianGrid {...CHART_GRID_PROPS} />
        <XAxis dataKey={xKey} tick={CHART_AXIS_TICK} tickLine={false} axisLine={false} />
        <YAxis tick={CHART_AXIS_TICK} tickLine={false} axisLine={false} tickFormatter={yTickFormatter} />
        <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
        {showLegend && series.length > 1 && <Legend wrapperStyle={{ fontSize: '11px' }} />}
        {series.map((s) => (
          <Line
            key={s.dataKey}
            type="monotone"
            dataKey={s.dataKey}
            name={s.label || s.dataKey}
            stroke={s.color}
            strokeWidth={2}
            dot={{ r: 2.5 }}
            activeDot={{ r: 5 }}
            connectNulls={false}
          />
        ))}
      </LineChart>
    </ResponsiveContainer>
  );
};
