import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Boxes, RefreshCw, Server } from 'lucide-react';
import { api } from '../services/api';
import { CloudProject, ProjectResourceSummary } from '../types';
import { ProjectWorkspaceLayout } from '../components/ProjectWorkspaceLayout';
import { DataTable, DataTableColumn } from '../components/common/DataTable';
import { SearchInput } from '../components/common/SearchInput';
import { StatusBadge, inferStatusTone } from '../components/common/StatusBadge';
import { EmptyState } from '../components/common/EmptyState';
import { ErrorBanner } from '../components/common/ErrorBanner';
import { LoadingState } from '../components/common/LoadingState';
import {
  formatBytesCompact,
  formatRelativeTime,
  formatResourceMetricCell,
  formatResourceTypeLabel,
  formatUtcTimestamp,
} from '../utils/projectFormatters';

export const ProjectResourcesPage: React.FC = () => {
  const { projectId } = useParams<{ projectId: string }>();
  const navigate = useNavigate();

  const [project, setProject] = useState<CloudProject | null>(null);
  const [resources, setResources] = useState<ProjectResourceSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');

  const loadData = useCallback(
    async (isRefresh = false) => {
      if (!projectId) return;
      if (isRefresh) setRefreshing(true);
      else setLoading(true);
      setError(null);
      try {
        const [projData, resData] = await Promise.all([
          api.getProject(projectId),
          api.getProjectResources(projectId),
        ]);
        setProject(projData);
        setResources(Array.isArray(resData) ? resData : []);
      } catch (err: any) {
        setError(err?.message || 'Failed to load project resources.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [projectId]
  );

  useEffect(() => {
    setProject(null);
    setResources([]);
    loadData(false);
  }, [projectId, loadData]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return resources;
    return resources.filter(
      (r) =>
        r.resource_name.toLowerCase().includes(q) ||
        r.resource_id.toLowerCase().includes(q) ||
        r.resource_type.toLowerCase().includes(q) ||
        r.region.toLowerCase().includes(q)
    );
  }, [resources, search]);

  if (loading && !project) return <LoadingState variant="page" />;

  if (error || !project) {
    return (
      <div className="space-y-4">
        <ErrorBanner title="Unable to load project resources" message={error || 'Project not found.'} />
        <button type="button" onClick={() => navigate('/projects')} className="cs-btn-secondary">
          Back to Projects
        </button>
      </div>
    );
  }

  const supported = new Set(project.supported_metrics || []);

  const columns: DataTableColumn<ProjectResourceSummary>[] = [
    {
      key: 'name',
      header: 'Name / ID',
      render: (r) => (
        <div>
          <p className="font-semibold text-slate-900">{r.resource_name}</p>
          <p className="font-mono text-[11px] text-slate-400">{r.resource_id}</p>
        </div>
      ),
    },
    { key: 'type', header: 'Type', render: (r) => <span className="text-slate-600">{formatResourceTypeLabel(r.resource_type)}</span> },
    { key: 'region', header: 'Region', render: (r) => <span className="text-slate-600">{r.region}</span> },
    {
      key: 'instance',
      header: 'Instance / Tier',
      render: (r) => <span className="font-mono text-[11px] text-slate-600">{r.instance_type || '—'}</span>,
    },
    {
      key: 'status',
      header: 'Status',
      render: (r) => <StatusBadge label={r.status} tone={inferStatusTone(r.status)} />,
    },
  ];

  if (supported.has('cpu')) {
    columns.push({
      key: 'cpu',
      header: 'CPU',
      render: (r) => (
        <span className="font-semibold text-slate-800">
          {formatResourceMetricCell(r.latest_cpu, 'cpu', r, project.provider)}
        </span>
      ),
    });
  }
  if (supported.has('memory')) {
    columns.push({
      key: 'memory',
      header: 'Memory',
      render: (r) => (
        <span className="text-slate-700">
          {formatResourceMetricCell(r.latest_memory, 'memory', r, project.provider)}
        </span>
      ),
    });
  }
  if (supported.has('disk')) {
    columns.push({
      key: 'disk',
      header: 'Disk',
      render: (r) => (
        <span className="text-slate-700">
          {formatResourceMetricCell(r.latest_disk, 'disk', r, project.provider)}
        </span>
      ),
    });
  }
  if (supported.has('network_in')) {
    columns.push({
      key: 'net_in',
      header: 'Net In',
      render: (r) => <span className="text-slate-700">{formatBytesCompact(r.latest_network_in)}</span>,
    });
  }
  columns.push({
    key: 'collected',
    header: 'Last Collected',
    render: (r) => (
      <span className="text-slate-500" title={formatUtcTimestamp(r.last_collected_at)}>
        {formatRelativeTime(r.last_collected_at)}
      </span>
    ),
  });

  return (
    <ProjectWorkspaceLayout
      project={project}
      activeTab="resources"
      headerActions={
        <button type="button" onClick={() => loadData(true)} disabled={refreshing} className="cs-btn-secondary">
          <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      }
    >
      <div className="cs-card p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <h3 className="cs-section-title flex items-center gap-2">
          <Boxes className="w-4 h-4 text-slate-500" />
          Resources in {project.name} ({filtered.length})
        </h3>

        <SearchInput value={search} onChange={setSearch} placeholder="Filter resources..." className="w-full sm:w-72" />
      </div>

      <DataTable
        columns={columns}
        data={filtered}
        rowKey={(r) => r.id}
        onRowClick={(r) => navigate(`/projects/${project.id}/metrics?resource=${encodeURIComponent(r.id)}`)}
        emptyState={
          <EmptyState
            icon={<Server className="w-6 h-6" />}
            title="No resources found for this project"
            description="Adjust your search query or run a cloud synchronization from Cloud Connections."
          />
        }
      />
    </ProjectWorkspaceLayout>
  );
};
