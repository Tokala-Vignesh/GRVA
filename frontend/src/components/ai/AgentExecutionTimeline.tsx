import React, { useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Loader2,
  XCircle,
  SkipForward,
  ChevronDown,
  ChevronRight,
  GitBranch,
} from 'lucide-react';
import { AgentExecutionRecord, AgentStatusValue } from '../../types';

interface AgentExecutionTimelineProps {
  executions: AgentExecutionRecord[];
  threadId?: string | null;
  isRunning?: boolean;
}

const AGENT_DISPLAY_LABELS: Record<string, string> = {
  monitoring_agent: 'Monitoring Agent',
  anomaly_agent: 'Anomaly Detection Agent',
  prediction_agent: 'Predictive Analysis Agent',
  log_agent: 'Log Analysis Agent',
  security_agent: 'Security Agent',
  root_cause_agent: 'Root Cause Analysis Agent',
  recommendation_agent: 'Recommendation Agent',
  remediation_agent: 'Remediation Agent',
};

function formatTime(iso: string | null | undefined): string {
  if (!iso) return '--:--:--';
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '--:--:--';
    return d.toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
  } catch {
    return '--:--:--';
  }
}

function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return '--';
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(2)}s`;
}

const STATUS_CONFIG: Record<
  AgentStatusValue,
  { label: string; icon: React.ComponentType<{ className?: string }>; badgeClass: string; iconClass: string }
> = {
  waiting: {
    label: 'Waiting',
    icon: Clock,
    badgeClass: 'bg-slate-100 text-slate-500 border-slate-200',
    iconClass: 'text-slate-400',
  },
  idle: {
    label: 'Idle',
    icon: Clock,
    badgeClass: 'bg-slate-100 text-slate-500 border-slate-200',
    iconClass: 'text-slate-400',
  },
  not_configured: {
    label: 'Not configured',
    icon: Clock,
    badgeClass: 'bg-slate-100 text-slate-400 border-slate-200',
    iconClass: 'text-slate-400',
  },
  running: {
    label: 'Running',
    icon: Loader2,
    badgeClass: 'bg-blue-50 text-blue-700 border-blue-200 font-semibold',
    iconClass: 'text-blue-600 animate-spin',
  },
  completed: {
    label: 'Completed',
    icon: CheckCircle2,
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    iconClass: 'text-emerald-600',
  },
  failed: {
    label: 'Failed',
    icon: XCircle,
    badgeClass: 'bg-rose-50 text-rose-700 border-rose-200',
    iconClass: 'text-rose-600',
  },
  skipped: {
    label: 'Skipped',
    icon: SkipForward,
    badgeClass: 'bg-slate-100 text-slate-400 border-slate-200',
    iconClass: 'text-slate-400',
  },
};

export const AgentExecutionTimeline: React.FC<AgentExecutionTimelineProps> = ({
  executions,
  threadId,
  isRunning = false,
}) => {
  const [expanded, setExpanded] = useState(true);

  if (!executions || executions.length === 0) return null;

  const completedCount = executions.filter((e) => e.status === 'completed').length;
  const failedCount = executions.filter((e) => e.status === 'failed').length;

  return (
    <div className="rounded-xl bg-slate-50 border border-slate-200 overflow-hidden">
      {/* Header */}
      <button
        type="button"
        onClick={() => setExpanded(!expanded)}
        className="w-full px-3.5 py-2.5 flex items-center justify-between gap-3 bg-slate-100/70 hover:bg-slate-100 transition-colors text-left"
      >
        <div className="flex items-center gap-2 min-w-0">
          {expanded ? (
            <ChevronDown className="w-3.5 h-3.5 text-slate-500 shrink-0" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-slate-500 shrink-0" />
          )}
          <GitBranch className="w-3.5 h-3.5 text-purple-600 shrink-0" />
          <span className="text-xs font-bold text-slate-900">
            LangGraph Agent Execution Timeline
          </span>
        </div>

        <div className="flex items-center gap-2.5 text-[11px] font-mono shrink-0">
          {threadId && (
            <span className="hidden sm:inline text-slate-400">
              {threadId}
            </span>
          )}
          <span className="text-slate-600 font-semibold">
            {completedCount}/{executions.length} done
          </span>
          {failedCount > 0 && (
            <span className="text-rose-600 font-semibold">({failedCount} failed)</span>
          )}
          {isRunning && (
            <span className="flex items-center gap-1 text-blue-600 font-semibold">
              <Loader2 className="w-3 h-3 animate-spin" />
              Running
            </span>
          )}
        </div>
      </button>

      {/* Timeline Steps */}
      {expanded && (
        <div className="px-4 py-3 border-t border-slate-200 space-y-2 bg-white">
          {executions.map((item, idx) => {
            const cfg = STATUS_CONFIG[item.status] || STATUS_CONFIG.idle;
            const Icon = cfg.icon;
            const displayName = AGENT_DISPLAY_LABELS[item.agent_id] || item.agent_name || item.agent_id;

            return (
              <div
                key={item.agent_id || idx}
                className="flex items-center justify-between gap-3 p-2 rounded-xl border border-slate-200/80 bg-slate-50 text-xs"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <Icon className={`w-4 h-4 shrink-0 ${cfg.iconClass}`} />
                  <span className="font-semibold text-slate-800 truncate text-[11px]">{displayName}</span>
                </div>

                <div className="flex items-center gap-2 text-[10px] font-mono text-slate-500 shrink-0">
                  <span>{formatDuration(item.duration_ms)}</span>
                  <span
                    className={`px-2 py-0.5 rounded-full border text-[10px] font-semibold ${cfg.badgeClass}`}
                  >
                    {cfg.label}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
