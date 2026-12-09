import React, { useState } from 'react';
import {
  Activity,
  AlertCircle,
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Terminal,
  RefreshCw,
  Search,
  Shield,
  Layers,
  Cpu,
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  AreaChart,
  Area,
} from 'recharts';
import { AgentExecutionRecord, StructuredInvestigationReport } from '../../types';
import { MarkdownRenderer } from '../MarkdownRenderer';
import { ProviderLogo } from '../ProviderLogos';
import { AgentExecutionTimeline } from './AgentExecutionTimeline';
import { InvestigationReportCard } from './InvestigationReportCard';
import { CHART_AXIS_TICK, CHART_COLORS, CHART_TOOLTIP_STYLE } from '../charts/chartTheme';

export interface AssistantMessage {
  id: string;
  sender: 'user' | 'assistant';
  mode?: 'chat' | 'investigate';
  text: string;
  grounding?: any;
  modelUsed?: string;
  time: string;
  error?: string;
  isStreaming?: boolean;
  isLoading?: boolean;
  contextLabel?: string;
  agentExecutions?: AgentExecutionRecord[];
  investigationReport?: StructuredInvestigationReport;
  threadId?: string;
}

interface ChatMessageListProps {
  messages: AssistantMessage[];
  hasResources: boolean;
  onSelectPrompt: (promptText: string, options?: { mode?: 'chat' | 'investigate' }) => void;
  onRetry?: (msgId: string) => void;
  onSelectResource?: (resourceId: string) => void;
  onNavigate?: (path: string) => void;
  chatBottomRef: React.RefObject<HTMLDivElement>;
}

interface SuggestedQueryItem {
  text: string;
  icon: React.ComponentType<{ className?: string }>;
  mode: 'chat' | 'investigate';
}

const RESOURCE_QUERIES: SuggestedQueryItem[] = [
  {
    text: 'Analyze active incidents across my connected clouds',
    icon: AlertCircle,
    mode: 'investigate',
  },
  {
    text: 'Identify resources with abnormal performance',
    icon: Activity,
    mode: 'chat',
  },
  {
    text: 'Investigate security and audit events',
    icon: Shield,
    mode: 'chat',
  },
  {
    text: 'Compare resource health across cloud providers',
    icon: Layers,
    mode: 'chat',
  },
];

const NO_RESOURCE_QUERIES: SuggestedQueryItem[] = [
  {
    text: 'Verify AWS connection permissions',
    icon: Shield,
    mode: 'chat',
  },
  {
    text: 'Check cloud discovery',
    icon: Search,
    mode: 'chat',
  },
  {
    text: 'Explain how monitoring works',
    icon: Cpu,
    mode: 'chat',
  },
  {
    text: 'Run 7-agent diagnostic across local telemetry',
    icon: Activity,
    mode: 'investigate',
  },
];

