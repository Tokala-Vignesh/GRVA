import React from 'react';
import {
    Bar,
    BarChart,
    CartesianGrid,
    Legend,
    ResponsiveContainer,
    Tooltip,
    XAxis,
    YAxis,
} from 'recharts';
import {
    CHART_AXIS_TICK,
    CHART_GRID_PROPS,
    CHART_TOOLTIP_STYLE,
} from './chartTheme';

export interface BarSeriesSpec {
    dataKey: string;
    label?: string;
    color: string;
    stackId?: string;
}

interface ObservabilityBarChartProps {
    data: Array<Record<string, any>>;
    xKey: string;
    series: BarSeriesSpec[];
    showLegend?: boolean;
    yTickFormatter?: (val: any) => string;
}

export const ObservabilityBarChart: React.FC<ObservabilityBarChartProps> = ({
    data,
    xKey,
    series,
    showLegend = true,
    yTickFormatter,
}) => {
    return (
        <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid {...CHART_GRID_PROPS} />
                <XAxis dataKey={xKey} tick={CHART_AXIS_TICK} tickLine={false} axisLine={false} />
                <YAxis tick={CHART_AXIS_TICK} tickLine={false} axisLine={false} tickFormatter={yTickFormatter} />
                <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
                {showLegend && series.length > 1 && <Legend wrapperStyle={{ fontSize: '11px' }} />}
                {series.map((s) => (
                    <Bar
                        key={s.dataKey}
                        dataKey={s.dataKey}
                        name={s.label || s.dataKey}
                        stackId={s.stackId}
                        fill={s.color}
                        radius={s.stackId ? undefined : [6, 6, 0, 0]}
                    />
                ))}
            </BarChart>
        </ResponsiveContainer>
    );
};

