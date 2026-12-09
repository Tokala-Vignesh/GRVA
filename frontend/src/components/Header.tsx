import React from 'react';
import { CloudConnection, SystemHealth } from '../types';

interface HeaderProps {
  title: string;
  health?: SystemHealth | null;
  connections?: CloudConnection[];
  selectedModel?: string;
  installedModelsCount?: number;
  activeIncidentsCount?: number;
  onRefresh?: () => void;
  isRefreshing?: boolean;
}

export const Header: React.FC<HeaderProps> = ({ title }) => {
  return (
    <header className="h-14 bg-white border-b border-slate-200 px-6 flex items-center justify-between gap-4 shrink-0 z-30 shadow-[0_1px_2px_rgba(15,23,42,0.02)]">
      <div className="min-w-0">
        <h1 className="text-base font-bold text-slate-900 tracking-tight leading-tight truncate">
          {title}
        </h1>
      </div>
    </header>
  );
};
