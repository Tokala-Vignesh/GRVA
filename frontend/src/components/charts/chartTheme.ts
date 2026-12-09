export const CHART_COLORS = {
    blue: '#2563EB',
    green: '#059669',
    amber: '#D97706',
    red: '#DC2626',
    purple: '#7C3AED',
    sky: '#0284C7',
    orange: '#EA580C',
    slate: '#64748B',
} as const;

export const CHART_AXIS_TICK = {
    fontSize: 11,
    fill: '#64748B',
};

export const CHART_GRID_PROPS = {
    strokeDasharray: '3 3',
    stroke: '#E2E8F0',
    vertical: false,
} as const;

export const CHART_TOOLTIP_STYLE: React.CSSProperties = {
    backgroundColor: '#FFFFFF',
    borderColor: '#E2E8F0',
    borderRadius: '12px',
    fontSize: '12px',
    color: '#0F172A',
    boxShadow: '0 8px 24px rgba(15, 23, 42, 0.08)',
};

