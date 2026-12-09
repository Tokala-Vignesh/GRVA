import React from 'react';

interface LoadingStateProps {
  variant?: 'cards' | 'table' | 'page';
  count?: number;
}

export const LoadingState: React.FC<LoadingStateProps> = ({ variant = 'cards', count = 3 }) => {
  if (variant === 'table') {
    return (
      <div className="cs-card p-5 space-y-3 animate-pulse">
        <div className="h-4 bg-slate-200 rounded w-1/4" />
        {[1, 2, 3, 4].map((row) => (
          <div key={row} className="h-10 bg-slate-100 rounded-xl" />
        ))}
      </div>
    );
  }

  if (variant === 'page') {
    return (
      <div className="space-y-4 animate-pulse">
        <div className="h-28 cs-card" />
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-24 cs-card" />
          ))}
        </div>
        <div className="h-72 cs-card" />
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
      {Array.from({ length: count }).map((_, idx) => (
        <div key={idx} className="cs-card p-5 space-y-4 animate-pulse">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-slate-200" />
            <div className="space-y-2 flex-1">
              <div className="h-4 bg-slate-200 rounded w-1/2" />
              <div className="h-3 bg-slate-100 rounded w-1/3" />
            </div>
          </div>
          <div className="h-14 bg-slate-100 rounded-xl" />
          <div className="h-7 bg-slate-100 rounded-xl" />
        </div>
      ))}
    </div>
  );
};
