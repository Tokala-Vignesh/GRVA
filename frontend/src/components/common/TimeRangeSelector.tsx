import React from 'react';

export type TimeRangeValue = '15m' | '1h' | '6h' | '24h';

interface TimeRangeSelectorProps {
  value: TimeRangeValue;
  onChange: (value: TimeRangeValue) => void;
  options?: TimeRangeValue[];
}

export const TimeRangeSelector: React.FC<TimeRangeSelectorProps> = ({
  value,
  onChange,
  options = ['15m', '1h', '6h', '24h'],
}) => {
  return (
    <div
      className="inline-flex items-center bg-slate-100 p-0.5 rounded-[10px] border border-slate-200 h-9"
      role="group"
      aria-label="Time range selector"
    >
      {options.map((opt) => (
        <button
          key={opt}
          type="button"
          onClick={() => onChange(opt)}
          className={`px-2.5 h-7 rounded-[8px] text-xs font-semibold transition-all ${
            value === opt
              ? 'bg-slate-900 text-white shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          {opt}
        </button>
      ))}
    </div>
  );
};
