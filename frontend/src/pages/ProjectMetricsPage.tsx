import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  Activity,
  Cpu,
  Database,
  Globe,
  HardDrive,
  Layers,
  MemoryStick,
  Network,
  RefreshCw,
  Server,
  ShieldAlert,
  TrendingUp,
  Zap,
} from 'lucide-react';
import { api } from '../services/api';
import { ProjectMetricsResponse } from '../types';
import { ProjectWorkspaceLayout } from '../components/ProjectWorkspaceLayout';
import { MetricCard } from '../components/common/MetricCard';
import { TimeRangeSelector, TimeRangeValue } from '../components/common/TimeRangeSelector';
import { LoadingState } from '../components/common/LoadingState';
import { ErrorBanner } from '../components/common/ErrorBanner';
import { StatusBadge, inferStatusTone } from '../components/common/StatusBadge';
import { ChartContainer } from '../components/charts/ChartContainer';
import { ObservabilityAreaChart } from '../components/charts/ObservabilityAreaChart';
import { ObservabilityBarChart } from '../components/charts/ObservabilityBarChart';
import { CHART_COLORS } from '../components/charts/chartTheme';
import {
  formatBytesCompact,
  formatRelativeTime,
  formatResourceMetricCell,
  formatResourceTypeLabel,
  formatUtcTimestamp,
  getComputeMetricStatus,
  getResourceCategory,
  parseUtcDate,
} from '../utils/projectFormatters';

const TIME_RANGE_MINUTES: Record<TimeRangeValue, number> = {
  '15m': 15,
  '1h': 60,
  '6h': 360,
  '24h': 1440,
};

type SeriesMetricKey =
  | 'cpu_usage_percent'
  | 'memory_usage_percent'
  | 'disk_usage_percent'
  | 'network_in_bytes'
  | 'network_out_bytes';

interface MetricTabSpec {
  capabilityKey: string;
  field: SeriesMetricKey;
  label: string;
  unit: string;
  stroke: string;
}

const ALL_COMPUTE_TABS: MetricTabSpec[] = [
  { capabilityKey: 'cpu', field: 'cpu_usage_percent', label: 'CPU Utilization (%)', unit: '%', stroke: CHART_COLORS.blue },
  { capabilityKey: 'memory', field: 'memory_usage_percent', label: 'Memory Usage (%)', unit: '%', stroke: CHART_COLORS.purple },
  { capabilityKey: 'disk', field: 'disk_usage_percent', label: 'Disk Storage (%)', unit: '%', stroke: CHART_COLORS.green },
  { capabilityKey: 'network_in', field: 'network_in_bytes', label: 'Network In', unit: 'B', stroke: CHART_COLORS.sky },
  { capabilityKey: 'network_out', field: 'network_out_bytes', label: 'Network Out', unit: 'B', stroke: CHART_COLORS.orange },
];

