import React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  Boxes,
  CheckCircle2,
  Cloud,
  FolderKanban,
  Plus,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import { api } from '../services/api';
import { ProviderLogo } from '../components/ProviderLogos';
import { PageContainer } from '../components/layout/PageContainer';
import { PageHeader } from '../components/layout/PageHeader';
import { MetricCard } from '../components/common/MetricCard';
import { StatusBadge, inferStatusTone } from '../components/common/StatusBadge';
import { EmptyState } from '../components/common/EmptyState';
import { LoadingState } from '../components/common/LoadingState';
import { ChartContainer } from '../components/charts/ChartContainer';
import { ObservabilityAreaChart } from '../components/charts/ObservabilityAreaChart';
import { CHART_COLORS } from '../components/charts/chartTheme';
import { useToast } from '../components/common/ToastContainer';

export const OverviewPage: React.FC = () => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { pushToast } = useToast();

  const { data: overview, isLoading } = useQuery({
    queryKey: ['monitoring-overview'],
    queryFn: () => api.getOverview(),
    refetchInterval: 15000,
  });

  const { data: projects } = useQuery({
    queryKey: ['projects-overview'],
    queryFn: () => api.getProjects(),
    refetchInterval: 20000,
  });

  const { data: resources } = useQuery({
    queryKey: ['resources-list'],
    queryFn: () => api.getResources(),
    refetchInterval: 15000,
  });

  const { data: incidents } = useQuery({
    queryKey: ['overview-incidents'],
    queryFn: () => api.getIncidents(),
    refetchInterval: 10000,
  });

  const collectMutation = useMutation({
    mutationFn: () => api.collectMetrics(),
    onSuccess: async (res) => {
      pushToast({
        tone: 'success',
        title: 'Metrics polled across active fleet',
        description: `${res.resources_polled} resource(s) polled · +${res.metrics_ingested} sample(s).`,
      });
      await queryClient.invalidateQueries();
    },
    onError: (err: any) => {
      pushToast({
        tone: 'error',
        title: 'Metric poll failed',
        description: err?.message || 'Unable to poll connected cloud providers.',
      });
    },
  });

  const providerDistribution = overview?.provider_distribution || {};
  const connectedPlatforms = overview?.connected_platforms || [];
  const activeProviders =
    connectedPlatforms.length > 0
      ? connectedPlatforms
      : Object.entries(providerDistribution)
          .filter(([_, v]) => (v as number) > 0)
          .map(([provider, resourcesCount]) => ({
            provider,
            connections: 1,
            connected: 1,
            error: 0,
            resources: resourcesCount as number,
          }));
  const telemetryData = overview?.telemetry_series || [];

  const totalResources = overview?.total_resources ?? 0;
  const healthyResources = overview?.healthy_resources ?? 0;
  const healthPercent = totalResources > 0 ? Math.round((healthyResources / totalResources) * 100) : 100;
  const activeIncidents = overview?.active_incidents ?? 0;
  const projectList = projects || [];

  return (
    <PageContainer>
      <PageHeader
        title="Infrastructure Overview"
        description="Unified multi-cloud fleet health, connected projects, active alerts, and telemetry trends."
        actions={
          <>
            <button
              type="button"
              onClick={() => collectMutation.mutate()}
              disabled={collectMutation.isPending}
              className="cs-btn-secondary"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${collectMutation.isPending ? 'animate-spin' : ''}`} />
              {collectMutation.isPending ? 'Polling Metrics...' : 'Poll Metrics Now'}
            </button>
            <button
              type="button"
              onClick={() => navigate('/connections')}
              className="cs-btn-secondary"
            >
              <Plus className="w-3.5 h-3.5" />
              Connect Cloud
            </button>
            <button
              type="button"
              onClick={() => navigate('/ai-intelligence')}
              className="cs-btn-primary"
            >
              <Sparkles className="w-3.5 h-3.5 text-purple-300" />
              Launch 7-Agent RCA
            </button>
          </>
        }
      />

      {isLoading ? (
        <LoadingState variant="page" />
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <MetricCard
              label="Connected Projects"
              value={projectList.length}
              tone="info"
              subtext={`${activeProviders.length} active platform(s)`}
              icon={<FolderKanban className="w-4 h-4 text-blue-600" />}
              onClick={() => navigate('/projects')}
            />
            <MetricCard
              label="Monitored Resources"
              value={totalResources}
              subtext={`${healthyResources} healthy · ${healthPercent}% fleet health`}
              tone="healthy"
              icon={<CheckCircle2 className="w-4 h-4 text-emerald-500" />}
              onClick={() => navigate('/inventory')}
            />
            <MetricCard
              label="Active Alerts & Incidents"
              value={activeIncidents}
              tone={activeIncidents > 0 ? 'critical' : 'default'}
              subtext="Threshold & anomaly pipeline"
              icon={<AlertTriangle className={`w-4 h-4 ${activeIncidents > 0 ? 'text-rose-500' : 'text-slate-400'}`} />}
              onClick={() => navigate('/incidents')}
            />
            <MetricCard
              label="Telemetry Signals"
              value={overview?.total_metrics_count ?? 0}
              subtext="Stored locally in SQLite WAL"
              icon={<Boxes className="w-4 h-4 text-purple-600" />}
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-8">
              <ChartContainer
                title="Fleet CPU & Telemetry Trends"
                subtitle="15-minute moving average across active connected clouds"
                badge={<StatusBadge label="Continuous Ingestion" tone="healthy" dot />}
                isEmpty={telemetryData.length === 0}
                emptyTitle="Ingesting initial metrics baseline"
                emptyDescription="Click Poll Metrics Now or open any project inside Projects Explorer to view live series."
                heightClass="h-64"
              >
                <ObservabilityAreaChart
                  data={telemetryData}
                  xKey="time"
                  yKey="cpu"
                  seriesLabel="Fleet CPU %"
                  strokeColor={CHART_COLORS.blue}
                  yAxisDomain={[0, 100]}
                  yTickFormatter={(v) => `${v}%`}
                  valueFormatter={(v) => `${Number(v).toFixed(2)}%`}
                />
              </ChartContainer>
            </div>

            <div className="lg:col-span-4 cs-card p-5 flex flex-col justify-between space-y-4">
              <div>
                <h3 className="cs-section-title">Connected Platforms</h3>
                <p className="text-xs text-slate-500 mt-0.5">Discovered assets by provider</p>

                <div className="space-y-2.5 mt-4">
                  {activeProviders.length > 0 ? (
                    activeProviders.map((plat) => (
                      <div key={plat.provider} className="flex items-center justify-between text-xs">
                        <div className="flex items-center gap-2 min-w-0">
                          <div className="w-6 h-6 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-center shrink-0">
                            <ProviderLogo provider={plat.provider} size={14} />
                          </div>
                          <span className="font-semibold text-slate-800 uppercase">{plat.provider}</span>
                          {plat.error > 0 && <StatusBadge label="Error" tone="critical" />}
                        </div>
                        <span className="font-mono font-semibold px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-700 text-[11px] shrink-0">
                          {plat.resources} {plat.resources === 1 ? 'asset' : 'assets'}
                        </span>
                      </div>
                    ))
                  ) : (
                    <div className="text-center py-6 text-slate-400 text-xs space-y-2">
                      <Cloud className="w-7 h-7 text-slate-300 mx-auto" />
                      <p>No active cloud connectors configured yet.</p>
                    </div>
                  )}
                </div>
              </div>

              <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
                <span>{projectList.length} project(s)</span>
                <button
                  type="button"
                  onClick={() => navigate('/projects')}
                  className="text-blue-600 hover:text-blue-800 font-semibold flex items-center gap-1"
                >
                  Open Projects Explorer
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="cs-card p-5 space-y-3">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <h3 className="cs-section-title">Recent Incident Signals</h3>
                <button
                  type="button"
                  onClick={() => navigate('/incidents')}
                  className="text-xs text-blue-600 hover:underline font-semibold"
                >
                  View all
                </button>
              </div>

              {incidents && incidents.length > 0 ? (
                <div className="space-y-2">
                  {incidents.slice(0, 4).map((inc) => (
                    <div
                      key={inc.id}
                      onClick={() => navigate('/incidents')}
                      className="p-3 rounded-xl border border-slate-200 hover:border-slate-300 hover:bg-slate-50 transition cursor-pointer flex items-center justify-between text-xs"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-6 h-6 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-center shrink-0">
                          <ProviderLogo provider={inc.provider} size={13} />
                        </div>
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900 truncate">{inc.title}</div>
                          <div className="text-[11px] text-slate-400 truncate">
                            {inc.incident_number} · {inc.resource_id}
                          </div>
                        </div>
                      </div>
                      <StatusBadge label={inc.severity} tone={inferStatusTone(inc.severity)} />
                    </div>
                  ))}
                </div>
              ) : (
                <EmptyState
                  icon={<CheckCircle2 className="w-5 h-5 text-emerald-500" />}
                  title="All cloud systems healthy"
                  description="Zero active incidents detected across connected infrastructure."
                  className="border-0 shadow-none p-6"
                />
              )}
            </div>

            <div className="cs-card p-5 space-y-3">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <h3 className="cs-section-title">Tracked Compute Nodes</h3>
                <button
                  type="button"
                  onClick={() => navigate('/inventory')}
                  className="text-xs text-blue-600 hover:underline font-semibold"
                >
                  Explore inventory
                </button>
              </div>

              {resources && resources.length > 0 ? (
                <div className="space-y-2">
                  {resources.slice(0, 4).map((res) => (
                    <div
                      key={res.id}
                      onClick={() => navigate(res.project_id ? `/projects/${res.project_id}/metrics` : '/projects')}
                      className="p-3 rounded-xl border border-slate-200 hover:border-slate-300 hover:bg-slate-50 transition cursor-pointer flex items-center justify-between text-xs"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-6 h-6 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-center shrink-0">
                          <ProviderLogo provider={res.provider} size={13} />
                        </div>
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900 truncate">{res.resource_name}</div>
                          <div className="text-[11px] text-slate-400 truncate">
                            {res.region} · {res.resource_type}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2.5 shrink-0">
                        {res.latest_cpu !== null && res.latest_cpu !== undefined && (
                          <span className="font-mono text-[11px] font-semibold text-slate-800">
                            CPU {res.latest_cpu.toFixed(1)}%
                          </span>
                        )}
                        <StatusBadge label={res.status} tone={inferStatusTone(res.status)} dot />
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <EmptyState
                  icon={<Cloud className="w-5 h-5" />}
                  title="No compute resources discovered yet"
                  description="Connect a cloud provider under Cloud Connections to discover your assets."
                  className="border-0 shadow-none p-6"
                />
              )}
            </div>
          </div>
        </>
      )}
    </PageContainer>
  );
};