const EvidenceDrawer: React.FC<{ grounding: any }> = ({ grounding }) => {
  const [open, setOpen] = useState(false);
  if (!grounding) return null;

  const infra = grounding.infrastructure_summary || {};
  const incidents = grounding.active_incidents || [];
  const secEvents = grounding.security_events || [];

  return (
    <div className="border border-slate-200 rounded-xl bg-slate-50 overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="w-full px-3.5 py-2 flex items-center justify-between text-xs text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition-colors"
      >
        <span className="flex items-center gap-1.5 font-semibold">
          {open ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
          Evidence Summary (Local SQLite)
        </span>
        <span className="font-mono text-[10px] text-slate-400">
          {infra.total_resources ?? 0} resources · {incidents.length} incidents · {secEvents.length} security events
        </span>
      </button>
      {open && (
        <div className="px-3.5 py-2.5 border-t border-slate-200 grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
          <div>
            <span className="text-slate-400 block text-[10px]">Connections</span>
            <span className="font-mono font-bold text-slate-800">{infra.total_connections ?? 0}</span>
          </div>
          <div>
            <span className="text-slate-400 block text-[10px]">Tracked Resources</span>
            <span className="font-mono font-bold text-slate-800">{infra.total_resources ?? 0}</span>
          </div>
          <div>
            <span className="text-slate-400 block text-[10px]">Active Incidents</span>
            <span className="font-mono font-bold text-slate-800">{infra.active_incidents ?? incidents.length}</span>
          </div>
          <div>
            <span className="text-slate-400 block text-[10px]">Security Events</span>
            <span className="font-mono font-bold text-slate-800">{secEvents.length}</span>
          </div>
        </div>
      )}
    </div>
  );
};

export const ChatMessageList: React.FC<ChatMessageListProps> = ({
  messages,
  hasResources,
  onSelectPrompt,
  onRetry,
  onSelectResource,
  onNavigate,
  chatBottomRef,
}) => {
  // Empty State
  if (messages.length === 0) {
    const prompts = hasResources ? RESOURCE_QUERIES : NO_RESOURCE_QUERIES;

    return (
      <div className="flex-1 overflow-y-auto flex items-center justify-center p-6">
        <div className="w-full max-w-2xl space-y-6">
          <div className="space-y-2 text-center">
            <div className="w-12 h-12 rounded-2xl bg-black text-white flex items-center justify-center mx-auto shadow-sm">
              <Terminal className="w-6 h-6" />
            </div>
            <h2 className="text-2xl font-bold text-slate-900 tracking-tight">
              Cloud intelligence, at your fingertips
            </h2>
            <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
              Investigate cloud anomalies, run 7-agent root-cause synthesis, and remediate incidents using local-first AI.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {prompts.map((item, idx) => {
              const Icon = item.icon;
              return (
                <button
                  key={idx}
                  type="button"
                  onClick={() =>
                    onSelectPrompt(item.text, {
                      mode: item.mode,
                    })
                  }
                  className="group flex items-start gap-3 p-4 rounded-2xl bg-white hover:bg-slate-50 border border-slate-200/90 hover:border-slate-300 hover:shadow-md text-left transition-all shadow-xs"
                >
                  <div className="p-2 rounded-xl bg-slate-100 text-slate-700 group-hover:text-black shrink-0 mt-0.5 transition-colors">
                    <Icon className="w-4 h-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <span className="text-xs font-bold text-slate-900 leading-snug block group-hover:text-blue-600 transition-colors">
                      {item.text}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  // Active Conversation Stream
  return (
    <div className="flex-1 overflow-y-auto px-6 py-6">
      <div className="max-w-4xl mx-auto space-y-6">
        {messages.map((msg) => {
          const isUser = msg.sender === 'user';
          const topCpuList = msg.grounding?.utilization?.top_cpu || [];
          const selectedResourceMetrics = msg.grounding?.selected_resource?.metrics || [];
          const hasTopCpuChart =
            !isUser &&
            !msg.investigationReport &&
            msg.grounding?.show_utilization_chart !== false &&
            topCpuList.some((r: any) => r.cpu_usage_percent !== null && r.cpu_usage_percent !== undefined);
          const hasResourceSeriesChart = !isUser && !msg.investigationReport && selectedResourceMetrics.length > 0;

          if (isUser) {
            return (
              <div key={msg.id} className="flex justify-end">
                <div className="max-w-2xl rounded-2xl bg-slate-900 text-white px-5 py-3.5 space-y-1.5 shadow-sm">
                  <div className="flex items-center justify-between gap-4 text-[11px] text-slate-400">
                    <span className="font-semibold text-slate-300">Operator</span>
                    <span className="font-mono">{msg.time}</span>
                  </div>
                  <p className="text-xs text-white leading-relaxed whitespace-pre-wrap">
                    {msg.text}
                  </p>
                  {msg.contextLabel && (
                    <div className="text-[10px] font-mono text-slate-400 pt-0.5">
                      Scope: {msg.contextLabel}
                    </div>
                  )}
                </div>
              </div>
            );
          }

          return (
            <div
              key={msg.id}
              className="rounded-2xl bg-white border border-slate-200/90 p-5 space-y-4 shadow-sm"
            >
              {/* Assistant Header Bar */}
              <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
                <div className="flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-purple-600" />
                  <span className="text-xs font-bold text-slate-900">
                    {msg.mode === 'investigate' ? 'CloudSentinel 7-Agent RCA' : 'CloudSentinel Copilot'}
                  </span>
                </div>
                <span className="text-[11px] font-mono text-slate-400">{msg.time}</span>
              </div>

              {/* Error State */}
              {msg.error && (
                <div className="flex items-center justify-between gap-3 p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700">
                  <div className="flex items-center gap-2 min-w-0">
                    <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
                    <span className="truncate">{msg.error}</span>
                  </div>
                  {onRetry && (
                    <button
                      type="button"
                      onClick={() => onRetry(msg.id)}
                      className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 text-xs font-semibold shrink-0"
                    >
                      <RefreshCw className="w-3 h-3" />
                      Retry
                    </button>
                  )}
                </div>
              )}

              {/* Loading State */}
              {msg.isLoading && !msg.text && (!msg.agentExecutions || msg.agentExecutions.length === 0) && (
                <div className="flex items-center gap-2.5 py-2 text-xs text-slate-500 font-medium">
                  <span className="w-2 h-2 rounded-full bg-purple-600 animate-pulse" />
                  <span>Querying multi-cloud telemetry &amp; synthesizing response...</span>
                </div>
              )}

              {/* Live / Completed Agent Execution Timeline */}
              {msg.agentExecutions && msg.agentExecutions.length > 0 && (
                <AgentExecutionTimeline
                  executions={msg.agentExecutions}
                  threadId={msg.threadId}
                  isRunning={msg.isLoading}
                />
              )}

              {/* Structured Investigation Report */}
              {msg.investigationReport && (
                <InvestigationReportCard report={msg.investigationReport} />
              )}

              {/* Markdown Response Body */}
              {msg.text && (
                <div className="text-xs text-slate-800 leading-relaxed">
                  <MarkdownRenderer content={msg.text} />
                  {(msg.isLoading || msg.isStreaming) && <span className="streaming-caret" />}
                </div>
              )}

              {/* Real Time-Series Chart for Focused Resource */}
              {hasResourceSeriesChart && (
                <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-900">
                      Telemetry Trend · {msg.grounding.selected_resource.resource_name}
                    </span>
                    <span className="text-[10px] font-mono text-slate-400">
                      {selectedResourceMetrics.length} samples
                    </span>
                  </div>
                  <div className="h-40 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={selectedResourceMetrics}>
                        <XAxis
                          dataKey="timestamp"
                          tick={CHART_AXIS_TICK}
                          tickLine={false}
                          axisLine={false}
                          tickFormatter={(v) => (typeof v === 'string' && v.includes('T') ? v.slice(11, 16) : v)}
                        />
                        <YAxis tick={CHART_AXIS_TICK} tickLine={false} axisLine={false} domain={[0, 100]} />
                        <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
                        <Area
                          type="monotone"
                          dataKey="cpu_usage_percent"
                          name="CPU %"
                          stroke={CHART_COLORS.blue}
                          strokeWidth={2}
                          fill={CHART_COLORS.blue}
                          fillOpacity={0.12}
                        />
                        <Area
                          type="monotone"
                          dataKey="memory_usage_percent"
                          name="Memory %"
                          stroke={CHART_COLORS.purple}
                          strokeWidth={1.5}
                          fill={CHART_COLORS.purple}
                          fillOpacity={0.08}
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              )}

              {/* Real Top Utilized Resources Chart + Clickable Resource References */}
              {hasTopCpuChart && topCpuList.length > 0 && (
                <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-900 flex items-center gap-1.5">
                      <Activity className="w-3.5 h-3.5 text-blue-600" />
                      Observed Resource Utilization
                    </span>
                    <span className="text-[10px] font-mono text-slate-400">SQLite Telemetry</span>
                  </div>

                  <div className="h-32 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={topCpuList.slice(0, 5).map((r: any) => ({
                          name: r.resource_name,
                          cpu: Number((r.cpu_usage_percent ?? 0).toFixed(1)),
                          mem: Number((r.memory_usage_percent ?? 0).toFixed(1)),
                        }))}
                      >
                        <XAxis dataKey="name" tick={CHART_AXIS_TICK} tickLine={false} axisLine={false} />
                        <YAxis tick={CHART_AXIS_TICK} tickLine={false} axisLine={false} domain={[0, 100]} />
                        <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
                        <Bar dataKey="cpu" name="CPU %" fill={CHART_COLORS.blue} radius={[4, 4, 0, 0]} />
                        <Bar dataKey="mem" name="Memory %" fill={CHART_COLORS.purple} radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>

                  <div className="space-y-1.5">
                    {topCpuList.slice(0, 4).map((r: any) => (
                      <div
                        key={r.id}
                        className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <ProviderLogo provider={r.provider} size={14} className="shrink-0" />
                          <span className="font-semibold text-slate-900 truncate">{r.resource_name}</span>
                          <span className="font-mono text-[10px] text-slate-400 uppercase shrink-0">
                            {r.provider} · {r.region}
                          </span>
                        </div>
                        <div className="flex items-center gap-2.5 shrink-0">
                          <span className="font-mono text-slate-800 font-semibold">
                            {r.cpu_usage_percent !== null ? `${r.cpu_usage_percent.toFixed(1)}%` : 'N/A'}
                          </span>
                          {onSelectResource && (
                            <button
                              type="button"
                              onClick={() => onSelectResource(r.id)}
                              className="px-2.5 py-0.5 rounded-full bg-slate-100 hover:bg-slate-200 border border-slate-200 text-[11px] font-medium text-slate-700 transition-colors"
                            >
                              Focus
                            </button>
                          )}
                          {onNavigate && (
                            <button
                              type="button"
                              onClick={() => onNavigate('/projects')}
                              className="p-1 rounded text-slate-400 hover:text-slate-800"
                              title="Open Metrics Explorer"
                            >
                              <ArrowUpRight className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Evidence Summary Drawer */}
              {msg.grounding && <EvidenceDrawer grounding={msg.grounding} />}

              {/* Footer Metadata */}
              {!msg.isLoading && !msg.isStreaming && (
                <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 text-[11px] text-slate-500">
                  <span className="inline-flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                    <span>Grounded in Local SQLite Telemetry</span>
                  </span>
                  {msg.modelUsed && (
                    <span className="font-mono text-[10px] px-2.5 py-0.5 rounded-full bg-slate-100 border border-slate-200 text-slate-600">
                      {msg.modelUsed}
                    </span>
                  )}
                </div>
              )}
            </div>
          );
        })}
        <div ref={chatBottomRef} />
      </div>
    </div>
  );
};
