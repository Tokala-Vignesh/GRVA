import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Check, ShieldAlert, Sparkles } from 'lucide-react';
import { api } from '../services/api';
import { Incident } from '../types';
import { ProviderLogo } from '../components/ProviderLogos';
import { PageContainer } from '../components/layout/PageContainer';
import { PageHeader } from '../components/layout/PageHeader';
import { MetricCard } from '../components/common/MetricCard';
import { FilterBar } from '../components/common/FilterBar';
import { DataTable, DataTableColumn } from '../components/common/DataTable';
import { StatusBadge, inferStatusTone } from '../components/common/StatusBadge';
import { EmptyState } from '../components/common/EmptyState';
import { LoadingState } from '../components/common/LoadingState';
import { useToast } from '../components/common/ToastContainer';

const PROVIDERS = [
  'aws',
  'gcp',
  'azure',
  'oci',
  'digitalocean',
  'hetzner',
  'render',
  'cloudflare',
  'vercel',
  'supabase',
  'flyio',
  'docker',
  'kubernetes',
  'private',
];

export const IncidentsPage: React.FC = () => {
  const queryClient = useQueryClient();
  const { pushToast } = useToast();
  const [selectedIncident, setSelectedIncident] = useState<Incident | null>(null);
  const [severityFilter, setSeverityFilter] = useState<string>('all');
  const [providerFilter, setProviderFilter] = useState<string>('all');

  const { data: incidents, isLoading } = useQuery({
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
        title: 'AI Investigation started',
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

  const filteredIncidents = (incidents || []).filter((inc) => {
    if (severityFilter !== 'all' && inc.severity !== severityFilter) return false;
    if (providerFilter !== 'all' && inc.provider !== providerFilter) return false;
    return true;
  });

  const counts = {
    total: incidents?.length || 0,
    critical: (incidents || []).filter((i) => i.severity === 'critical').length,
    high: (incidents || []).filter((i) => i.severity === 'high').length,
    awaiting: (incidents || []).filter((i) => i.status === 'awaiting_approval').length,
  };

  const columns: DataTableColumn<Incident>[] = [
    {
      key: 'incident_number',
      header: 'Incident',
      render: (inc) => (
        <span className="font-mono font-bold text-slate-900">{inc.incident_number}</span>
      ),
    },
    {
      key: 'title',
      header: 'Title & Summary',
      render: (inc) => (
        <div className="max-w-xs">
          <div className="font-semibold text-slate-900 truncate">{inc.title}</div>
          <div className="text-[11px] text-slate-500 truncate">{inc.description}</div>
        </div>
      ),
    },
    {
      key: 'provider',
      header: 'Provider',
      render: (inc) => (
        <div className="flex items-center gap-1.5">
          <div className="w-5 h-5 rounded-md bg-slate-50 border border-slate-200 flex items-center justify-center shrink-0">
            <ProviderLogo provider={inc.provider} size={12} />
          </div>
          <span className="uppercase text-[11px] font-semibold text-slate-700">{inc.provider}</span>
        </div>
      ),
    },
    {
      key: 'severity',
      header: 'Severity',
      render: (inc) => <StatusBadge label={inc.severity} tone={inferStatusTone(inc.severity)} />,
    },
    {
      key: 'action',
      header: 'Action',
      render: (inc) => (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setSelectedIncident(inc);
            investigateMutation.mutate(inc.id);
          }}
          disabled={investigateMutation.isPending}
          className="cs-btn-secondary !h-7 !px-2.5 !text-[11px]"
        >
          <Sparkles className="w-3 h-3 text-violet-600" />
          RCA
        </button>
      ),
    },
  ];

  const activeIncident =
    (incidents || []).find((i) => i.id === selectedIncident?.id) || selectedIncident;

  return (
    <PageContainer>
      <PageHeader
        title="Task Pipeline & Incidents"
        description="Inspect active incidents, run LangGraph root-cause investigation, and review gated remediations."
        actions={
          <div className="flex items-center gap-2">
            <StatusBadge label={`${counts.total} Total`} tone="neutral" />
            {counts.awaiting > 0 && (
              <StatusBadge label={`${counts.awaiting} Awaiting Gate`} tone="ai" pulse />
            )}
          </div>
        }
      />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <MetricCard
          label="Tracked Incidents"
          value={counts.total}
          subtext="Active & historical alerts"
          icon={<AlertTriangle className="w-4 h-4" />}
        />
        <MetricCard
          label="Critical Severity"
          value={counts.critical}
          subtext="Immediate operator review"
          icon={<ShieldAlert className="w-4 h-4" />}
          tone={counts.critical > 0 ? 'critical' : 'default'}
        />
        <MetricCard
          label="High Severity"
          value={counts.high}
          subtext="Telemetry threshold breaches"
          icon={<AlertTriangle className="w-4 h-4" />}
          tone={counts.high > 0 ? 'warning' : 'default'}
        />
        <MetricCard
          label="Approval Gate"
          value={counts.awaiting}
          subtext="Proposed remediations pending"
          icon={<Sparkles className="w-4 h-4" />}
          tone="ai"
        />
      </div>

      <FilterBar>
        <div className="flex flex-wrap items-center gap-2">
          <span className="cs-label">Severity:</span>
          {(['all', 'critical', 'high', 'medium', 'low'] as const).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setSeverityFilter(s)}
              className={`h-8 px-3 rounded-lg text-xs font-semibold capitalize transition ${
                severityFilter === s
                  ? 'bg-slate-900 text-white'
                  : 'bg-slate-50 text-slate-600 border border-slate-200 hover:bg-slate-100'
              }`}
            >
              {s}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <span className="cs-label">Provider:</span>
          <select
            value={providerFilter}
            onChange={(e) => setProviderFilter(e.target.value)}
            className="cs-select !h-8"
          >
            <option value="all">All Providers</option>
            {PROVIDERS.map((p) => (
              <option key={p} value={p}>
                {p.toUpperCase()}
              </option>
            ))}
          </select>
        </div>
      </FilterBar>

      {isLoading ? (
        <LoadingState variant="table" count={5} />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-7">
            <DataTable
              columns={columns}
              data={filteredIncidents}
              rowKey={(inc) => inc.id}
              selectedKey={activeIncident?.id}
              onRowClick={(inc) => setSelectedIncident(inc)}
              pageSize={12}
              emptyState={
                <EmptyState
                  icon={<AlertTriangle className="w-6 h-6" />}
                  title="No incidents matching current criteria"
                  description="All monitored cloud platforms are operating within configured baseline thresholds."
                />
              }
            />
          </div>

          <div className="lg:col-span-5 cs-card p-6 space-y-5 h-fit">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="cs-section-title flex items-center gap-1.5">
                <Sparkles className="w-4 h-4 text-violet-600" />
                AI Investigation &amp; RCA Detail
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
                      {activeIncident.resource_id}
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
                      <p className="leading-relaxed text-xs">{activeIncident.root_cause}</p>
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
                      <Sparkles className="w-3.5 h-3.5" />
                      {investigateMutation.isPending ? 'Investigating...' : 'Run Multi-Agent Investigation'}
                    </button>
                  </div>
                )}

                {remediations &&
                  remediations.filter((r) => r.incident_id === activeIncident.id).length > 0 && (
                    <div className="space-y-2.5 pt-2 border-t border-slate-100">
                      <span className="font-semibold text-slate-900 block">Proposed Remediation</span>
                      {remediations
                        .filter((r) => r.incident_id === activeIncident.id)
                        .map((act) => (
                          <div
                            key={act.id}
                            className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-3"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-slate-900">{act.action_type}</span>
                              <StatusBadge
                                label={act.status.replace('_', ' ')}
                                tone={inferStatusTone(act.status)}
                              />
                            </div>
                            <p className="text-xs text-slate-600">
                              {(act as any).description || `Remediate ${act.target}`}
                            </p>

                            {(act as any).command_preview && (
                              <div className="p-2.5 rounded-lg bg-slate-900 text-slate-100 font-mono text-[11px] overflow-x-auto">
                                {(act as any).command_preview}
                              </div>
                            )}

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
                <p className="text-xs">
                  Select an incident from the table to inspect AI diagnostics and remediation gates.
                </p>
              </div>
            )}
          </div>
        </div>
      )}
    </PageContainer>
  );
};
