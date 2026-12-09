import React from 'react';

export type MetricTone = 'default' | 'healthy' | 'warning' | 'critical' | 'info' | 'ai';

interface MetricCardProps {
    label: string;
    value: React.ReactNode;
    subtext?: React.ReactNode;
    icon?: React.ReactNode;
    tone?: MetricTone;
    onClick?: () => void;
    className?: string;
}

const VALUE_COLOR_MAP: Record<MetricTone, string> = {
    default: 'text-slate-900',
    healthy: 'text-emerald-600',
    warning: 'text-amber-600',
    critical: 'text-rose-600',
    info: 'text-blue-600',
    ai: 'text-purple-700',
};

export const MetricCard: React.FC<MetricCardProps> = ({
    label,
    value,
    subtext,
    icon,
    tone = 'default',
    onClick,
    className = '',
}) => {
    const baseClass = onClick ? 'cs-card-interactive' : 'cs-card';
    return (
        <div
            role={onClick ? 'button' : undefined}
            tabIndex={onClick ? 0 : undefined}
            onClick={onClick}
            onKeyDown={
                onClick
                    ? (e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            onClick();
                        }
                    }
                    : undefined
            }
            className={`${baseClass} p-4 flex flex-col justify-between ${className}`}
        >
            <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-500">
                <span className="truncate">{label}</span>
                {icon && <span className="shrink-0">{icon}</span>}
            </div>
            <div className={`text-2xl font-bold tracking-tight mt-2 ${VALUE_COLOR_MAP[tone]}`}>{value}</div>
            {subtext && <div className="text-[11px] text-slate-500 mt-1 truncate">{subtext}</div>}
        </div>
    );
};

