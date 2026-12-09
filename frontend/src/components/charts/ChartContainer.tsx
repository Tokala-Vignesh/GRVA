import React from 'react';
import { Activity } from 'lucide-react';

interface ChartContainerProps {
  title: string;
  subtitle?: string;
  badge?: React.ReactNode;
  actions?: React.ReactNode;
  isEmpty?: boolean;
  emptyTitle?: string;
  emptyDescription?: string;
  heightClass?: string;
  children: React.ReactNode;
}

export const ChartContainer: React.FC<ChartContainerProps> = ({
  title,
  subtitle,
  badge,
  actions,
  isEmpty = false,
  emptyTitle = 'No telemetry data available in selected window',
  emptyDescription = 'Run Collect Now or widen the time range once active telemetry samples arrive.',
  heightClass = 'h-72',
  children,
}) => {
  return (
    <div className="cs-card p-5 space-y-4">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="cs-section-title truncate">{title}</h2>
            {badge}
          </div>
          {subtitle && <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-1.5 shrink-0">{actions}</div>}
      </div>

      {isEmpty ? (
        <div
          className={`${heightClass} rounded-xl bg-slate-50 border border-dashed border-slate-200 flex flex-col items-center justify-center text-center p-6`}
        >
          <Activity className="w-6 h-6 text-slate-300 mb-2" />
          <p className="text-xs font-semibold text-slate-700">{emptyTitle}</p>
          {emptyDescription && <p className="text-[11px] text-slate-500 max-w-md mt-1">{emptyDescription}</p>}
        </div>
      ) : (
        <div className={`${heightClass} w-full`}>{children}</div>
      )}
    </div>
  );
};
