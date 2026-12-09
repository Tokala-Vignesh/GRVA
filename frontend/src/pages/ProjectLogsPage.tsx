import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { RefreshCw, ScrollText } from 'lucide-react';
import { api } from '../services/api';
import { ProjectLogsResponse } from '../types';
import { ProjectWorkspaceLayout } from '../components/ProjectWorkspaceLayout';
import { FilterBar } from '../components/common/FilterBar';
import { SearchInput } from '../components/common/SearchInput';
import { StatusBadge, inferStatusTone } from '../components/common/StatusBadge';
import { EmptyState } from '../components/common/EmptyState';
import { ErrorBanner } from '../components/common/ErrorBanner';
import { LoadingState } from '../components/common/LoadingState';
import { formatUtcTimestamp } from '../utils/projectFormatters';

export const ProjectLogsPage: React.FC = () => {
  const { projectId } = useParams<{ projectId: string }>();
  const navigate = useNavigate();

  const [data, setData] = useState<ProjectLogsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [severityFilter, setSeverityFilter] = useState('all');

  const loadLogs = useCallback(
    async (isRefresh = false) => {
      if (!projectId) return;
      if (isRefresh) setRefreshing(true);
      else setLoading(true);
      setError(null);
      try {
        const res = await api.getProjectLogs(projectId, 200);
        setData(res);
      } catch (err: any) {
        setError(err?.message || 'Failed to load project logs.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [projectId]
  );

  useEffect(() => {
    setData(null);
    loadLogs(false);
  }, [projectId, loadLogs]);

  const filteredLogs = useMemo(() => {
    if (!data?.logs) return [];
    const q = search.trim().toLowerCase();
    return data.logs.filter((l) => {
      if (severityFilter !== 'all' && l.severity.toLowerCase() !== severityFilter) return false;
      if (q) {
        const str = `${l.event_name} ${l.actor || ''} ${l.resource_arn || ''} ${JSON.stringify(l.details || {})}`.toLowerCase();
        if (!str.includes(q)) return false;
      }
      return true;
    });
  }, [data, search, severityFilter]);

  if (loading && !data) return <LoadingState variant="page" />;

  if (error || !data) {
    return (
      <div className="space-y-4">
        <ErrorBanner title="Unable to load project logs" message={error || 'Project not found.'} />
        <button type="button" onClick={() => navigate('/projects')} className="cs-btn-secondary">
          Back to Projects
        </button>
      </div>
    );
  }

  return (
    <ProjectWorkspaceLayout
      project={data.project}
      activeTab="logs"
      headerActions={
        <button type="button" onClick={() => loadLogs(true)} disabled={refreshing} className="cs-btn-secondary">
          <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      }
    >
      <FilterBar>
        <div className="flex items-center gap-2">
          <ScrollText className="w-4 h-4 text-slate-500" />
          <h3 className="cs-section-title">
            Project Audit, Advisor &amp; Event Logs ({filteredLogs.length})
          </h3>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <SearchInput
            value={search}
            onChange={setSearch}
            placeholder="Search event, actor, details..."
            className="w-56"
          />

          <div className="flex items-center gap-1">
            {(['all', 'critical', 'high', 'medium', 'low'] as const).map((sev) => (
              <button
                key={sev}
                type="button"
                onClick={() => setSeverityFilter(sev)}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold capitalize transition-colors ${
                  severityFilter === sev ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {sev}
              </button>
            ))}
          </div>
        </div>
      </FilterBar>

      {filteredLogs.length === 0 ? (
        <EmptyState
          icon={<ScrollText className="w-6 h-6" />}
          title={`No logs recorded for ${data.project.name}`}
          description="Cloud audit, advisor, and container events tied to this project appear here after synchronization."
        />
      ) : (
        <div className="space-y-3">
          {filteredLogs.map((log) => (
            <div key={log.id} className="cs-card p-4 space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="font-bold text-slate-900">{log.event_name}</span>
                  <StatusBadge label={log.severity} tone={inferStatusTone(log.severity)} />
                </div>
                <span className="font-mono text-[11px] text-slate-500">{formatUtcTimestamp(log.occurred_at)}</span>
              </div>

              <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-500">
                {log.actor && <span>Actor: {log.actor}</span>}
                {log.source_ip && <span>Source IP: {log.source_ip}</span>}
                {log.resource_arn && <span className="font-mono truncate max-w-md">{log.resource_arn}</span>}
              </div>

              {log.details && (
                <pre className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-[11px] font-mono text-slate-700 overflow-x-auto">
                  {JSON.stringify(log.details, null, 2)}
                </pre>
              )}
            </div>
          ))}
        </div>
      )}
    </ProjectWorkspaceLayout>
  );
};