export const ProjectMetricsPage: React.FC = () => {
  const { projectId } = useParams<{ projectId: string }>();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedResourceId = searchParams.get('resource') || null;

  const [data, setData] = useState<ProjectMetricsResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const [timeRange, setTimeRange] = useState<TimeRangeValue>('1h');
  const [selectedMetric, setSelectedMetric] = useState<SeriesMetricKey>('cpu_usage_percent');
  const prevProjectIdRef = useRef<string | undefined>(undefined);
  const requestSeqRef = useRef<number>(0);

  const handleSelectResource = (resId: string | null) => {
    const next = new URLSearchParams(searchParams);
    if (resId) {
      next.set('resource', resId);
    } else {
      next.delete('resource');
    }
    setSearchParams(next, { replace: true });
  };

  const fetchMetrics = useCallback(
    async (opts?: { forceRefresh?: boolean; silent?: boolean; metricOverride?: SeriesMetricKey }) => {
      if (!projectId) return;
      const reqId = ++requestSeqRef.current;
      if (opts?.forceRefresh) setRefreshing(true);
      else if (!opts?.silent) setLoading(true);
      setError(null);

      try {
        const minutes = TIME_RANGE_MINUTES[timeRange];
        const metricToUse = opts?.metricOverride ?? selectedMetric;
        const res = await api.getProjectMetrics(
          projectId,
          minutes,
          metricToUse,
          Boolean(opts?.forceRefresh),
          selectedResourceId
        );
        if (requestSeqRef.current === reqId) {
          setData(res);
        }
      } catch (err: any) {
        if (requestSeqRef.current === reqId) {
          setError(err?.message || 'Failed to load project metrics.');
        }
      } finally {
        if (requestSeqRef.current === reqId) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [projectId, timeRange, selectedMetric, selectedResourceId]
  );

  useEffect(() => {
    const projectChanged = prevProjectIdRef.current !== projectId;
    prevProjectIdRef.current = projectId;
    if (projectChanged) {
      setData(null);
      if (selectedMetric !== 'cpu_usage_percent') {
        setSelectedMetric('cpu_usage_percent');
        return;
      }
      fetchMetrics({ silent: false, metricOverride: 'cpu_usage_percent' });
    } else {
      fetchMetrics({ silent: data !== null });
    }
  }, [projectId, timeRange, selectedMetric, selectedResourceId, fetchMetrics]);

  const supportedTabs = useMemo(() => {
    if (!data) return ALL_COMPUTE_TABS;
    const supported = new Set(data.project.supported_metrics || []);
    const filtered = ALL_COMPUTE_TABS.filter((t) => supported.has(t.capabilityKey));
    return filtered.length > 0 ? filtered : ALL_COMPUTE_TABS.slice(0, 1);
  }, [data]);

  useEffect(() => {
    if (supportedTabs.length > 0 && !supportedTabs.some((t) => t.field === selectedMetric)) {
      setSelectedMetric(supportedTabs[0].field);
    }
  }, [supportedTabs, selectedMetric]);

  const activeTabSpec = useMemo(
    () => supportedTabs.find((t) => t.field === selectedMetric) || supportedTabs[0],
    [supportedTabs, selectedMetric]
  );

  const chartSeries = useMemo(() => {
    if (!data?.series) return [];
    return data.series.map((pt) => {
      const dt = parseUtcDate(pt.timestamp);
      return {
        ...pt,
        timeLabel: !dt
          ? pt.timestamp
          : dt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        value: pt[selectedMetric],
      };
    });
  }, [data, selectedMetric]);

  const nonNullPointsCount = useMemo(
    () => chartSeries.filter((pt) => pt.value !== null && pt.value !== undefined).length,
    [chartSeries]
  );

  const headerActions = (
    <>
      <button
        type="button"
        onClick={() => fetchMetrics({ forceRefresh: true })}
        disabled={refreshing || loading}
        className="cs-btn-secondary"
      >
        <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
        Refresh
      </button>

      <TimeRangeSelector value={timeRange} onChange={setTimeRange} />
    </>
  );

  if (loading && !data) return <LoadingState variant="page" />;

  if (error && !data) {
    return (
      <div className="space-y-4">
        <ErrorBanner title="Unable to load project metrics" message={error} onRetry={() => fetchMetrics({ forceRefresh: true })} />
        <button type="button" onClick={() => navigate('/projects')} className="cs-btn-secondary">
          Back to Projects
        </button>
      </div>
    );
  }

  if (!data) return null;

  const { project, summary, resources, alarms, forecast, supabase_telemetry } = data;
  const isSupabase = project.provider.toLowerCase() === 'supabase';
  const supported = new Set(project.supported_metrics || []);

  const selectedResource =
    (selectedResourceId ? resources.find((r) => r.id === selectedResourceId || r.resource_id === selectedResourceId) : null) ||
    null;
  const activeResource = selectedResource || (resources.length === 1 ? resources[0] : null);
  const scopedResources = activeResource ? [activeResource] : resources;
  const resourceCategory = getResourceCategory(
    activeResource?.resource_type || resources[0]?.resource_type,
    project.provider
  );

  const allResourcesStopped =
    scopedResources.length > 0 &&
    scopedResources.every((r) => ['stopped', 'paused', 'inactive', 'terminated', 'suspended'].includes((r.status || '').toLowerCase()));

  const cpuFallback = getComputeMetricStatus('cpu', project, scopedResources, timeRange);
  const memFallback = getComputeMetricStatus('memory', project, scopedResources, timeRange);
  const diskFallback = getComputeMetricStatus('disk', project, scopedResources, timeRange);
  const netFallback = getComputeMetricStatus('network', project, scopedResources, timeRange);

  const firingAlarmsCount = alarms.filter((a) => a.status === 'firing').length;
  const runningResourcesCount = scopedResources.filter((r) =>
    ['running', 'ready', 'warning', 'degraded', 'healthy', 'active'].includes((r.status || '').toLowerCase())
  ).length;
  const formatStateLabel = (status?: string | null) => {
    const s = (status || 'unknown').toLowerCase();
    return s.charAt(0).toUpperCase() + s.slice(1);
  };
  const activeEndpoint = activeResource?.ip_address || activeResource?.private_ip || null;

  return (
    <ProjectWorkspaceLayout project={project} activeTab="metrics" headerActions={headerActions}>
      {error && (
        <ErrorBanner title="Metric refresh warning" message={error} onRetry={() => fetchMetrics({ forceRefresh: true })} />
      )}

      {resources.length > 0 && (
        <div className="cs-card p-3.5 space-y-3">
          {resources.length > 1 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mr-1.5 inline-flex items-center gap-1">
                <Layers className="w-3.5 h-3.5" />
                Scope:
              </span>
              <button
                type="button"
                onClick={() => handleSelectResource(null)}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all ${
                  !selectedResource
                    ? 'bg-slate-900 text-white shadow-sm'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                All Resources ({resources.length})
              </button>
              {resources.map((r) => {
                const isSelected = activeResource?.id === r.id;
                const st = (r.status || '').toLowerCase();
                const dotColor =
                  st === 'running' || st === 'ready' || st === 'healthy'
                    ? 'bg-emerald-500'
                    : st === 'warning' || st === 'degraded'
                    ? 'bg-amber-500'
                    : st === 'stopped' || st === 'paused'
                    ? 'bg-slate-400'
                    : 'bg-rose-500';
                return (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => handleSelectResource(r.id)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-all ${
                      isSelected
                        ? 'bg-slate-900 text-white shadow-sm'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    <span className={`w-1.5 h-1.5 rounded-full ${dotColor}`} />
                    <span className="truncate max-w-[180px]">{r.resource_name}</span>
                    <span className={`text-[10px] ${isSelected ? 'text-slate-300' : 'text-slate-400'}`}>
                      {formatResourceTypeLabel(r.resource_type)}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {activeResource ? (
            <div className="flex flex-wrap items-center justify-between gap-3 text-xs bg-slate-50/80 border border-slate-100 rounded-xl px-3.5 py-2.5">
              <div className="flex flex-wrap items-center gap-2.5 min-w-0">
                <span className="font-bold text-slate-900 truncate">{activeResource.resource_name}</span>
                <span className="px-2 py-0.5 rounded-md bg-white border border-slate-200 text-[11px] font-medium text-slate-700">
                  {formatResourceTypeLabel(activeResource.resource_type)}
                </span>
                <StatusBadge label={activeResource.status} tone={inferStatusTone(activeResource.status)} dot />
                {activeResource.instance_type && (
                  <span className="font-mono text-[11px] text-slate-500">{activeResource.instance_type}</span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500">
                <span className="inline-flex items-center gap-1">
                  <Globe className="w-3 h-3 text-slate-400" />
                  {activeResource.region}
                </span>
                {activeEndpoint && (
                  <span className="font-mono text-slate-600 truncate max-w-[260px]" title={activeEndpoint}>
                    {activeEndpoint}
                  </span>
                )}
                <span title={formatUtcTimestamp(activeResource.last_collected_at)}>
                  Polled {formatRelativeTime(activeResource.last_collected_at)}
                </span>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 px-1">
              <span>
                Showing combined telemetry across <strong>{resources.length}</strong> resources ({runningResourcesCount} running). Select a resource above to inspect its dedicated metrics.
              </span>
            </div>
          )}
        </div>
      )}

      {isSupabase ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <MetricCard
            label="Database Compute"
            value={
              summary.cpu_latest !== null && summary.cpu_latest !== undefined
                ? `${summary.cpu_latest.toFixed(1)}% CPU`
                : cpuFallback.value
            }
            subtext={`Memory: ${
              summary.memory_latest !== null && summary.memory_latest !== undefined
                ? `${summary.memory_latest.toFixed(1)}%`
                : memFallback.value
            } · Disk: ${
              summary.disk_latest !== null && summary.disk_latest !== undefined
                ? `${summary.disk_latest.toFixed(1)}%`
                : diskFallback.value
            }`}
            icon={<Cpu className="w-4 h-4 text-blue-600" />}
          />
          <MetricCard
            label="DB Connections & Cache"
            value={
              supabase_telemetry?.active_backends !== null && supabase_telemetry?.active_backends !== undefined
                ? `${supabase_telemetry.active_backends} active`
                : supabase_telemetry && !supabase_telemetry.available
                ? project.connection_status === 'error'
                  ? 'Sync Error'
                  : 'Telemetry Offline'
                : formatStateLabel(activeResource?.status || project.health_status)
            }
            subtext={
              supabase_telemetry?.cache_hit_ratio_percent !== null &&
              supabase_telemetry?.cache_hit_ratio_percent !== undefined
                ? `Cache Hit: ${supabase_telemetry.cache_hit_ratio_percent}%${
                    supabase_telemetry.pgbouncer_max_connections
                      ? ` · Pool ${supabase_telemetry.pgbouncer_current_connections ?? supabase_telemetry.active_backends ?? 0}/${supabase_telemetry.pgbouncer_max_connections}`
                      : ''
                  }`
                : supabase_telemetry && !supabase_telemetry.available
                ? supabase_telemetry.error || 'Management API unreachable'
                : 'No block reads recorded'
            }
            icon={<Activity className="w-4 h-4 text-emerald-600" />}
          />
          <MetricCard
            label="Query Latency & API"
            value={
              supabase_telemetry?.mean_query_exec_time_ms !== null &&
              supabase_telemetry?.mean_query_exec_time_ms !== undefined
                ? `${supabase_telemetry.mean_query_exec_time_ms.toFixed(2)} ms`
                : supabase_telemetry?.pg_stat_statements_available
                ? '0.00 ms'
                : supabase_telemetry?.api_requests_total !== null && supabase_telemetry?.api_requests_total !== undefined
                ? `${supabase_telemetry.api_requests_total.toLocaleString()} API reqs`
                : supabase_telemetry && !supabase_telemetry.available
                ? 'API Offline'
                : 'Not Enabled'
            }
            subtext={`${
              supabase_telemetry?.total_queries !== null && supabase_telemetry?.total_queries !== undefined
                ? `${supabase_telemetry.total_queries.toLocaleString()} SQL queries`
                : 'pg_stat_statements disabled'
            } · ${
              supabase_telemetry?.api_requests_total !== null && supabase_telemetry?.api_requests_total !== undefined
                ? `${supabase_telemetry.api_requests_total.toLocaleString()} API reqs`
                : 'No API data'
            }`}
            icon={<Database className="w-4 h-4 text-indigo-600" />}
          />
          <MetricCard
            label="Storage & Health"
            value={
              supabase_telemetry?.database_size_mb !== null && supabase_telemetry?.database_size_mb !== undefined
                ? `${supabase_telemetry.database_size_mb.toFixed(1)} MB`
                : summary.disk_latest !== null && summary.disk_latest !== undefined
                ? `${summary.disk_latest.toFixed(1)}% Disk`
                : project.connection_status === 'connected'
                ? 'No Storage Data'
                : 'API Offline'
            }
            tone={firingAlarmsCount > 0 ? 'warning' : 'default'}
            subtext={`WAL: ${
              supabase_telemetry?.wal_size_mb !== null && supabase_telemetry?.wal_size_mb !== undefined
                ? `${supabase_telemetry.wal_size_mb.toFixed(1)} MB`
                : '0.0 MB'
            } · ${firingAlarmsCount} alert${firingAlarmsCount === 1 ? '' : 's'} · ${supabase_telemetry?.deadlocks_total ?? 0} deadlocks`}
            icon={<HardDrive className="w-4 h-4 text-purple-600" />}
          />
        </div>
      ) : (
        <div
          className={`grid grid-cols-1 sm:grid-cols-2 ${
            supported.has('disk') ? 'lg:grid-cols-5' : 'lg:grid-cols-4'
          } gap-4`}
        >
          <MetricCard
            label={
              activeResource
                ? `${formatResourceTypeLabel(activeResource.resource_type)} Status`
                : `${project.provider_display_name} Fleet`
            }
            value={
              activeResource
                ? formatStateLabel(activeResource.status)
                : `${runningResourcesCount}/${scopedResources.length} running`
            }
            tone={
              activeResource
                ? inferStatusTone(activeResource.status) === 'healthy'
                  ? 'healthy'
                  : inferStatusTone(activeResource.status) === 'warning'
                  ? 'warning'
                  : inferStatusTone(activeResource.status) === 'critical'
                  ? 'critical'
                  : 'default'
                : runningResourcesCount === scopedResources.length && scopedResources.length > 0
                ? 'healthy'
                : 'default'
            }
            subtext={
              activeResource
                ? `${activeResource.instance_type || activeResource.region}${
                    activeEndpoint ? ` · ${activeEndpoint}` : ''
                  }`
                : `${scopedResources.length - runningResourcesCount} stopped/other · ${project.region}`
            }
            icon={<Server className="w-4 h-4 text-slate-600" />}
          />
          {supported.has('cpu') && (
            <MetricCard
              label="CPU Utilization"
              value={
                summary.cpu_latest !== null && summary.cpu_latest !== undefined
                  ? `${summary.cpu_latest.toFixed(1)}%`
                  : cpuFallback.value
              }
              subtext={
                summary.cpu_latest !== null && summary.cpu_latest !== undefined
                  ? `Window avg: ${summary.cpu_avg !== null && summary.cpu_avg !== undefined ? `${summary.cpu_avg}%` : '—'}`
                  : cpuFallback.subtext
              }
              icon={<Cpu className="w-4 h-4 text-blue-600" />}
            />
          )}
          {supported.has('memory') && (
            <MetricCard
              label="Memory Utilization"
              value={
                summary.memory_latest !== null && summary.memory_latest !== undefined
                  ? `${summary.memory_latest.toFixed(1)}%`
                  : memFallback.value
              }
              subtext={
                summary.memory_latest !== null && summary.memory_latest !== undefined
                  ? `Window avg: ${summary.memory_avg ?? '—'}%`
                  : memFallback.subtext
              }
              icon={<MemoryStick className="w-4 h-4 text-purple-600" />}
            />
          )}
          {supported.has('disk') && resourceCategory !== 'web' && (
            <MetricCard
              label="Disk Utilization"
              value={
                summary.disk_latest !== null && summary.disk_latest !== undefined
                  ? `${summary.disk_latest.toFixed(1)}%`
                  : diskFallback.value
              }
              subtext={
                summary.disk_latest !== null && summary.disk_latest !== undefined
                  ? `Window avg: ${summary.disk_avg ?? '—'}%`
                  : diskFallback.subtext
              }
              icon={<HardDrive className="w-4 h-4 text-emerald-600" />}
            />
          )}
          {(supported.has('network_in') || supported.has('network_out')) && (
            <MetricCard
              label={resourceCategory === 'web' ? 'Traffic & Alerts' : 'Network I/O'}
              value={
                summary.network_in_latest !== null && summary.network_in_latest !== undefined
                  ? `In ${formatBytesCompact(summary.network_in_latest)}`
                  : summary.network_out_latest !== null && summary.network_out_latest !== undefined
                  ? `Out ${formatBytesCompact(summary.network_out_latest)}`
                  : resourceCategory === 'web' && firingAlarmsCount > 0
                  ? `${firingAlarmsCount} firing`
                  : netFallback.value
              }
              tone={resourceCategory === 'web' && firingAlarmsCount > 0 ? 'critical' : 'default'}
              subtext={
                summary.network_in_latest !== null && summary.network_in_latest !== undefined
                  ? `Out: ${formatBytesCompact(summary.network_out_latest)} · ${firingAlarmsCount} alerts`
                  : summary.network_out_latest !== null && summary.network_out_latest !== undefined
                  ? `In: ${formatBytesCompact(summary.network_in_latest)} · ${firingAlarmsCount} alerts`
                  : `${netFallback.subtext} · ${firingAlarmsCount} alerts`
              }
              icon={<Network className="w-4 h-4 text-sky-600" />}
            />
          )}
          {resourceCategory !== 'web' && (
            <MetricCard
              label={project.alert_source_label}
              value={`${firingAlarmsCount} firing`}
              tone={firingAlarmsCount > 0 ? 'critical' : 'default'}
              subtext={`${alarms.length} total recorded`}
              icon={
                <ShieldAlert
                  className={`w-4 h-4 ${firingAlarmsCount > 0 ? 'text-rose-500' : 'text-slate-400'}`}
                />
              }
            />
          )}
        </div>
      )}

      <ChartContainer
        title={`${activeResource ? activeResource.resource_name : project.name} — ${activeTabSpec.label}`}
        subtitle={`Window: ${timeRange} · ${project.provider.toUpperCase()} (${data.sample_count} samples in SQLite WAL storage)`}
        isEmpty={nonNullPointsCount === 0}
        emptyTitle={`No ${activeTabSpec.label} samples in this ${timeRange} window`}
        emptyDescription={
          allResourcesStopped
            ? 'All resources in this project are currently stopped. Start a resource to resume telemetry collection.'
            : 'Click Refresh above to check for new telemetry, or widen the time range to 6h / 24h.'
        }
        actions={supportedTabs.map((tab) => (
          <button
            key={tab.field}
            type="button"
            onClick={() => setSelectedMetric(tab.field)}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all ${
              selectedMetric === tab.field
                ? 'bg-slate-900 text-white'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            {tab.label}
          </button>
        ))}
      >
        <ObservabilityAreaChart
          data={chartSeries}
          xKey="timeLabel"
          yKey="value"
          seriesLabel={activeTabSpec.label}
          strokeColor={activeTabSpec.stroke}
          yTickFormatter={(v) => (activeTabSpec.unit === 'B' ? formatBytesCompact(v) : `${v}%`)}
          valueFormatter={(v) => (activeTabSpec.unit === 'B' ? formatBytesCompact(Number(v)) : `${Number(v).toFixed(2)}%`)}
          labelFormatter={(label, payload) => {
            const row = payload?.[0]?.payload;
            return row?.resource_name ? `${label} · ${row.resource_name}` : String(label);
          }}
        />
      </ChartContainer>

      {isSupabase && (
        <div className="space-y-5">
          {!supabase_telemetry?.available ? (
            <div className="rounded-2xl bg-amber-50 border border-amber-200 p-4 text-xs text-amber-900">
              <strong>Supabase live database introspection unavailable:</strong>{' '}
              {supabase_telemetry?.error || 'Could not reach Supabase Management or Prometheus endpoints for this project.'}
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                <div className="cs-card p-5 space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="cs-section-title">PostgreSQL Activity &amp; Connections</h3>
                    <span className="text-[11px] font-mono text-slate-500">
                      Collected {formatRelativeTime(supabase_telemetry.collected_at)}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                    <div className="bg-slate-50 rounded-xl p-3 border border-slate-100">
                      <span className="text-slate-500">Active Backends</span>
                      <p className="text-lg font-bold text-slate-900 mt-0.5">{supabase_telemetry.active_backends ?? 'N/A'}</p>
                    </div>
                    <div className="bg-slate-50 rounded-xl p-3 border border-slate-100">
                      <span className="text-slate-500">PgBouncer Active / Wait</span>
                      <p className="text-lg font-bold text-slate-900 mt-0.5">
                        {supabase_telemetry.pgbouncer_active_connections ?? 'N/A'} /{' '}
                        {supabase_telemetry.pgbouncer_waiting_connections ?? 'N/A'}
                      </p>
                    </div>
                    <div className="bg-slate-50 rounded-xl p-3 border border-slate-100">
                      <span className="text-slate-500">Pool Current / Max</span>
                      <p className="text-lg font-bold text-slate-900 mt-0.5">
                        {supabase_telemetry.pgbouncer_current_connections ?? 'N/A'} /{' '}
                        {supabase_telemetry.pgbouncer_max_connections ?? 'N/A'}
                      </p>
                    </div>
                    <div className="bg-slate-50 rounded-xl p-3 border border-slate-100">
                      <span className="text-slate-500">Commits Total</span>
                      <p className="text-base font-bold text-slate-900 mt-0.5">
                        {supabase_telemetry.xact_commit_total !== null &&
                        supabase_telemetry.xact_commit_total !== undefined
                          ? supabase_telemetry.xact_commit_total.toLocaleString()
                          : 'N/A'}
                      </p>
                    </div>
                    <div className="bg-slate-50 rounded-xl p-3 border border-slate-100">
                      <span className="text-slate-500">Cache Hit Ratio</span>
                      <p className="text-base font-bold text-emerald-700 mt-0.5">
                        {supabase_telemetry.cache_hit_ratio_percent !== null &&
                        supabase_telemetry.cache_hit_ratio_percent !== undefined
                          ? `${supabase_telemetry.cache_hit_ratio_percent}%`
                          : 'N/A'}
                      </p>
                    </div>
                    <div className="bg-slate-50 rounded-xl p-3 border border-slate-100">
                      <span className="text-slate-500">Max Xact Runtime</span>
                      <p className="text-base font-bold text-slate-900 mt-0.5">
                        {supabase_telemetry.active_xact_runtime_seconds !== null &&
                        supabase_telemetry.active_xact_runtime_seconds !== undefined
                          ? `${supabase_telemetry.active_xact_runtime_seconds}s`
                          : '0s'}
                      </p>
                    </div>
                  </div>

                  {supabase_telemetry.activity_by_state.length > 0 && (
                    <div className="pt-2 border-t border-slate-100">
                      <p className="cs-label mb-2">pg_stat_activity Session States</p>
                      <div className="flex flex-wrap gap-2">
                        {supabase_telemetry.activity_by_state.map((s) => (
                          <StatusBadge key={s.state} label={`${s.state}: ${s.count}`} tone="healthy" dot />
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                <div className="cs-card p-5 space-y-4">
                  <h3 className="cs-section-title">Database Errors, Advisors &amp; Storage</h3>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                    <div className="bg-rose-50 rounded-xl p-3 border border-rose-100">
                      <span className="text-rose-700">Rollbacks</span>
                      <p className="text-lg font-bold text-rose-900 mt-0.5">{supabase_telemetry.xact_rollback_total ?? 'N/A'}</p>
                    </div>
                    <div className="bg-amber-50 rounded-xl p-3 border border-amber-100">
                      <span className="text-amber-700">Deadlocks</span>
                      <p className="text-lg font-bold text-amber-900 mt-0.5">{supabase_telemetry.deadlocks_total ?? 'N/A'}</p>
                    </div>
                    <div className="bg-slate-50 rounded-xl p-3 border border-slate-100">
                      <span className="text-slate-500">Conflicts</span>
                      <p className="text-lg font-bold text-slate-900 mt-0.5">{supabase_telemetry.conflicts_total ?? 'N/A'}</p>
                    </div>
                    <div className="bg-slate-50 rounded-xl p-3 border border-slate-100">
                      <span className="text-slate-500">Advisors (Sec / Perf)</span>
                      <p className="text-lg font-bold text-slate-900 mt-0.5">
                        {supabase_telemetry.security_advisor_count} / {supabase_telemetry.performance_advisor_count}
                      </p>
                    </div>
                  </div>

                  <div className="pt-2 border-t border-slate-100">
                    <p className="cs-label mb-2">Storage Usage &amp; Buckets</p>
                    <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700">
                      <span>
                        <strong>Database Size:</strong>{' '}
                        {supabase_telemetry.database_size_mb !== null &&
                        supabase_telemetry.database_size_mb !== undefined
                          ? `${supabase_telemetry.database_size_mb.toFixed(2)} MB`
                          : 'Not reported'}
                      </span>
                      <span>
                        <strong>WAL Size:</strong>{' '}
                        {supabase_telemetry.wal_size_mb !== null && supabase_telemetry.wal_size_mb !== undefined
                          ? `${supabase_telemetry.wal_size_mb.toFixed(2)} MB`
                          : 'Not reported'}
                      </span>
                      <span>
                        <strong>Storage Buckets:</strong> {supabase_telemetry.storage_buckets.length}
                      </span>
                    </div>
                    {supabase_telemetry.storage_buckets.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 mt-2">
                        {supabase_telemetry.storage_buckets.map((b) => (
                          <StatusBadge key={b.id} label={`${b.name} (${b.public ? 'public' : 'private'})`} tone="neutral" />
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              <div className="cs-card p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="cs-section-title">SQL Query Statistics &amp; Slow Queries</h3>
                    <p className="text-xs text-slate-500 mt-0.5">Real execution telemetry from pg_stat_statements</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <StatusBadge label={`Queries: ${supabase_telemetry.total_queries?.toLocaleString() ?? 'N/A'}`} tone="neutral" />
                    <StatusBadge
                      label={`Mean Exec: ${
                        supabase_telemetry.mean_query_exec_time_ms !== null &&
                        supabase_telemetry.mean_query_exec_time_ms !== undefined
                          ? `${supabase_telemetry.mean_query_exec_time_ms.toFixed(2)} ms`
                          : 'N/A'
                      }`}
                      tone="info"
                    />
                    <StatusBadge
                      label={`Cumulative Time: ${
                        supabase_telemetry.total_query_time_seconds !== null &&
                        supabase_telemetry.total_query_time_seconds !== undefined
                          ? `${supabase_telemetry.total_query_time_seconds.toFixed(2)}s`
                          : 'N/A'
                      }`}
                      tone="neutral"
                    />
                  </div>
                </div>

                {supabase_telemetry.slow_queries.length === 0 ? (
                  <p className="text-xs text-slate-500 bg-slate-50 rounded-xl p-4 border border-slate-100">
                    {supabase_telemetry.pg_stat_statements_available
                      ? 'No individual SQL slow-query rows reported in pg_stat_statements.'
                      : 'pg_stat_statements SQL table rows are not enabled or accessible for this project.'}
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase text-[10px] font-semibold tracking-wider">
                        <tr>
                          <th className="py-2.5 px-3">Query Fingerprint</th>
                          <th className="py-2.5 px-3">Calls</th>
                          <th className="py-2.5 px-3">Mean Time (ms)</th>
                          <th className="py-2.5 px-3">Total Time (ms)</th>
                          <th className="py-2.5 px-3">Rows</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {supabase_telemetry.slow_queries.map((q, idx) => (
                          <tr key={idx} className="hover:bg-slate-50/70">
                            <td className="py-2.5 px-3 font-mono text-[11px] text-slate-800 max-w-md truncate" title={q.query}>
                              {q.query}
                            </td>
                            <td className="py-2.5 px-3 font-semibold text-slate-700">{q.calls}</td>
                            <td className="py-2.5 px-3 font-semibold text-amber-700">{q.mean_exec_time_ms.toFixed(2)}</td>
                            <td className="py-2.5 px-3 text-slate-600">{q.total_exec_time_ms.toFixed(1)}</td>
                            <td className="py-2.5 px-3 text-slate-600">{q.rows ?? '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {supabase_telemetry.api_counts_series.length > 0 && (
                <ChartContainer
                  title="Supabase API Requests by Product"
                  subtitle="REST, Auth, Realtime, and Storage request distribution"
                  heightClass="h-56"
                  badge={
                    <StatusBadge
                      label={`Total: ${supabase_telemetry.api_requests_total?.toLocaleString() ?? 'N/A'}`}
                      tone="info"
                    />
                  }
                >
                  <ObservabilityBarChart
                    data={supabase_telemetry.api_counts_series.map((b, i) => {
                      const dt = parseUtcDate(b.timestamp);
                      return {
                        label: dt
                          ? dt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                          : `#${i + 1}`,
                        REST: b.total_rest_requests,
                        Auth: b.total_auth_requests,
                        Realtime: b.total_realtime_requests,
                        Storage: b.total_storage_requests,
                      };
                    })}
                    xKey="label"
                    series={[
                      { dataKey: 'REST', color: CHART_COLORS.green, stackId: 'a' },
                      { dataKey: 'Auth', color: CHART_COLORS.blue, stackId: 'a' },
                      { dataKey: 'Realtime', color: CHART_COLORS.purple, stackId: 'a' },
                      { dataKey: 'Storage', color: CHART_COLORS.amber, stackId: 'a' },
                    ]}
                  />
                </ChartContainer>
              )}
            </>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="cs-card p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="cs-section-title flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-purple-600" />
              Predictive Runway &amp; Capacity Forecasting
            </h3>
            <StatusBadge
              label={forecast?.sample_count !== undefined ? `${forecast.sample_count} samples analyzed` : 'Linear Regression'}
              tone="ai"
            />
          </div>

          {!forecast || forecast.status === 'insufficient_data' ? (
            <p className="text-xs text-slate-600 bg-slate-50 rounded-xl p-4 border border-slate-100">
              {forecast?.message || 'Predictive analytics requires at least 20 observations for this project metric.'}
            </p>
          ) : (
            <div className="grid grid-cols-3 gap-3 text-xs">
              <div className="bg-slate-50 rounded-xl p-3 border border-slate-100">
                <span className="text-slate-500">Projected Runway</span>
                <p className="text-base font-bold text-slate-900 mt-1">
                  {forecast.exhaustion_hours ? `${forecast.exhaustion_hours}h` : 'No breach projected'}
                </p>
              </div>
              <div className="bg-slate-50 rounded-xl p-3 border border-slate-100">
                <span className="text-slate-500">Trend Slope</span>
                <p className="text-base font-bold text-slate-900 mt-1">
                  {forecast.slope_per_hour !== undefined ? `${forecast.slope_per_hour}%/hr` : forecast.trend_direction}
                </p>
              </div>
              <div className="bg-slate-50 rounded-xl p-3 border border-slate-100">
                <span className="text-slate-500">Trend Status</span>
                <p
                  className={`text-base font-bold capitalize mt-1 ${
                    forecast.exhaustion_hours ? 'text-amber-700' : 'text-emerald-700'
                  }`}
                >
                  {forecast.exhaustion_hours ? 'Watch Threshold' : 'Nominal Safe'}
                </p>
              </div>
            </div>
          )}
        </div>

        <div className="cs-card p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="cs-section-title">{project.alert_source_label}</h3>
            <button
              type="button"
              onClick={() => navigate(`/projects/${project.id}/alerts`)}
              className="text-xs font-semibold text-blue-600 hover:underline"
            >
              View All
            </button>
          </div>

          {alarms.length === 0 ? (
            <p className="text-xs text-slate-500 bg-slate-50 rounded-xl p-4 border border-slate-100">
              No active or historical threshold alarms triggered for <strong>{project.name}</strong>.
            </p>
          ) : (
            <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
              {alarms.slice(0, 6).map((al) => (
                <div
                  key={al.id}
                  className="flex items-center justify-between gap-3 p-2.5 rounded-xl bg-slate-50 border border-slate-100 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-800 truncate">{al.rule_name}</p>
                    <p className="text-[11px] text-slate-500 truncate">
                      {al.resource_name || project.name} · Observed {al.observed_value.toFixed(1)} (Threshold {al.threshold})
                    </p>
                  </div>
                  <StatusBadge label={al.status} tone={inferStatusTone(al.status)} />
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="cs-card p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="cs-section-title flex items-center gap-2">
            <Server className="w-4 h-4 text-slate-500" />
            Project Resources ({resources.length})
          </h3>
          <button
            type="button"
            onClick={() => navigate(`/projects/${project.id}/resources`)}
            className="text-xs font-semibold text-blue-600 hover:underline"
          >
            Inspect All Resources
          </button>
        </div>

        {resources.length === 0 ? (
          <p className="text-xs text-slate-500">No resources discovered under this project yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase text-[10px] font-semibold tracking-wider">
                <tr>
                  <th className="py-2.5 px-3">Resource</th>
                  <th className="py-2.5 px-3">Type</th>
                  <th className="py-2.5 px-3">Region</th>
                  <th className="py-2.5 px-3">Status</th>
                  {supported.has('cpu') && <th className="py-2.5 px-3">CPU</th>}
                  {supported.has('memory') && <th className="py-2.5 px-3">Memory</th>}
                  {supported.has('disk') && <th className="py-2.5 px-3">Disk</th>}
                  <th className="py-2.5 px-3">Last Collected</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {resources.map((r) => {
                  const isRowSelected = activeResource?.id === r.id;
                  return (
                    <tr
                      key={r.id}
                      onClick={() => handleSelectResource(isRowSelected && resources.length > 1 ? null : r.id)}
                      className={`cursor-pointer transition-colors ${
                        isRowSelected ? 'bg-blue-50/60 hover:bg-blue-50' : 'hover:bg-slate-50/70'
                      }`}
                    >
                      <td className="py-2.5 px-3">
                        <p className="font-semibold text-slate-900">{r.resource_name}</p>
                        <p className="font-mono text-[11px] text-slate-400">{r.resource_id}</p>
                      </td>
                      <td className="py-2.5 px-3 text-slate-600">{formatResourceTypeLabel(r.resource_type)}</td>
                      <td className="py-2.5 px-3 text-slate-600">{r.region}</td>
                      <td className="py-2.5 px-3">
                        <StatusBadge label={r.status} tone={inferStatusTone(r.status)} />
                      </td>
                      {supported.has('cpu') && (
                        <td className="py-2.5 px-3 font-semibold text-slate-800">
                          {formatResourceMetricCell(r.latest_cpu, 'cpu', r, project.provider)}
                        </td>
                      )}
                      {supported.has('memory') && (
                        <td className="py-2.5 px-3 text-slate-700">
                          {formatResourceMetricCell(r.latest_memory, 'memory', r, project.provider)}
                        </td>
                      )}
                      {supported.has('disk') && (
                        <td className="py-2.5 px-3 text-slate-700">
                          {formatResourceMetricCell(r.latest_disk, 'disk', r, project.provider)}
                        </td>
                      )}
                      <td className="py-2.5 px-3 text-slate-500" title={formatUtcTimestamp(r.last_collected_at)}>
                        {formatRelativeTime(r.last_collected_at)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </ProjectWorkspaceLayout>
  );
};
