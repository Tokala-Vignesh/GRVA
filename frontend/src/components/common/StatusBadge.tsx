import React from 'react';

export type BadgeTone = 'healthy' | 'warning' | 'critical' | 'info' | 'ai' | 'neutral';

interface StatusBadgeProps {
  label: string;
  tone?: BadgeTone;
  dot?: boolean;
  pulse?: boolean;
  icon?: React.ReactNode;
  className?: string;
}

const TONE_CLASSES: Record<BadgeTone, string> = {
  healthy: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  warning: 'bg-amber-50 text-amber-700 border-amber-200',
  critical: 'bg-rose-50 text-rose-700 border-rose-200',
  info: 'bg-blue-50 text-blue-700 border-blue-200',
  ai: 'bg-purple-50 text-purple-700 border-purple-200',
  neutral: 'bg-slate-100 text-slate-600 border-slate-200',
};

const DOT_CLASSES: Record<BadgeTone, string> = {
  healthy: 'bg-emerald-500',
  warning: 'bg-amber-500',
  critical: 'bg-rose-500',
  info: 'bg-blue-500',
  ai: 'bg-purple-600',
  neutral: 'bg-slate-400',
};

export function inferStatusTone(status: string): BadgeTone {
  const s = (status || '').toLowerCase();
  if (['connected', 'healthy', 'running', 'completed', 'done', 'resolved', 'closed', 'executed', 'success', 'online', 'ready'].includes(s)) {
    return 'healthy';
  }
  if (['warning', 'partial', 'degraded', 'high', 'medium', 'pending', 'paused', 'restarting'].includes(s)) {
    return 'warning';
  }
  if (['critical', 'error', 'firing', 'failed', 'dead', 'rejected', 'open'].includes(s)) {
    return 'critical';
  }
  if (['syncing', 'working', 'running_agent', 'investigating', 'low', 'info'].includes(s)) {
    return 'info';
  }
  if (['awaiting_approval', 'pending_approval', 'waiting', 'ai'].includes(s)) {
    return 'ai';
  }
  return 'neutral';
}

export const StatusBadge: React.FC<StatusBadgeProps> = ({
  label,
  tone,
  dot = false,
  pulse = false,
  icon,
  className = '',
}) => {
  const resolvedTone = tone ?? inferStatusTone(label);
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border whitespace-nowrap ${TONE_CLASSES[resolvedTone]} ${className}`}
    >
      {dot && (
        <span
          className={`w-1.5 h-1.5 rounded-full shrink-0 ${DOT_CLASSES[resolvedTone]} ${
            pulse ? 'animate-pulse' : ''
          }`}
        />
      )}
      {icon && <span className="shrink-0">{icon}</span>}
      <span>{label}</span>
    </span>
  );
};
