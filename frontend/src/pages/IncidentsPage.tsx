import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Clock,
  Hash,
  Layers,
  RefreshCw,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import { api } from '../services/api';
import { Incident } from '../types';
import { ProviderLogo } from '../components/ProviderLogos';
import { PageContainer } from '../components/layout/PageContainer';
import { PageHeader } from '../components/layout/PageHeader';
import { MetricCard } from '../components/common/MetricCard';
import { FilterBar } from '../components/common/FilterBar';
import { SearchInput } from '../components/common/SearchInput';
import { StatusBadge, inferStatusTone } from '../components/common/StatusBadge';
import { EmptyState } from '../components/common/EmptyState';
import { LoadingState } from '../components/common/LoadingState';
import { useToast } from '../components/common/ToastContainer';
import { formatRelativeTime, getProviderStyle } from '../utils/projectFormatters';

export const IncidentsPage: React.FC = () => {
  const queryClient = useQueryClient();
  const { pushToast } = useToast();
  const [selectedIncident, setSelectedIncident] = useState<Incident | null>(null);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [severityFilter, setSeverityFilter] = useState<string>('all');
  const [providerFilter, setProviderFilter] = useState<string>('all');

  const {
    data: incidents,
    isLoading,
    isFetching,
    refetch,
  } = useQuery({
    queryKey: ['incidents-list'],
    queryFn: () => api.getIncidents(),
    refetchInterval: 10000,
  });

  const { data: remediations } = useQuery({
    queryKey: ['remediation-actions'],
    queryFn: () => api.getRemediationActions(),
    refetchInterval: 10000,
  });

  const investigateMutation = useMutation({
    mutationFn: (id: string) => api.investigateIncident(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['incidents-list'] });
      queryClient.invalidateQueries({ queryKey: ['remediation-actions'] });
      pushToast({
        tone: 'success',
        title: 'AI Investigation completed',
        description: 'LangGraph multi-agent triage and root-cause analysis updated.',
      });
    },
    onError: (err: any) => {
      pushToast({
        tone: 'error',
        title: 'Investigation failed',
        description: err?.message || 'Unable to trigger AI investigation.',
      });
    },
  });

  const approveMutation = useMutation({
    mutationFn: (actionId: string) => api.approveRemediation(actionId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['remediation-actions'] });
      queryClient.invalidateQueries({ queryKey: ['incidents-list'] });
      pushToast({ tone: 'success', title: 'Remediation approved & executed' });
    },
  });

  const rejectMutation = useMutation({
    mutationFn: (actionId: string) => api.rejectRemediation(actionId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['remediation-actions'] });
      pushToast({ tone: 'info', title: 'Remediation rejected' });
    },
  });

  const availableProviders = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const inc of incidents || []) {
      const p = (inc.provider || 'other').toLowerCase();
      counts[p] = (counts[p] || 0) + 1;
    }
    return Object.entries(counts).sort((a, b) => a[0].localeCompare(b[0]));
  }, [incidents]);

  const filteredIncidents = useMemo(() => {
    const needle = searchQuery.trim().toLowerCase();
    return (incidents || []).filter((inc) => {
      if (severityFilter !== 'all' && inc.severity.toLowerCase() !== severityFilter) return false;
      if (providerFilter !== 'all' && inc.provider.toLowerCase() !== providerFilter) return false;
      if (needle) {
        const hay = `${inc.incident_number} ${inc.title} ${inc.description} ${inc.provider} ${inc.resource_id || ''}`.toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });
  }, [incidents, severityFilter, providerFilter, searchQuery]);

  const counts = {
    total: incidents?.length || 0,
    critical: (incidents || []).filter((i) => i.severity === 'critical').length,
    high: (incidents || []).filter((i) => i.severity === 'high').length,
    resolved: (incidents || []).filter((i) => i.status === 'resolved' || i.status === 'closed').length,
  };

  const activeIncident =
    (incidents || []).find((i) => i.id === selectedIncident?.id) ||
    filteredIncidents[0] ||
    null;

  return (
    <PageContainer>
      <PageHeader
        title="Task Pipeline"
        description="Inspect detected infrastructure tasks, autonomous LangGraph root-cause reports, and remediation outcomes."
        actions={
          <button
            type="button"
            onClick={() => refetch()}
            disabled={isFetching}
            className="cs-btn-secondary"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isFetching ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        }
      />

      {/* 4 Summary Metric Cards (matching Projects Explorer) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <MetricCard
          label="Tracked Tasks"
          value={counts.total}
          subtext="Detected anomalies & alerts"
          icon={<Layers className="w-4 h-4 text-slate-400" />}
        />
        <MetricCard
          label="Critical Severity"
          value={counts.critical}
          tone={counts.critical > 0 ? 'critical' : 'default'}
          subtext="Immediate triage priority"
          icon={<ShieldAlert className={`w-4 h-4 ${counts.critical > 0 ? 'text-rose-500' : 'text-slate-300'}`} />}
        />
        <MetricCard
          label="High Severity"
          value={counts.high}
          tone={counts.high > 0 ? 'warning' : 'default'}
          subtext="Telemetry threshold breaches"
          icon={<AlertTriangle className={`w-4 h-4 ${counts.high > 0 ? 'text-amber-500' : 'text-slate-300'}`} />}
        />
        <MetricCard
          label="Resolved Tasks"
          value={counts.resolved}
          tone="healthy"
          subtext="Closed by AI or operator"
          icon={<CheckCircle2 className="w-4 h-4 text-emerald-600" />}
        />
      </div>

      {/* FilterBar matching Projects Explorer */}
      <FilterBar
        secondary={
          availableProviders.length > 0 ? (
            <>
              <span className="cs-label mr-1">Provider:</span>
              <button
                type="button"
                onClick={() => setProviderFilter('all')}
                className={`px-3 py-1 rounded-full text-xs font-semibold transition-colors ${
                  providerFilter === 'all'
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                All ({incidents?.length || 0})
              </button>
              {availableProviders.map(([prov, count]) => (
                <button
                  key={prov}
                  type="button"
                  onClick={() => setProviderFilter(prov)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold transition-colors ${
                    providerFilter === prov
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  <ProviderLogo provider={prov} size={13} />
                  <span className="uppercase">{prov}</span>
                  <span className="opacity-70">({count})</span>
                </button>
              ))}
            </>
          ) : undefined
        }
      >
        <SearchInput
          value={searchQuery}
          onChange={setSearchQuery}
          placeholder="Search tasks by number, title, resource, or provider..."
          className="w-full md:max-w-md"
        />

        <div className="flex flex-wrap items-center gap-1.5">
          {(['all', 'critical', 'high', 'medium', 'low'] as const).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setSeverityFilter(s)}
              className={`px-3 py-1.5 rounded-full text-xs font-semibold capitalize transition-colors ${
                severityFilter === s
                  ? 'bg-slate-900 text-white shadow-xs'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {s === 'all' ? 'All Severities' : s}
            </button>
          ))}
        </div>
      </FilterBar>

      {isLoading ? (
        <LoadingState variant="cards" count={3} />
      ) : filteredIncidents.length === 0 ? (
        <EmptyState
          icon={<CheckCircle2 className="w-6 h-6 text-emerald-500" />}
          title="No active or matching tasks in pipeline"
          description="All monitored cloud platforms are operating cleanly within configured thresholds and baseline anomalies."
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Task Cards Grid (matching ProjectCard aesthetic) */}
          <div className="lg:col-span-7 grid grid-cols-1 md:grid-cols-2 gap-4 content-start">
            {filteredIncidents.map((inc) => {
              const provStyle = getProviderStyle(inc.provider);
              const isSelected = activeIncident?.id === inc.id;
              return (
                <div
                  key={inc.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => setSelectedIncident(inc)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setSelectedIncident(inc);
                    }
                  }}
                  className={`group cs-card-interactive overflow-hidden cursor-pointer flex flex-col justify-between ${
                    isSelected ? 'ring-1 ring-slate-900 border-slate-900' : ''
                  }`}
                >
                  <div>
                    <div className={`h-1 w-full bg-gradient-to-r ${provStyle.accentBar}`} />

                    <div className="p-4 space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-start gap-2.5 min-w-0">
                          <div className="w-9 h-9 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-center shrink-0">
                            <ProviderLogo provider={inc.provider} size={18} />
                          </div>
                          <div className="min-w-0">
                            <h3 className="text-xs font-bold text-slate-900 truncate group-hover:text-blue-700 transition-colors">
                              {inc.title}
                            </h3>
                            <p className="text-[11px] font-mono text-slate-500 mt-0.5">
                              {inc.incident_number}
                            </p>
                          </div>
                        </div>

                        <span
                          className={`shrink-0 inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider border ${provStyle.badgeBg} ${provStyle.badgeText} ${provStyle.badgeBorder}`}
                        >
                          {provStyle.shortLabel}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <StatusBadge label={inc.severity} tone={inferStatusTone(inc.severity)} />
                        <StatusBadge
                          label={inc.status.replace('_', ' ')}
                          tone={inferStatusTone(inc.status)}
                          dot
                        />
                      </div>

                      <div className="grid grid-cols-2 gap-2 bg-slate-50 border border-slate-100 rounded-xl p-2.5 text-[11px]">
                        <div className="min-w-0">
                          <span className="text-slate-400 flex items-center gap-1">
                            <Hash className="w-3 h-3" /> Resource
                          </span>
                          <p className="font-mono text-slate-700 truncate mt-0.5">
                            {inc.resource_id || 'Fleet'}
                          </p>
                        </div>
                        <div className="min-w-0">
                          <span className="text-slate-400 flex items-center gap-1">
                            <Clock className="w-3 h-3" /> Detected
                          </span>
                          <p className="text-slate-700 truncate mt-0.5">
                            {formatRelativeTime(inc.created_at)}
                          </p>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="px-4 py-2 bg-slate-50/80 border-t border-slate-100 flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedIncident(inc);
                        investigateMutation.mutate(inc.id);
                      }}
                      disabled={investigateMutation.isPending}
                      className="text-[11px] font-semibold text-violet-700 hover:text-violet-900 inline-flex items-center gap-1"
                    >
                      <Sparkles className="w-3 h-3" />
                      Re-run RCA
                    </button>

                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-900 group-hover:text-blue-700">
                      Inspect Task
                      <ArrowRight className="w-3 h-3" />
                    </span>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Right Task & Root-Cause Inspector */}
          <div className="lg:col-span-5 cs-card overflow-hidden h-fit">
            <div className="h-1 w-full bg-gradient-to-r from-violet-500 to-blue-600" />
            <div className="p-6 space-y-5">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <h3 className="cs-section-title flex items-center gap-1.5">
                  <Sparkles className="w-4 h-4 text-violet-600" />
                  Task Diagnostics &amp; Root Cause
                </h3>
                {activeIncident && (
                  <StatusBadge label={activeIncident.incident_number} tone="neutral" />
                )}
              </div>

              {activeIncident ? (
                <div className="space-y-4 text-xs">
                  <div>
                    <h4 className="font-bold text-sm text-slate-900">{activeIncident.title}</h4>
                    <p className="text-slate-500 mt-1 leading-relaxed">{activeIncident.description}</p>
                  </div>

                  <div className="grid grid-cols-2 gap-3 p-3.5 rounded-xl bg-slate-50 border border-slate-200/80">
                    <div className="min-w-0">
                      <span className="cs-label block">Resource Target</span>
                      <span className="font-mono font-semibold text-slate-800 truncate block mt-0.5">
                        {activeIncident.resource_id || 'Fleet'}
                      </span>
                    </div>
                    <div>
                      <span className="cs-label block">Status</span>
                      <div className="mt-1">
                        <StatusBadge
                          label={activeIncident.status.replace('_', ' ')}
                          tone={inferStatusTone(activeIncident.status)}
                        />
                      </div>
                    </div>
                  </div>

                  {activeIncident.root_cause ? (
                    <div className="space-y-2">
                      <span className="font-semibold text-slate-900 block">Root-Cause Synthesis</span>
                      <div className="p-3.5 rounded-xl bg-violet-50/70 border border-violet-200 text-violet-950 space-y-2">
                        <p className="leading-relaxed text-xs whitespace-pre-line">{activeIncident.root_cause}</p>
                        {(activeIncident as any).confidence_score && (
                          <div className="flex items-center gap-2 pt-1.5 border-t border-violet-200/70 text-[11px] text-violet-800">
                            <span>
                              Confidence: {((activeIncident as any).confidence_score * 100).toFixed(0)}%
                            </span>
                          </div>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="p-4 rounded-xl bg-slate-50 text-center text-slate-500 border border-dashed border-slate-200 space-y-2.5">
                      <p className="text-xs">No multi-agent root-cause synthesis generated yet.</p>
                      <button
                        type="button"
                        onClick={() => investigateMutation.mutate(activeIncident.id)}
                        disabled={investigateMutation.isPending}
                        className="cs-btn-primary"
                      >
                        <Activity className="w-3.5 h-3.5" />
                        {investigateMutation.isPending ? 'Investigating...' : 'Run Multi-Agent Investigation'}
                      </button>
                    </div>
                  )}

                  {remediations &&
                    remediations.filter((r) => r.incident_id === activeIncident.id).length > 0 && (
                      <div className="space-y-2.5 pt-2 border-t border-slate-100">
                        <span className="font-semibold text-slate-900 block">Remediation Execution</span>
                        {remediations
                          .filter((r) => r.incident_id === activeIncident.id)
                          .map((act) => (
                            <div
                              key={act.id}
                              className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-semibold text-slate-900">{act.action_type}</span>
                                <StatusBadge
                                  label={act.status.replace('_', ' ')}
                                  tone={inferStatusTone(act.status)}
                                />
                              </div>
                              <p className="text-xs text-slate-600">
                                {act.execution_output || `Target: ${act.target}`}
                              </p>

                              {act.status === 'pending_approval' && (
                                <div className="flex items-center gap-2 pt-1">
                                  <button
                                    type="button"
                                    onClick={() => approveMutation.mutate(act.id)}
                                    disabled={approveMutation.isPending}
                                    className="cs-btn-primary flex-1"
                                  >
                                    <Check className="w-3.5 h-3.5" />
                                    Approve &amp; Execute
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => rejectMutation.mutate(act.id)}
                                    disabled={rejectMutation.isPending}
                                    className="cs-btn-secondary"
                                  >
                                    Reject
                                  </button>
                                </div>
                              )}
                            </div>
                          ))}
                      </div>
                    )}
                </div>
              ) : (
                <div className="py-12 text-center text-slate-400">
                  <AlertTriangle className="w-7 h-7 text-slate-300 mx-auto mb-2" />
                  <p className="text-xs">Select a task card to inspect AI diagnostics.</p>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </PageContainer>
  );
};
