import React from 'react';

interface FilterBarProps {
  children: React.ReactNode;
  secondary?: React.ReactNode;
  className?: string;
}

export const FilterBar: React.FC<FilterBarProps> = ({ children, secondary, className = '' }) => {
  return (
    <div className={`cs-card p-3.5 space-y-3 ${className}`}>
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">{children}</div>
      {secondary && <div className="pt-2.5 border-t border-slate-100 flex flex-wrap items-center gap-2">{secondary}</div>}
    </div>
  );
};
