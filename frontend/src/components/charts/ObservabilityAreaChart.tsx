import React, { useId } from 'react';
import {
    Area,
    AreaChart,
    CartesianGrid,
    ResponsiveContainer,
    Tooltip,
    XAxis,
    YAxis,
} from 'recharts';
import {
    CHART_AXIS_TICK,
    CHART_COLORS,
    CHART_GRID_PROPS,
    CHART_TOOLTIP_STYLE,
} from './chartTheme';

interface ObservabilityAreaChartProps {
    data: Array<Record<string, any>>;
    xKey: string;
    yKey: string;
    seriesLabel: string;
    strokeColor?: string;
    yAxisDomain?: [number | 'auto', number | 'auto'];
    yTickFormatter?: (val: any) => string;
    valueFormatter?: (val: any) => string;
    labelFormatter?: (label: any, payload: any[]) => string;
}

export const ObservabilityAreaChart: React.FC<ObservabilityAreaChartProps> = ({
    data,
    xKey,
    yKey,
    seriesLabel,
    strokeColor = CHART_COLORS.blue,
    yAxisDomain,
    yTickFormatter,
    valueFormatter,
    labelFormatter,
}) => {
    const gradId = useId().replace(/:/g, '');

    return (
        <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <defs>
                    <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor={strokeColor} stopOpacity={0.2} />
                        <stop offset="95%" stopColor={strokeColor} stopOpacity={0.01} />
                    </linearGradient>
                </defs>
                <CartesianGrid {...CHART_GRID_PROPS} />
                <XAxis
                    dataKey={xKey}
                    tick={CHART_AXIS_TICK}
                    tickLine={false}
                    axisLine={false}
                />
                <YAxis
                    tick={CHART_AXIS_TICK}
                    tickLine={false}
                    axisLine={false}
                    domain={yAxisDomain}
                    tickFormatter={yTickFormatter}
                />
                <Tooltip
                    contentStyle={CHART_TOOLTIP_STYLE}
                    formatter={(value: any) => [
                        value === null || value === undefined
                            ? 'Unavailable'
                            : valueFormatter
                                ? valueFormatter(value)
                                : String(value),
                        seriesLabel,
                    ]}
                    labelFormatter={labelFormatter}
                />
                <Area
                    type="monotone"
                    dataKey={yKey}
                    stroke={strokeColor}
                    strokeWidth={2}
                    fill={`url(#${gradId})`}
                    connectNulls={false}
                    dot={{ r: 2.5 }}
                    activeDot={{ r: 5 }}
                />
            </AreaChart>
        </ResponsiveContainer>
    );
};

