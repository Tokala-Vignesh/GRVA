import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  Bot,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock,
  Cpu,
  FileText,
  Hash,
  Layers,
  Lightbulb,
  Loader2,
  Play,
  RotateCcw,
  Search,
  Shield,
  Sparkles,
  Wrench,
  XCircle,
} from 'lucide-react';
import { api } from '../services/api';
import { AgentExecutionRecord, AgentStatusValue, Incident, RemediationAction } from '../types';
import { PageContainer } from '../components/layout/PageContainer';
import { PageHeader } from '../components/layout/PageHeader';
import { MetricCard } from '../components/common/MetricCard';
import { FilterBar } from '../components/common/FilterBar';
import { SearchInput } from '../components/common/SearchInput';
import { EmptyState } from '../components/common/EmptyState';
import { BadgeTone, StatusBadge } from '../components/common/StatusBadge';
import { ErrorBanner } from '../components/common/ErrorBanner';
import { useToast } from '../components/common/ToastContainer';
import { formatRelativeTime, parseUtcDate } from '../utils/projectFormatters';

const AGENT_VISUALS: Record<
  string,
  {
    step: number;
    shortTitle: string;
    whatItDoes: string;
    icon: React.ComponentType<{ className?: string }>;
    iconText: string;
    accentBar: string;
    shortTag: string;
  }
> = {
  monitoring_agent: {
    step: 1,
    shortTitle: 'Monitor',
    whatItDoes: 'Collects live CPU, memory, disk, and network status across all connected resources.',
    icon: Activity,
    iconText: 'text-emerald-600',
    accentBar: 'from-emerald-500 to-teal-500',
    shortTag: 'TELEMETRY',
  },
  anomaly_agent: {
    step: 2,
    shortTitle: 'Detect',
    whatItDoes: 'Scores metric time-series with Isolation Forest ML to flag real spikes or anomalies.',
    icon: Cpu,
    iconText: 'text-indigo-600',
    accentBar: 'from-indigo-500 to-blue-600',
    shortTag: 'ML ENGINE',
  },
  log_agent: {
    step: 3,
    shortTitle: 'Logs',
    whatItDoes: 'Scans local audit records and cloud event streams for errors or warnings.',
    icon: FileText,
    iconText: 'text-slate-700',
    accentBar: 'from-slate-600 to-slate-800',
    shortTag: 'LOGS',
  },
  security_agent: {
    step: 4,
    shortTitle: 'Security',
    whatItDoes: 'Reviews cloud security advisories and flags high-severity exposure events.',
    icon: Shield,
    iconText: 'text-blue-600',
    accentBar: 'from-blue-500 to-sky-500',
    shortTag: 'AUDIT',
  },
  root_cause_agent: {
    step: 5,
    shortTitle: 'Diagnose',
    whatItDoes: 'Correlates telemetry, ML scores, logs, and security signals into a root cause summary.',
    icon: Search,
    iconText: 'text-amber-600',
    accentBar: 'from-amber-500 to-orange-500',
    shortTag: 'OLLAMA RCA',
  },
  recommendation_agent: {
    step: 6,
    shortTitle: 'Advise',
    whatItDoes: 'Prepares actionable next steps and queues safe low-risk remediation proposals.',
    icon: Lightbulb,
    iconText: 'text-orange-600',
    accentBar: 'from-orange-500 to-amber-500',
    shortTag: 'ADVISORY',
  },
  remediation_agent: {
    step: 7,
    shortTitle: 'Safety Gate',
    whatItDoes: 'Enforces human-in-the-loop approval before any infrastructure action runs.',
    icon: Wrench,
    iconText: 'text-emerald-700',
    accentBar: 'from-emerald-600 to-green-500',
    shortTag: 'GATE',
  },
};

function formatStatusMeta(status: AgentStatusValue): {
  label: string;
  tone: BadgeTone;
  progress: number;
} {
  switch (status) {
    case 'running':
      return { label: 'Running', tone: 'info', progress: 60 };
    case 'waiting':
      return { label: 'Queued', tone: 'ai', progress: 35 };
    case 'completed':
      return { label: 'Done', tone: 'healthy', progress: 100 };
    case 'skipped':
      return { label: 'Checked', tone: 'healthy', progress: 100 };
    case 'failed':
      return { label: 'Failed', tone: 'critical', progress: 100 };
    case 'not_configured':
      return { label: 'Needs Setup', tone: 'warning', progress: 0 };
    default:
      return { label: 'Ready', tone: 'neutral', progress: 0 };
  }
}

function formatClockTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = parseUtcDate(iso);
  if (!d) return '—';
  return d.toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export const AIIntelligencePage: React.FC = () => {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { pushToast } = useToast();

  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'pipeline' | 'review'>('pipeline');
  const [workspaceTab, setWorkspaceTab] = useState<'agents' | 'queue' | 'activity'>('agents');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [agentStatusFilter, setAgentStatusFilter] = useState<'all' | 'active' | 'done' | 'standby'>('all');
  const [selectedReviewId, setSelectedReviewId] = useState<string | null>(null);
  const [reviewFilter, setReviewFilter] = useState<'all' | 'pending' | 'resolved'>('all');
  const [pipelineFilterAgent, setPipelineFilterAgent] = useState<string>('all');
  const [liveTimeline, setLiveTimeline] = useState<AgentExecutionRecord[]>([]);
  const [latestReport, setLatestReport] = useState<any>(null);
  const [isStreamingRun, setIsStreamingRun] = useState(false);
  const [runningAgentId, setRunningAgentId] = useState<string | null>(null);
  const [runError, setRunError] = useState<string | null>(null);

  const {
    data: agentsStatus,
    refetch: refetchAgentsStatus,
  } = useQuery({
    queryKey: ['ai-agents-status'],
    queryFn: () => api.getAgentsStatus(),
    refetchInterval: isStreamingRun || runningAgentId ? 2000 : 10000,
  });

  const { data: incidents } = useQuery({
    queryKey: ['ai-incidents'],
    queryFn: () => api.getIncidents(),
    refetchInterval: 10000,
  });

  const { data: remediations } = useQuery({
    queryKey: ['ai-remediations'],
    queryFn: () => api.getRemediationActions(),
    refetchInterval: 10000,
  });

  const runIndividualAgent = async (agentId: string, label?: string) => {
    if (isStreamingRun || runningAgentId) return;
    setRunError(null);
    setRunningAgentId(agentId);
    try {
      const res = await api.runSingleAgent(agentId, {
        query: `Manual single-agent diagnostic run (${label || agentId})`,
      });
      if (res?.execution) {
        setLiveTimeline((prev) =>
          prev.some((e) => e.agent_id === agentId)
            ? prev.map((e) => (e.agent_id === agentId ? { ...e, ...res.execution } : e))
            : [res.execution]
        );
      }
      setLatestReport({
        thread_id: res?.thread_id || agentId,
        resource_context: { resource_name: label || res?.agent_name || agentId },
        confidence: res?.finding?.confidence ?? res?.execution?.confidence ?? 0.9,
        root_cause:
          res?.root_cause_analysis ||
          res?.finding?.summary ||
          res?.execution?.summary ||
          `${label || agentId} executed manually.`,
        recommendations: res?.recommendations || [],
      });
      await queryClient.invalidateQueries({ queryKey: ['ai-agents-status'] });
      pushToast({
        tone: 'success',
        title: `${label || agentId} executed`,
        description: res?.execution?.summary || 'Single specialist agent completed cleanly.',
      });
    } catch (err: any) {
      const msg = err?.message || `Failed to run ${label || agentId}.`;
      setRunError(msg);
      pushToast({ tone: 'error', title: 'Agent run failed', description: msg });
    } finally {
      setRunningAgentId(null);
    }
  };

  const runLiveInvestigation = async () => {
    if (isStreamingRun || runningAgentId) return;
    setRunError(null);
    setIsStreamingRun(true);
    setLiveTimeline([]);

    await api.investigateAIStream(
      {
        query: 'Fleet-wide multi-agent telemetry diagnostics',
      },
      (evt) => {
        if (evt.event === 'run_started') {
          setLiveTimeline(
            (evt.agents || []).map((a: any) => ({
              agent_id: a.agent_id,
              agent_name: a.agent_name,
              label: a.label,
              status: 'waiting' as AgentStatusValue,
              started_at: null,
              completed_at: null,
              duration_ms: null,
              summary: null,
            }))
          );
        } else if (evt.event === 'agent_started') {
          setLiveTimeline((prev) =>
            prev.map((e) =>
              e.agent_id === evt.agent_id
                ? { ...e, status: 'running' as AgentStatusValue, started_at: evt.started_at }
                : e
            )
          );
          refetchAgentsStatus();
        } else if (evt.event === 'agent_completed' && evt.execution) {
          const rec: AgentExecutionRecord = evt.execution;
          setLiveTimeline((prev) =>
            prev.some((e) => e.agent_id === rec.agent_id)
              ? prev.map((e) => (e.agent_id === rec.agent_id ? { ...e, ...rec } : e))
              : [...prev, rec]
          );
          refetchAgentsStatus();
        } else if (evt.event === 'investigation_completed' && evt.result) {
          setIsStreamingRun(false);
          setLiveTimeline(evt.result.agent_executions || []);
          setLatestReport(evt.result.structured_report || null);
          queryClient.invalidateQueries({ queryKey: ['ai-agents-status'] });
          queryClient.invalidateQueries({ queryKey: ['ai-incidents'] });
          queryClient.invalidateQueries({ queryKey: ['ai-remediations'] });
          pushToast({
            tone: 'success',
            title: 'Investigation complete',
            description: 'Multi-agent telemetry synthesis and root-cause analysis finished.',
          });
        } else if (evt.event === 'error') {
          setIsStreamingRun(false);
          setRunError(evt.error || 'Agent execution failed.');
        }
      },
      async () => {
        try {
          const res = await api.investigateAI({
            query: 'Fleet-wide multi-agent telemetry diagnostics',
          });
          setLiveTimeline(res.agent_executions || []);
          setLatestReport(res.structured_report || null);
          queryClient.invalidateQueries({ queryKey: ['ai-agents-status'] });
          queryClient.invalidateQueries({ queryKey: ['ai-incidents'] });
          queryClient.invalidateQueries({ queryKey: ['ai-remediations'] });
        } catch (err: any) {
          setRunError(err?.message || 'Failed to invoke multi-agent pipeline.');
        } finally {
          setIsStreamingRun(false);
        }
      }
    );
  };

  const approveMutation = useMutation({
    mutationFn: (actionId: string) => api.approveRemediation(actionId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['ai-remediations'] });
      queryClient.invalidateQueries({ queryKey: ['ai-incidents'] });
      queryClient.invalidateQueries({ queryKey: ['ai-agents-status'] });
      pushToast({ tone: 'success', title: 'Remediation approved & executed' });
    },
  });

  const rejectMutation = useMutation({
    mutationFn: (actionId: string) => api.rejectRemediation(actionId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['ai-remediations'] });
      queryClient.invalidateQueries({ queryKey: ['ai-agents-status'] });
      pushToast({ tone: 'info', title: 'Remediation action rejected' });
    },
  });

  const agents = agentsStatus?.agents || [];
  const selectedAgent = agents.find((a) => a.agent_id === selectedAgentId);

  const effectiveTimeline = useMemo(() => {
    if (liveTimeline.length > 0) return liveTimeline;
    return agentsStatus?.latest_run_timeline || [];
  }, [liveTimeline, agentsStatus]);

  const recentActivity = agentsStatus?.recent_activity || [];
  const allRemediations: RemediationAction[] = remediations || [];
  const allIncidents: Incident[] = incidents || [];
  const pendingRemediations = allRemediations.filter((r) => r.status === 'pending_approval');

  const filteredAgents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return agents.filter((agent) => {
      const liveStep = liveTimeline.find((e) => e.agent_id === agent.agent_id);
      const st = (liveStep?.status || agent.status) as string;
      if (agentStatusFilter === 'active' && st !== 'running' && st !== 'waiting') return false;
      if (agentStatusFilter === 'done' && st !== 'completed' && st !== 'skipped') return false;
      if (agentStatusFilter === 'standby' && st !== 'idle' && st !== 'not_configured') return false;
      if (q) {
        const hay = `${agent.label} ${agent.role || ''} ${agent.agent_name} ${agent.summary || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [agents, liveTimeline, agentStatusFilter, searchQuery]);

  const pipeline = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const matchText = (txt?: string | null) => !q || (txt || '').toLowerCase().includes(q);
    const queued = allIncidents.filter(
      (i) => i.status === 'open' && i.ai_investigation_status === 'pending' && matchText(`${i.title} ${i.incident_number} ${i.provider}`)
    );
    const workingIncidents = allIncidents.filter(
      (i) => i.ai_investigation_status === 'running' && matchText(`${i.title} ${i.incident_number} ${i.provider}`)
    );
    const review = allIncidents.filter(
      (i) => i.status === 'investigating' && i.ai_investigation_status === 'completed' && matchText(`${i.title} ${i.incident_number} ${i.provider}`)
    );
    const needsYou = pendingRemediations.filter((r) => matchText(`${r.action_type} ${r.target}`));
    const doneIncidents = allIncidents.filter(
      (i) => (i.status === 'resolved' || i.status === 'closed') && matchText(`${i.title} ${i.incident_number} ${i.provider}`)
    );
    const doneRemediations = allRemediations.filter(
      (r) => (r.status === 'executed' || r.status === 'rejected') && matchText(`${r.action_type} ${r.target}`)
    );
    const activeRunSteps = isStreamingRun ? liveTimeline.filter((e) => e.status === 'running') : [];

    return {
      queued,
      workingIncidents,
      activeRunSteps,
      review,
      needsYou,
      doneIncidents,
      doneRemediations,
    };
  }, [allIncidents, allRemediations, pendingRemediations, isStreamingRun, liveTimeline, searchQuery]);

  const filteredReviewItems = useMemo(() => {
    if (reviewFilter === 'pending') return allRemediations.filter((r) => r.status === 'pending_approval');
    if (reviewFilter === 'resolved') return allRemediations.filter((r) => r.status !== 'pending_approval');
    return allRemediations;
  }, [allRemediations, reviewFilter]);

  const currentReviewItem =
    filteredReviewItems.find((r) => r.id === selectedReviewId) || filteredReviewItems[0] || null;

  // View 2: Agent Detail Drilldown (3-Column Workspace)
  if (selectedAgent) {
    const visual = AGENT_VISUALS[selectedAgent.agent_id] || {
      icon: Cpu,
      iconText: 'text-slate-700',
      accentBar: 'from-slate-600 to-slate-800',
      shortTag: 'AGENT',
    };
    const AgentIcon = visual.icon;
    const badge = formatStatusMeta(selectedAgent.status);
    const doneSteps = effectiveTimeline.filter((s) => s.status === 'completed').length;
    const totalSteps = effectiveTimeline.length;
    const progressPct = totalSteps > 0 ? Math.round((doneSteps / totalSteps) * 100) : badge.progress;

    return (
      <PageContainer>
        <PageHeader
          title={selectedAgent.label}
          description={selectedAgent.role || selectedAgent.agent_name}
          breadcrumbs={[
            { label: 'Your AI Team', onClick: () => setSelectedAgentId(null) },
            { label: selectedAgent.label },
          ]}
          actions={
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setSelectedAgentId(null)}
                className="cs-btn-secondary"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back to AI Team
              </button>
              <StatusBadge label={badge.label} tone={badge.tone} dot />
              <button
                type="button"
                onClick={() => runIndividualAgent(selectedAgent.agent_id, selectedAgent.label)}
                disabled={isStreamingRun || runningAgentId !== null}
                className="cs-btn-primary"
              >
                <Play className={`w-3.5 h-3.5 ${runningAgentId === selectedAgent.agent_id ? 'animate-spin' : ''}`} />
                {runningAgentId === selectedAgent.agent_id ? 'Running Agent...' : 'Run Agent Now'}
              </button>
            </div>
          }
        />

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-3 space-y-5">
            <div className="cs-card overflow-hidden">
              <div className={`h-1 w-full bg-gradient-to-r ${visual.accentBar}`} />
              <div className="p-5 space-y-5">
                <div className="text-center space-y-2.5">
                  <div className="w-12 h-12 mx-auto rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-center">
                    <AgentIcon className={`w-6 h-6 ${visual.iconText}`} />
                  </div>
                  <h3 className="text-sm font-bold text-slate-900">{selectedAgent.label}</h3>
                  <p className="text-xs text-slate-500 leading-relaxed">
                    {selectedAgent.role || selectedAgent.agent_name}
                  </p>
                </div>

                <div className="grid grid-cols-3 gap-2 text-center pt-3 border-t border-slate-100">
                  <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/80">
                    <span className="text-base font-bold text-slate-900 block">
                      {selectedAgent.tasks_today ?? 0}
                    </span>
                    <span className="text-[10px] text-slate-500 font-medium">Runs today</span>
                  </div>
                  <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/80">
                    <span className="text-base font-bold text-slate-900 block">
                      {selectedAgent.total_tasks ?? 0}
                    </span>
                    <span className="text-[10px] text-slate-500 font-medium">Recorded</span>
                  </div>
                  <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/80">
                    <span className="text-base font-bold text-slate-900 block">
                      {selectedAgent.confidence !== null && selectedAgent.confidence !== undefined
                        ? `${Math.round(selectedAgent.confidence * 100)}%`
                        : '—'}
                    </span>
                    <span className="text-[10px] text-slate-500 font-medium">Confidence</span>
                  </div>
                </div>

                {selectedAgent.tools && selectedAgent.tools.length > 0 && (
                  <div className="space-y-2 pt-3 border-t border-slate-100">
                    <span className="cs-label block">Connected Tools</span>
                    <div className="flex flex-wrap gap-1.5">
                      {selectedAgent.tools.map((t) => (
                        <span
                          key={t}
                          className="px-2.5 py-1 rounded-lg bg-slate-50 border border-slate-200 text-[11px] font-medium text-slate-700"
                        >
                          {t}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {selectedAgent.limits && selectedAgent.limits.length > 0 && (
                  <div className="space-y-2 pt-3 border-t border-slate-100">
                    <span className="cs-label block">Autonomy Guardrails</span>
                    <ul className="space-y-1.5 text-xs text-slate-600 list-disc pl-4">
                      {selectedAgent.limits.map((lim) => (
                        <li key={lim} className="text-[11px] leading-snug">
                          {lim}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </div>
          </div>

          <div className="lg:col-span-6 space-y-5">
            <div className="cs-card p-6 space-y-5">
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h4 className="cs-section-title">LangGraph Multi-Agent Execution</h4>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {selectedAgent.last_run_at
                        ? `Last executed at ${formatClockTime(selectedAgent.last_run_at)}${
                            selectedAgent.duration_ms ? ` (${selectedAgent.duration_ms}ms)` : ''
                          }`
                        : 'Awaiting next autonomous trigger or manual run'}
                    </p>
                  </div>
                  {totalSteps > 0 && (
                    <StatusBadge label={`${doneSteps} of ${totalSteps} steps`} tone="info" />
                  )}
                </div>

                <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-blue-600 rounded-full transition-all duration-500"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
              </div>

              {effectiveTimeline.length > 0 ? (
                <div className="space-y-3.5 pt-2">
                  {effectiveTimeline.map((step, idx) => (
                    <div key={step.agent_id || idx} className="flex items-start gap-3 text-xs">
                      {step.status === 'completed' ? (
                        <div className="w-5 h-5 rounded-full bg-emerald-600 text-white flex items-center justify-center shrink-0 mt-0.5">
                          <Check className="w-3 h-3" />
                        </div>
                      ) : step.status === 'running' ? (
                        <div className="w-5 h-5 rounded-full bg-blue-600 text-white flex items-center justify-center shrink-0 mt-0.5 animate-pulse">
                          <Loader2 className="w-3 h-3 animate-spin" />
                        </div>
                      ) : step.status === 'failed' ? (
                        <div className="w-5 h-5 rounded-full bg-rose-600 text-white flex items-center justify-center shrink-0 mt-0.5">
                          <XCircle className="w-3 h-3" />
                        </div>
                      ) : (
                        <div className="w-5 h-5 rounded-full bg-slate-100 text-slate-600 border border-slate-300 flex items-center justify-center shrink-0 mt-0.5 font-medium">
                          {idx + 1}
                        </div>
                      )}
                      <div className="flex-1 min-w-0">
                        <div className="font-semibold text-slate-900">{step.label || step.agent_name}</div>
                        <div className="text-[11px] text-slate-500 break-words">
                          {step.summary ||
                            (step.status === 'waiting' ? 'Queued in supervisor graph' : 'Evaluated')}
                        </div>
                      </div>
                      <span className="text-[10px] font-mono text-slate-400 shrink-0">
                        {step.duration_ms !== null && step.duration_ms !== undefined
                          ? `${step.duration_ms}ms`
                          : step.status}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="py-10 text-center rounded-xl bg-slate-50 border border-dashed border-slate-200 space-y-2">
                  <Sparkles className="w-6 h-6 text-slate-300 mx-auto" />
                  <p className="text-xs font-semibold text-slate-700">
                    No execution trace recorded in this session yet
                  </p>
                  <p className="text-[11px] text-slate-500">
                    Click Run Agent Now or wait for an autonomous alert/anomaly cycle.
                  </p>
                </div>
              )}

              {selectedAgent.summary && (
                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5 text-xs">
                  <div className="flex items-center justify-between text-slate-500 text-[11px]">
                    <span className="font-semibold text-slate-700">Latest Agent Output</span>
                    <span>{formatClockTime(selectedAgent.last_run_at)}</span>
                  </div>
                  <p className="text-slate-800 leading-relaxed font-mono text-[11px] bg-white p-3 rounded-lg border border-slate-200">
                    {selectedAgent.summary}
                  </p>
                </div>
              )}
            </div>
          </div>

          <div className="lg:col-span-3 space-y-4">
            <div className="cs-card p-5 space-y-4">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <h4 className="cs-section-title">Activity Stream</h4>
                <StatusBadge label="Live" tone="healthy" dot />
              </div>

              {recentActivity.length > 0 ? (
                <div className="space-y-3.5 max-h-[460px] overflow-y-auto pr-1">
                  {recentActivity.slice(0, 12).map((act, i) => (
                    <div key={i} className="flex items-start gap-2.5 text-xs">
                      <CheckCircle2
                        className={`w-4 h-4 shrink-0 mt-0.5 ${
                          act.status === 'failed' ? 'text-rose-500' : 'text-emerald-600'
                        }`}
                      />
                      <div className="flex-1 min-w-0">
                        <div className="font-semibold text-slate-900 text-[11px] truncate">
                          {act.agent_name}
                        </div>
                        <div className="text-slate-600 text-[11px] leading-snug break-words">
                          {act.summary}
                        </div>
                        <div className="text-[10px] text-slate-400 mt-0.5 font-mono">
                          {formatClockTime(act.timestamp)}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="py-8 text-center text-xs text-slate-400">
                  No recorded agent activity yet.
                </div>
              )}
            </div>
          </div>
        </div>
      </PageContainer>
    );
  }

  // View 3: Remediation Action Audit Queue
  if (activeTab === 'review') {
    return (
      <PageContainer>
        <PageHeader
          title="Remediation Action Log"
          description="Inspect autonomously executed fixes and pending remediation actions across connected infrastructure."
          breadcrumbs={[
            { label: 'Your AI Team', onClick: () => setActiveTab('pipeline') },
            { label: 'Action Log' },
          ]}
          actions={
            <button
              type="button"
              onClick={() => setActiveTab('pipeline')}
              className="cs-btn-secondary"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to AI Team
            </button>
          }
        />

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-4">
            <div className="cs-card p-5 space-y-4">
              <div>
                <h3 className="cs-section-title">Remediation Actions</h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {pendingRemediations.length} pending · {allRemediations.length} total recorded
                </p>
              </div>

              <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-100 text-xs font-medium text-slate-600">
                {(['all', 'pending', 'resolved'] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setReviewFilter(tab)}
                    className={`flex-1 h-7 rounded-lg capitalize transition ${
                      reviewFilter === tab
                        ? 'bg-white shadow-xs font-semibold text-slate-900'
                        : 'hover:text-slate-900'
                    }`}
                  >
                    {tab}
                  </button>
                ))}
              </div>

              {filteredReviewItems.length > 0 ? (
                <div className="space-y-2 max-h-[420px] overflow-y-auto pr-1">
                  {filteredReviewItems.map((item) => {
                    const isSelected = currentReviewItem?.id === item.id;
                    return (
                      <div
                        key={item.id}
                        onClick={() => setSelectedReviewId(item.id)}
                        className={`p-3.5 rounded-xl border transition cursor-pointer text-xs ${
                          isSelected
                            ? 'bg-amber-50/60 border-amber-300 shadow-xs'
                            : 'bg-white border-slate-200 hover:border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <div className="w-6 h-6 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0">
                              <Wrench className="w-3.5 h-3.5" />
                            </div>
                            <div className="min-w-0">
                              <div className="font-semibold text-slate-900 truncate">{item.action_type}</div>
                              <div className="text-[11px] text-slate-500 truncate">Target: {item.target}</div>
                            </div>
                          </div>
                          <StatusBadge
                            label={item.status.replace('_', ' ')}
                            tone={
                              item.status === 'pending_approval'
                                ? 'warning'
                                : item.status === 'executed'
                                ? 'healthy'
                                : 'neutral'
                            }
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="py-10 text-center text-xs text-slate-400">
                  No remediation actions recorded yet.
                </div>
              )}
            </div>
          </div>

          <div className="lg:col-span-8">
            {currentReviewItem ? (
              <div className="cs-card overflow-hidden">
                <div className="h-1 w-full bg-gradient-to-r from-emerald-500 to-teal-500" />
                <div className="p-6 space-y-5">
                  <div className="flex items-center justify-between gap-3 pb-4 border-b border-slate-100">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
                        <Wrench className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <h3 className="text-sm font-bold text-slate-900 truncate">
                          {currentReviewItem.action_type}
                        </h3>
                        <p className="text-xs text-slate-500 truncate">
                          Target: {currentReviewItem.target} · Created{' '}
                          {formatClockTime(currentReviewItem.created_at)}
                        </p>
                      </div>
                    </div>

                    <StatusBadge
                      label={currentReviewItem.status.replace('_', ' ')}
                      tone={
                        currentReviewItem.status === 'pending_approval'
                          ? 'warning'
                          : currentReviewItem.status === 'executed'
                          ? 'healthy'
                          : 'neutral'
                      }
                      dot
                    />
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 text-xs">
                    <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80">
                      <span className="cs-label block">Target Resource</span>
                      <span className="font-semibold text-slate-900 mt-0.5 block truncate">
                        {currentReviewItem.target}
                      </span>
                    </div>
                    <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80">
                      <span className="cs-label block">Risk Level</span>
                      <span className="font-semibold text-emerald-700 uppercase mt-0.5 block">
                        {currentReviewItem.risk_level}
                      </span>
                    </div>
                    <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80">
                      <span className="cs-label block">Executed By</span>
                      <span className="font-semibold text-slate-800 mt-0.5 block truncate">
                        {currentReviewItem.approved_by || 'Pending'}
                      </span>
                    </div>
                  </div>

                  {currentReviewItem.execution_output && (
                    <div className="space-y-1.5">
                      <span className="cs-label block">Execution Output</span>
                      <div className="p-3.5 rounded-xl bg-slate-900 text-slate-100 font-mono text-xs overflow-x-auto">
                        {currentReviewItem.execution_output}
                      </div>
                    </div>
                  )}

                  {currentReviewItem.status === 'pending_approval' && (
                    <div className="flex items-center justify-between gap-3 pt-4 border-t border-slate-100">
                      <button
                        type="button"
                        onClick={() => rejectMutation.mutate(currentReviewItem.id)}
                        disabled={rejectMutation.isPending}
                        className="cs-btn-secondary"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        Reject Action
                      </button>

                      <button
                        type="button"
                        onClick={() => approveMutation.mutate(currentReviewItem.id)}
                        disabled={approveMutation.isPending}
                        className="cs-btn-primary"
                      >
                        <Check className="w-3.5 h-3.5" />
                        Approve &amp; Execute
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="cs-card p-12 text-center space-y-3">
                <CheckCircle2 className="w-9 h-9 text-emerald-600 mx-auto" />
                <h3 className="text-sm font-bold text-slate-900">Action Log Clear</h3>
                <p className="text-xs text-slate-500 max-w-md mx-auto">
                  No remediation actions have been triggered yet.
                </p>
              </div>
            )}
          </div>
        </div>
      </PageContainer>
    );
  }

  // Default View: Visual 7-Stage Pipeline + Clear Workspace Tabs
  const activePipelineCount =
    pipeline.queued.length +
    pipeline.workingIncidents.length +
    pipeline.activeRunSteps.length +
    pipeline.review.length +
    pipeline.needsYou.length;
  const doneCount = pipeline.doneIncidents.length + pipeline.doneRemediations.length;
  const totalPipelineTasks = activePipelineCount + doneCount;
  const totalRunsToday = agents.reduce((acc, a) => acc + (a.tasks_today || 0), 0);

  const stageRows = agents.map((agent, idx) => {
    const visual = AGENT_VISUALS[agent.agent_id] || {
      step: idx + 1,
      shortTitle: agent.label,
      whatItDoes: agent.role || agent.agent_name,
      icon: Cpu,
      iconText: 'text-slate-700',
      accentBar: 'from-slate-500 to-slate-700',
      shortTag: 'AGENT',
    };
    const liveStep = liveTimeline.find((e) => e.agent_id === agent.agent_id);
    const effectiveStatus = (
      runningAgentId === agent.agent_id
        ? 'running'
        : liveStep?.status || agent.status
    ) as AgentStatusValue;
    const effectiveSummary = liveStep?.summary || agent.summary;
    const effectiveDuration = liveStep?.duration_ms ?? agent.duration_ms;
    const effectiveConfidence = liveStep?.confidence ?? agent.confidence;
    return {
      agent,
      visual,
      effectiveStatus,
      effectiveSummary,
      effectiveDuration,
      effectiveConfidence,
      badge: formatStatusMeta(effectiveStatus),
    };
  });

  const runningStages = stageRows.filter((s) => s.effectiveStatus === 'running');
  const completedStagesCount = stageRows.filter(
    (s) => s.effectiveStatus === 'completed' || s.effectiveStatus === 'skipped'
  ).length;
  const executedAgentsTodayCount = stageRows.filter((s) => (s.agent.tasks_today || 0) > 0).length;
  const pipelinePct =
    stageRows.length > 0 ? Math.round((completedStagesCount / stageRows.length) * 100) : 0;

  return (
    <PageContainer>
      <PageHeader
        title="Your AI Team"
        description="See which agents are running, what each stage is analyzing, and how far the investigation pipeline has progressed."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveTab('review')}
              className="cs-btn-secondary"
            >
              <Wrench className="w-3.5 h-3.5" />
              Action Log ({allRemediations.length})
            </button>
            <button
              type="button"
              onClick={runLiveInvestigation}
              disabled={isStreamingRun || runningAgentId !== null}
              className="cs-btn-primary"
            >
              <Play className={`w-3.5 h-3.5 ${isStreamingRun ? 'animate-spin' : ''}`} />
              {isStreamingRun ? 'Running Pipeline...' : 'Run Full Pipeline'}
            </button>
          </div>
        }
      />

      {runError && (
        <ErrorBanner
          title="Agent pipeline error"
          message={runError}
          onRetry={() => runLiveInvestigation()}
        />
      )}

      {/* 4 Clear Operational KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <MetricCard
          label="Pipeline Progress"
          value={
            runningStages.length > 0
              ? `${completedStagesCount} / ${stageRows.length} running`
              : `${completedStagesCount} / ${stageRows.length} stages`
          }
          tone={runningStages.length > 0 ? 'info' : completedStagesCount > 0 ? 'healthy' : 'default'}
          subtext={
            runningStages.length > 0
              ? `Active: ${runningStages[0].agent.label}`
              : completedStagesCount === stageRows.length && stageRows.length > 0
              ? 'All 7 stages completed'
              : 'Ready to run full pipeline'
          }
          icon={<Sparkles className="w-4 h-4 text-blue-600" />}
        />
        <MetricCard
          label="Agent Executions Today"
          value={totalRunsToday}
          tone="healthy"
          subtext={`${executedAgentsTodayCount} of ${stageRows.length} agents ran today`}
          icon={<Activity className="w-4 h-4 text-emerald-500" />}
        />
        <MetricCard
          label="Monitored Fleet Scope"
          value={`${agentsStatus?.total_resources ?? 0} resources`}
          subtext={`Across ${agentsStatus?.total_connections ?? 0} cloud connection(s)`}
          icon={<Bot className="w-4 h-4 text-slate-500" />}
        />
        <MetricCard
          label="Approvals & Queue"
          value={activePipelineCount}
          tone={pendingRemediations.length > 0 ? 'warning' : 'default'}
          subtext={`${pendingRemediations.length} awaiting approval · ${doneCount} done`}
          onClick={() => setWorkspaceTab('queue')}
          icon={<Layers className="w-4 h-4 text-violet-600" />}
        />
      </div>

      {/* Interactive 7-Stage Visual Pipeline Flow */}
      <div className="cs-card overflow-hidden">
        <div className="p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="cs-section-title">7-Stage Agent Pipeline</h2>
                <StatusBadge
                  label={
                    runningStages.length > 0
                      ? `Running: ${runningStages[0].agent.label}`
                      : completedStagesCount === stageRows.length && stageRows.length > 0
                      ? 'Pipeline Complete'
                      : completedStagesCount > 0
                      ? `${completedStagesCount} Completed`
                      : 'Ready'
                  }
                  tone={
                    runningStages.length > 0
                      ? 'info'
                      : completedStagesCount > 0
                      ? 'healthy'
                      : 'neutral'
                  }
                  dot
                  pulse={runningStages.length > 0}
                />
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Each stage runs in sequence and feeds verified findings to the next. Click any stage to inspect its trace, or run an individual step.
              </p>
            </div>

            <div className="flex items-center gap-3 text-xs">
              <span className="font-mono font-semibold text-slate-700">{pipelinePct}%</span>
              <div className="w-36 h-2 bg-slate-100 rounded-full overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-500 ${
                    runningStages.length > 0 ? 'bg-blue-600' : 'bg-emerald-600'
                  }`}
                  style={{ width: `${pipelinePct}%` }}
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-2.5">
            {stageRows.map((row, idx) => {
              const Icon = row.visual.icon;
              const isRunning = row.effectiveStatus === 'running';
              const isDone =
                row.effectiveStatus === 'completed' || row.effectiveStatus === 'skipped';
              const isQueued = row.effectiveStatus === 'waiting';
              const isFailed = row.effectiveStatus === 'failed';

              return (
                <div key={row.agent.agent_id} className="relative flex items-stretch">
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => setSelectedAgentId(row.agent.agent_id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedAgentId(row.agent.agent_id);
                      }
                    }}
                    className={`w-full rounded-xl border p-3 flex flex-col justify-between gap-2.5 text-left transition-all cursor-pointer ${
                      isRunning
                        ? 'bg-blue-50/70 border-blue-400 ring-2 ring-blue-100 shadow-sm'
                        : isDone
                        ? 'bg-emerald-50/40 border-emerald-200 hover:border-emerald-300'
                        : isFailed
                        ? 'bg-rose-50/50 border-rose-200 hover:border-rose-300'
                        : isQueued
                        ? 'bg-violet-50/50 border-violet-200'
                        : 'bg-slate-50/70 border-slate-200 hover:border-slate-300 hover:bg-white'
                    }`}
                  >
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-1.5">
                        <span
                          className={`inline-flex items-center justify-center w-5 h-5 rounded-md text-[10px] font-bold ${
                            isRunning
                              ? 'bg-blue-600 text-white'
                              : isDone
                              ? 'bg-emerald-600 text-white'
                              : 'bg-slate-200 text-slate-700'
                          }`}
                        >
                          {row.visual.step}
                        </span>
                        <StatusBadge
                          label={row.badge.label}
                          tone={row.badge.tone}
                          dot={isRunning || isDone}
                          pulse={isRunning}
                        />
                      </div>

                      <div className="flex items-center gap-1.5 min-w-0">
                        <Icon className={`w-4 h-4 shrink-0 ${row.visual.iconText}`} />
                        <span className="text-xs font-bold text-slate-900 truncate">
                          {row.visual.shortTitle}
                        </span>
                      </div>

                      <p className="text-[11px] text-slate-600 leading-snug line-clamp-2 min-h-[2rem]">
                        {isRunning
                          ? 'Executing right now...'
                          : row.effectiveSummary || row.visual.whatItDoes}
                      </p>
                    </div>

                    <div className="pt-2 border-t border-slate-200/70 flex items-center justify-between gap-1 text-[10px] text-slate-500">
                      <span className="font-mono">
                        {row.effectiveDuration !== null && row.effectiveDuration !== undefined
                          ? `${row.effectiveDuration}ms`
                          : `${row.agent.tasks_today ?? 0} today`}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          runIndividualAgent(row.agent.agent_id, row.agent.label);
                        }}
                        disabled={isStreamingRun || runningAgentId !== null}
                        className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-md bg-white border border-slate-200 hover:border-slate-300 text-[10px] font-semibold text-slate-700 disabled:opacity-50"
                      >
                        <Play className="w-2.5 h-2.5 text-blue-600" />
                        Run
                      </button>
                    </div>
                  </div>

                  {idx < stageRows.length - 1 && (
                    <ChevronRight className="hidden lg:block w-3.5 h-3.5 text-slate-300 shrink-0 self-center -mx-1 z-10" />
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {latestReport && (
        <div className="cs-card overflow-hidden">
          <div className="h-1 w-full bg-gradient-to-r from-violet-500 to-blue-600" />
          <div className="p-5 space-y-3">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-2 min-w-0">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <h3 className="cs-section-title truncate">
                  Latest Investigation Result · {latestReport.resource_context?.resource_name || 'Fleet'}
                </h3>
                <StatusBadge label={latestReport.thread_id || 'thread'} tone="neutral" />
              </div>
              <StatusBadge
                label={`Confidence: ${Math.round((latestReport.confidence || 0) * 100)}%`}
                tone="ai"
              />
            </div>
            <p className="text-xs text-slate-700 whitespace-pre-line leading-relaxed bg-slate-50 p-3.5 rounded-xl border border-slate-200/80">
              {latestReport.root_cause}
            </p>
            {latestReport.recommendations && latestReport.recommendations.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {latestReport.recommendations.map((rec: string, i: number) => (
                  <StatusBadge key={i} label={rec} tone="neutral" />
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Workspace Switcher Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { id: 'agents', label: `Agent Details & Findings (${agents.length})` },
            { id: 'queue', label: `Approvals & Task Queue (${activePipelineCount})` },
            { id: 'activity', label: `Activity Feed (${recentActivity.length})` },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setWorkspaceTab(tab.id as any)}
              className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors ${
                workspaceTab === tab.id
                  ? 'bg-slate-900 text-white shadow-xs'
                  : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {workspaceTab === 'agents' && (
        <>
          <FilterBar
            secondary={
              <>
                <span className="cs-label mr-1">Filter:</span>
                {[
                  { id: 'all', label: `All Agents (${agents.length})` },
                  { id: 'active', label: 'Running' },
                  { id: 'done', label: 'Done' },
                  { id: 'standby', label: 'Ready' },
                ].map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setAgentStatusFilter(item.id as any)}
                    className={`px-3 py-1 rounded-full text-xs font-semibold transition-colors ${
                      agentStatusFilter === item.id
                        ? 'bg-slate-900 text-white'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </>
            }
          >
            <SearchInput
              value={searchQuery}
              onChange={setSearchQuery}
              placeholder="Search agents by name, role, or finding..."
              className="w-full md:max-w-md"
            />
          </FilterBar>

          {filteredAgents.length > 0 ? (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {filteredAgents.map((agent) => {
                const visual = AGENT_VISUALS[agent.agent_id] || {
                  step: 0,
                  shortTitle: agent.label,
                  whatItDoes: agent.role || agent.agent_name,
                  icon: Cpu,
                  iconText: 'text-slate-700',
                  accentBar: 'from-slate-500 to-slate-700',
                  shortTag: 'AGENT',
                };
                const AgentIcon = visual.icon;
                const liveStep = liveTimeline.find((e) => e.agent_id === agent.agent_id);
                const effectiveStatus = (
                  runningAgentId === agent.agent_id
                    ? 'running'
                    : liveStep?.status || agent.status
                ) as AgentStatusValue;
                const badge = formatStatusMeta(effectiveStatus);
                const summaryText = liveStep?.summary || agent.summary;
                const durationMs = liveStep?.duration_ms ?? agent.duration_ms;

                return (
                  <div
                    key={agent.agent_id}
                    role="button"
                    tabIndex={0}
                    onClick={() => setSelectedAgentId(agent.agent_id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedAgentId(agent.agent_id);
                      }
                    }}
                    className="group cs-card-interactive overflow-hidden cursor-pointer flex flex-col justify-between"
                  >
                    <div>
                      <div className={`h-1 w-full bg-gradient-to-r ${visual.accentBar}`} />

                      <div className="p-5 space-y-3.5">
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex items-start gap-3 min-w-0">
                            <div className="w-10 h-10 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-center shrink-0">
                              <AgentIcon className={`w-5 h-5 ${visual.iconText}`} />
                            </div>
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                {visual.step > 0 && (
                                  <span className="text-[10px] font-bold text-slate-400">
                                    #{visual.step}
                                  </span>
                                )}
                                <h3 className="text-sm font-bold text-slate-900 group-hover:text-blue-700 transition-colors truncate">
                                  {agent.label}
                                </h3>
                              </div>
                              <p className="text-xs text-slate-500 mt-0.5 line-clamp-2">
                                {visual.whatItDoes}
                              </p>
                            </div>
                          </div>

                          <span className="shrink-0 inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider border bg-slate-50 text-slate-700 border-slate-200">
                            {visual.shortTag}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <StatusBadge
                            label={badge.label}
                            tone={badge.tone}
                            dot
                            pulse={effectiveStatus === 'running'}
                          />
                          {agent.confidence !== null && agent.confidence !== undefined && (
                            <StatusBadge
                              label={`${Math.round(agent.confidence * 100)}% Confidence`}
                              tone="neutral"
                            />
                          )}
                          {durationMs !== null && durationMs !== undefined && (
                            <StatusBadge label={`${durationMs}ms`} tone="neutral" />
                          )}
                        </div>

                        <div className="grid grid-cols-3 gap-2 bg-slate-50 border border-slate-100 rounded-xl p-3 text-xs">
                          <div className="min-w-0">
                            <span className="text-[10px] text-slate-400 flex items-center gap-1">
                              <Hash className="w-3 h-3" /> Today
                            </span>
                            <p className="font-semibold text-slate-800 mt-0.5">
                              {agent.tasks_today ?? 0} run(s)
                            </p>
                          </div>
                          <div className="min-w-0">
                            <span className="text-[10px] text-slate-400 block">Recorded</span>
                            <p className="font-semibold text-slate-800 mt-0.5">
                              {agent.total_tasks ?? 0} total
                            </p>
                          </div>
                          <div className="min-w-0">
                            <span className="text-[10px] text-slate-400 flex items-center gap-1">
                              <Clock className="w-3 h-3" /> Last Run
                            </span>
                            <p
                              className="font-mono font-medium text-slate-700 truncate mt-0.5"
                              title={formatClockTime(agent.last_run_at)}
                            >
                              {agent.last_run_at ? formatRelativeTime(agent.last_run_at) : 'Not run'}
                            </p>
                          </div>
                          <div className="col-span-3 min-w-0 pt-2 border-t border-slate-200/70">
                            <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 block">
                              Latest Output
                            </span>
                            <p className="text-slate-700 mt-0.5 text-[11px] leading-relaxed line-clamp-2">
                              {summaryText || 'Not executed yet — run this agent or Run Full Pipeline to inspect live output.'}
                            </p>
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="px-5 py-2.5 bg-slate-50/80 border-t border-slate-100 flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          runIndividualAgent(agent.agent_id, agent.label);
                        }}
                        disabled={isStreamingRun || runningAgentId !== null}
                        className="inline-flex items-center gap-1.5 px-2.5 h-7 rounded-lg bg-white border border-slate-200 hover:border-slate-300 hover:bg-slate-100 text-[11px] font-semibold text-slate-800 transition-colors disabled:opacity-50"
                      >
                        <Play className={`w-3 h-3 text-blue-600 ${runningAgentId === agent.agent_id ? 'animate-spin' : ''}`} />
                        {runningAgentId === agent.agent_id ? 'Running...' : 'Run Agent'}
                      </button>

                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-900 group-hover:text-blue-700">
                        Inspect Trace
                        <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" />
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <EmptyState
              icon={<Bot className="w-6 h-6" />}
              title="No matching specialist agents"
              description="Try clearing the search query or switching the agent status filter."
              action={
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setAgentStatusFilter('all');
                  }}
                  className="cs-btn-secondary"
                >
                  Reset Filters
                </button>
              }
            />
          )}
        </>
      )}

      {workspaceTab === 'queue' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="cs-section-title">Approvals &amp; Incident Pipeline</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Autonomous incident triage and human-in-the-loop remediation stages ({totalPipelineTasks} total task(s)).
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {(['all', 'incidents', 'remediations'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setPipelineFilterAgent(tab)}
                  className={`px-3 py-1.5 rounded-full text-xs font-semibold capitalize transition-colors ${
                    pipelineFilterAgent === tab
                      ? 'bg-slate-900 text-white shadow-xs'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {tab === 'all' ? 'All Tasks' : tab}
                </button>
              ))}
            </div>
          </div>

        <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-5 gap-4">
          {/* 1. Queued */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between px-1">
              <span className="text-xs font-semibold text-slate-700">Queued</span>
              <StatusBadge
                label={String(pipelineFilterAgent === 'remediations' ? 0 : pipeline.queued.length)}
                tone="neutral"
              />
            </div>
            <div className="space-y-2">
              {pipelineFilterAgent !== 'remediations' &&
                pipeline.queued.map((inc) => (
                  <div
                    key={inc.id}
                    onClick={() => navigate('/incidents')}
                    className="cs-card-interactive overflow-hidden cursor-pointer"
                  >
                    <div className="h-1 w-full bg-slate-300" />
                    <div className="p-3.5 space-y-2">
                      <div className="text-xs font-semibold text-slate-900">{inc.title}</div>
                      <div className="flex items-center justify-between text-[11px] text-slate-500">
                        <StatusBadge label={inc.provider.toUpperCase()} tone="neutral" />
                        <span className="font-mono">{inc.incident_number}</span>
                      </div>
                    </div>
                  </div>
                ))}
              {(pipelineFilterAgent === 'remediations' || pipeline.queued.length === 0) && (
                <div className="p-4 rounded-xl border border-dashed border-slate-200 bg-white text-center text-[11px] text-slate-400">
                  No queued tasks
                </div>
              )}
            </div>
          </div>

          {/* 2. Working */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between px-1">
              <span className="text-xs font-semibold text-blue-700">Working</span>
              <StatusBadge
                label={String(pipeline.workingIncidents.length + pipeline.activeRunSteps.length)}
                tone="info"
              />
            </div>
            <div className="space-y-2">
              {pipeline.activeRunSteps.map((step) => (
                <div key={step.agent_id} className="cs-card overflow-hidden">
                  <div className="h-1 w-full bg-blue-600" />
                  <div className="p-3.5 space-y-2">
                    <div className="text-xs font-semibold text-slate-900">
                      Executing {step.label || step.agent_name}
                    </div>
                    <div className="flex items-center justify-between text-[11px]">
                      <StatusBadge label="LangGraph" tone="info" pulse />
                      <span className="text-blue-600 font-semibold">Running</span>
                    </div>
                  </div>
                </div>
              ))}
              {pipelineFilterAgent !== 'remediations' &&
                pipeline.workingIncidents.map((inc) => (
                  <div
                    key={inc.id}
                    onClick={() => navigate('/incidents')}
                    className="cs-card-interactive overflow-hidden cursor-pointer"
                  >
                    <div className="h-1 w-full bg-blue-600" />
                    <div className="p-3.5 space-y-2">
                      <div className="text-xs font-semibold text-slate-900">{inc.title}</div>
                      <div className="text-[11px] font-mono text-blue-600 font-medium">{inc.incident_number}</div>
                    </div>
                  </div>
                ))}
              {pipeline.workingIncidents.length === 0 && pipeline.activeRunSteps.length === 0 && (
                <div className="p-4 rounded-xl border border-dashed border-slate-200 bg-white text-center text-[11px] text-slate-400">
                  No active executions
                </div>
              )}
            </div>
          </div>

          {/* 3. Review */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between px-1">
              <span className="text-xs font-semibold text-amber-700">Review</span>
              <StatusBadge
                label={String(pipelineFilterAgent === 'remediations' ? 0 : pipeline.review.length)}
                tone="warning"
              />
            </div>
            <div className="space-y-2">
              {pipelineFilterAgent !== 'remediations' &&
                pipeline.review.map((inc) => (
                  <div
                    key={inc.id}
                    onClick={() => navigate('/incidents')}
                    className="cs-card-interactive overflow-hidden cursor-pointer"
                  >
                    <div className="h-1 w-full bg-amber-500" />
                    <div className="p-3.5 space-y-2">
                      <div className="text-xs font-semibold text-slate-900">{inc.title}</div>
                      <div className="flex items-center justify-between text-[11px] text-slate-500">
                        <StatusBadge label="RCA Ready" tone="warning" />
                        <span className="font-mono">{inc.incident_number}</span>
                      </div>
                    </div>
                  </div>
                ))}
              {(pipelineFilterAgent === 'remediations' || pipeline.review.length === 0) && (
                <div className="p-4 rounded-xl border border-dashed border-slate-200 bg-white text-center text-[11px] text-slate-400">
                  No RCA awaiting review
                </div>
              )}
            </div>
          </div>

          {/* 4. Needs You */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between px-1">
              <span className="text-xs font-semibold text-violet-700">Needs You</span>
              <StatusBadge
                label={String(pipelineFilterAgent === 'incidents' ? 0 : pipeline.needsYou.length)}
                tone="ai"
              />
            </div>
            <div className="space-y-2">
              {pipelineFilterAgent !== 'incidents' &&
                pipeline.needsYou.map((act) => (
                  <div key={act.id} className="cs-card overflow-hidden">
                    <div className="h-1 w-full bg-violet-600" />
                    <div className="p-3.5 space-y-3">
                      <div>
                        <div className="text-xs font-bold text-slate-900">{act.action_type}</div>
                        <div className="text-[11px] text-violet-700 font-medium mt-0.5 truncate">
                          Target: {act.target}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => approveMutation.mutate(act.id)}
                          disabled={approveMutation.isPending}
                          className="cs-btn-primary !h-7 flex-1 !text-[11px]"
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedReviewId(act.id);
                            setActiveTab('review');
                          }}
                          className="cs-btn-secondary !h-7 flex-1 !text-[11px]"
                        >
                          Review
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              {(pipelineFilterAgent === 'incidents' || pipeline.needsYou.length === 0) && (
                <div className="p-4 rounded-xl border border-dashed border-slate-200 bg-white text-center text-[11px] text-slate-400">
                  No pending approvals
                </div>
              )}
            </div>
          </div>

          {/* 5. Done */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between px-1">
              <span className="text-xs font-semibold text-emerald-700">Done</span>
              <StatusBadge label={String(doneCount)} tone="healthy" />
            </div>
            <div className="space-y-2">
              {pipeline.doneIncidents.map((inc) => (
                <div key={inc.id} className="cs-card overflow-hidden">
                  <div className="h-1 w-full bg-emerald-500" />
                  <div className="p-3.5 space-y-2">
                    <div className="text-xs font-semibold text-slate-900">{inc.title}</div>
                    <div className="flex items-center justify-between text-[11px] text-slate-500">
                      <StatusBadge label={inc.incident_number} tone="healthy" />
                      <span className="text-emerald-700 font-medium flex items-center gap-0.5">
                        <Check className="w-3 h-3" />
                        {inc.status}
                      </span>
                    </div>
                  </div>
                </div>
              ))}
              {pipeline.doneRemediations.map((act) => (
                <div key={act.id} className="cs-card overflow-hidden">
                  <div className="h-1 w-full bg-emerald-500" />
                  <div className="p-3.5 space-y-2">
                    <div className="text-xs font-semibold text-slate-900">
                      {act.action_type} ({act.target})
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-slate-500">
                      <StatusBadge
                        label={act.approved_by === 'autonomous_ai_agent' ? 'Autonomous AI' : 'Operator'}
                        tone="healthy"
                      />
                      <span className="text-emerald-700 font-medium flex items-center gap-0.5">
                        <Check className="w-3 h-3" />
                        {act.status}
                      </span>
                    </div>
                  </div>
                </div>
              ))}
              {doneCount === 0 && (
                <div className="p-4 rounded-xl border border-dashed border-slate-200 bg-white text-center text-[11px] text-slate-400">
                  No resolved items yet
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
      )}

      {workspaceTab === 'activity' && (
        <div className="cs-card p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div>
              <h3 className="cs-section-title">Agent Activity Feed</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Real-time log of agent executions and findings across the current session and audit history.
              </p>
            </div>
            <StatusBadge label={`${recentActivity.length} events`} tone="info" />
          </div>

          {recentActivity.length > 0 ? (
            <div className="divide-y divide-slate-100">
              {recentActivity.map((act, idx) => (
                <div key={idx} className="py-3 flex items-start justify-between gap-4 text-xs">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <CheckCircle2
                      className={`w-4 h-4 shrink-0 mt-0.5 ${
                        act.status === 'failed' ? 'text-rose-500' : 'text-emerald-600'
                      }`}
                    />
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900">{act.agent_name}</div>
                      <p className="text-slate-600 mt-0.5 break-words">{act.summary}</p>
                    </div>
                  </div>
                  <span
                    className="font-mono text-[11px] text-slate-400 shrink-0"
                    title={formatClockTime(act.timestamp)}
                  >
                    {act.timestamp ? formatRelativeTime(act.timestamp) : '—'}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <div className="py-10 text-center text-xs text-slate-400">
              No agent runs recorded yet. Click <strong>Run Full Pipeline</strong> or run any stage above.
            </div>
          )}
        </div>
      )}
    </PageContainer>
  );
};
