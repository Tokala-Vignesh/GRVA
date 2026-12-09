import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Activity,
  Cpu,
  Database,
  HardDrive,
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
import { useToast } from '../components/common/ToastContainer';
import {
  formatBytesCompact,
  formatRelativeTime,
  formatUtcTimestamp,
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
  const { pushToast } = useToast();

  const [data, setData] = useState<ProjectMetricsResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [collecting, setCollecting] = useState<boolean>(false);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const [timeRange, setTimeRange] = useState<TimeRangeValue>('1h');
  const [selectedMetric, setSelectedMetric] = useState<SeriesMetricKey>('cpu_usage_percent');
  const prevProjectIdRef = useRef<string | undefined>(undefined);
  const requestSeqRef = useRef<number>(0);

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
          Boolean(opts?.forceRefresh)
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
    [projectId, timeRange, selectedMetric]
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
  }, [projectId, timeRange, selectedMetric, fetchMetrics]);

  const handleCollectNow = async () => {
    if (!projectId) return;
    setCollecting(true);
    setError(null);
    try {
      const result = await api.collectProjectMetrics(projectId);
      pushToast({
        tone: 'success',
        title: 'Live collection complete',
        description: `Ingested ${result.collected_samples} metric sample(s).`,
      });
      await fetchMetrics({ forceRefresh: true, silent: true });
    } catch (err: any) {
      const msg = err?.message || 'Live collection failed for this project.';
      setError(msg);
      pushToast({ tone: 'error', title: 'Collection failed', description: msg });
    } finally {
      setCollecting(false);
    }
  };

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
      const dt = new Date(pt.timestamp);
      return {
        ...pt,
        timeLabel: Number.isNaN(dt.getTime())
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
        onClick={handleCollectNow}
        disabled={collecting || loading}
        className="cs-btn-primary"
      >
        <Zap className={`w-3.5 h-3.5 ${collecting ? 'animate-pulse text-amber-300' : ''}`} />
        {collecting ? 'Collecting...' : 'Collect Now'}
      </button>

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

  const { project, summary, metric_availability, resources, alarms, forecast, supabase_telemetry } = data;
  const isSupabase = project.provider.toLowerCase() === 'supabase';
  const supported = new Set(project.supported_metrics || []);

  const renderAvailabilityValue = (val: number | null | undefined, available: boolean, unit = '%') => {
    if (val !== null && val !== undefined) return `${val.toFixed(1)}${unit}`;
    return available ? 'No samples' : 'Not collected';
  };

  return (
    <ProjectWorkspaceLayout project={project} activeTab="metrics" headerActions={headerActions}>
      {error && (
        <ErrorBanner title="Metric refresh warning" message={error} onRetry={() => fetchMetrics({ forceRefresh: true })} />
      )}

      {isSupabase ? (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <MetricCard
            label="PostgreSQL Activity"
            value={
              supabase_telemetry?.active_backends !== null && supabase_telemetry?.active_backends !== undefined
                ? `${supabase_telemetry.active_backends} backends`
                : 'Unavailable'
            }
            subtext={`Cache Hit: ${
              supabase_telemetry?.cache_hit_ratio_percent !== null &&
              supabase_telemetry?.cache_hit_ratio_percent !== undefined
                ? `${supabase_telemetry.cache_hit_ratio_percent}%`
                : 'N/A'
            }`}
            icon={<Activity className="w-4 h-4 text-emerald-600" />}
          />
          <MetricCard
            label="SQL Query Execution"
            value={
              supabase_telemetry?.mean_query_exec_time_ms !== null &&
              supabase_telemetry?.mean_query_exec_time_ms !== undefined
                ? `${supabase_telemetry.mean_query_exec_time_ms.toFixed(2)} ms`
                : supabase_telemetry?.pg_stat_statements_available
                ? '0.00 ms'
                : 'Unavailable'
            }
            subtext={`Total Queries: ${
              supabase_telemetry?.total_queries !== null && supabase_telemetry?.total_queries !== undefined
                ? supabase_telemetry.total_queries.toLocaleString()
                : 'Extension not reporting'
            }`}
            icon={<Database className="w-4 h-4 text-blue-600" />}
          />
          <MetricCard
            label="API Requests"
            value={
              supabase_telemetry?.api_requests_total !== null &&
              supabase_telemetry?.api_requests_total !== undefined
                ? supabase_telemetry.api_requests_total.toLocaleString()
                : 'Unavailable'
            }
            subtext={`DB Rollbacks / Deadlocks: ${supabase_telemetry?.xact_rollback_total ?? 0} / ${supabase_telemetry?.deadlocks_total ?? 0}`}
            icon={<Zap className="w-4 h-4 text-amber-500" />}
          />
          <MetricCard
            label="Storage Usage"
            value={
              supabase_telemetry?.database_size_mb !== null && supabase_telemetry?.database_size_mb !== undefined
                ? `${supabase_telemetry.database_size_mb.toFixed(1)} MB`
                : 'Unavailable'
            }
            subtext={`WAL: ${
              supabase_telemetry?.wal_size_mb !== null && supabase_telemetry?.wal_size_mb !== undefined
                ? `${supabase_telemetry.wal_size_mb.toFixed(1)} MB`
                : 'N/A'
            } · Disk: ${
              summary.disk_latest !== null && summary.disk_latest !== undefined
                ? `${summary.disk_latest.toFixed(1)}%`
                : 'N/A'
            }`}
            icon={<HardDrive className="w-4 h-4 text-purple-600" />}
          />
        </div>
      ) : (
        <div className={`grid grid-cols-1 sm:grid-cols-2 ${supported.has('disk') ? 'lg:grid-cols-5' : 'lg:grid-cols-4'} gap-4`}>
          {supported.has('cpu') && (
            <MetricCard
              label="CPU Utilization"
              value={renderAvailabilityValue(summary.cpu_latest, metric_availability.cpu)}
              subtext={`Window avg: ${summary.cpu_avg !== null && summary.cpu_avg !== undefined ? `${summary.cpu_avg}%` : '—'}`}
              icon={<Cpu className="w-4 h-4 text-blue-600" />}
            />
          )}
          {supported.has('memory') && (
            <MetricCard
              label="Memory Utilization"
              value={renderAvailabilityValue(summary.memory_latest, metric_availability.memory)}
              subtext={
                metric_availability.memory
                  ? `Window avg: ${summary.memory_avg ?? '—'}%`
                  : ['aws', 'azure', 'gcp'].includes(project.provider.toLowerCase())
                  ? 'Requires host memory agent'
                  : 'No running metric samples'
              }
              icon={<MemoryStick className="w-4 h-4 text-purple-600" />}
            />
          )}
          {supported.has('disk') && (
            <MetricCard
              label="Disk Utilization"
              value={renderAvailabilityValue(summary.disk_latest, metric_availability.disk)}
              subtext={metric_availability.disk ? `Window avg: ${summary.disk_avg ?? '—'}%` : 'Requires host disk agent'}
              icon={<HardDrive className="w-4 h-4 text-emerald-600" />}
            />
          )}
          {(supported.has('network_in') || supported.has('network_out')) && (
            <MetricCard
              label="Network I/O"
              value={
                metric_availability.network_in || metric_availability.network_out
                  ? `In ${formatBytesCompact(summary.network_in_latest)}`
                  : 'No samples'
              }
              subtext={`Out: ${formatBytesCompact(summary.network_out_latest)}`}
              icon={<Network className="w-4 h-4 text-sky-600" />}
            />
          )}
          <MetricCard
            label={project.alert_source_label}
            value={`${alarms.filter((a) => a.status === 'firing').length} firing`}
            tone={alarms.some((a) => a.status === 'firing') ? 'critical' : 'default'}
            subtext={`${alarms.length} total recorded`}
            icon={
              <ShieldAlert
                className={`w-4 h-4 ${alarms.some((a) => a.status === 'firing') ? 'text-rose-500' : 'text-slate-400'}`}
              />
            }
          />
        </div>
      )}

      <ChartContainer
        title={`${project.name} — ${activeTabSpec.label}`}
        subtitle={`Window: ${timeRange} · ${project.provider.toUpperCase()} (${data.sample_count} samples in SQLite WAL storage)`}
        isEmpty={nonNullPointsCount === 0}
        emptyTitle={`No ${activeTabSpec.label} data collected in this ${timeRange} window`}
        emptyDescription="Click Collect Now above to poll live telemetry from this project, or widen the time range to 6h / 24h."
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
                          : 'Unavailable'}
                      </span>
                      <span>
                        <strong>WAL Size:</strong>{' '}
                        {supabase_telemetry.wal_size_mb !== null && supabase_telemetry.wal_size_mb !== undefined
                          ? `${supabase_telemetry.wal_size_mb.toFixed(2)} MB`
                          : 'Unavailable'}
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
                    data={supabase_telemetry.api_counts_series.map((b, i) => ({
                      label: b.timestamp
                        ? new Date(b.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                        : `#${i + 1}`,
                      REST: b.total_rest_requests,
                      Auth: b.total_auth_requests,
                      Realtime: b.total_realtime_requests,
                      Storage: b.total_storage_requests,
                    }))}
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
                {resources.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-3">
                      <p className="font-semibold text-slate-900">{r.resource_name}</p>
                      <p className="font-mono text-[11px] text-slate-400">{r.resource_id}</p>
                    </td>
                    <td className="py-2.5 px-3 text-slate-600">{r.resource_type}</td>
                    <td className="py-2.5 px-3 text-slate-600">{r.region}</td>
                    <td className="py-2.5 px-3">
                      <StatusBadge label={r.status} tone={inferStatusTone(r.status)} />
                    </td>
                    {supported.has('cpu') && (
                      <td className="py-2.5 px-3 font-semibold text-slate-800">
                        {r.latest_cpu !== null && r.latest_cpu !== undefined ? `${r.latest_cpu.toFixed(1)}%` : '—'}
                      </td>
                    )}
                    {supported.has('memory') && (
                      <td className="py-2.5 px-3 text-slate-700">
                        {r.latest_memory !== null && r.latest_memory !== undefined
                          ? `${r.latest_memory.toFixed(1)}%`
                          : 'Not collected'}
                      </td>
                    )}
                    {supported.has('disk') && (
                      <td className="py-2.5 px-3 text-slate-700">
                        {r.latest_disk !== null && r.latest_disk !== undefined
                          ? `${r.latest_disk.toFixed(1)}%`
                          : 'Not collected'}
                      </td>
                    )}
                    <td className="py-2.5 px-3 text-slate-500" title={formatUtcTimestamp(r.last_collected_at)}>
                      {formatRelativeTime(r.last_collected_at)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </ProjectWorkspaceLayout>
  );
};
