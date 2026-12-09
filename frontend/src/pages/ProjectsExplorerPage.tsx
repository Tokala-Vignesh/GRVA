import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  CloudOff,
  FolderKanban,
  Plus,
  RefreshCw,
  Server,
} from 'lucide-react';
import { api } from '../services/api';
import { CloudProject } from '../types';
import { ProviderLogo } from '../components/ProviderLogos';
import { PageContainer } from '../components/layout/PageContainer';
import { PageHeader } from '../components/layout/PageHeader';
import { MetricCard } from '../components/common/MetricCard';
import { FilterBar } from '../components/common/FilterBar';
import { SearchInput } from '../components/common/SearchInput';
import { ErrorBanner } from '../components/common/ErrorBanner';
import { LoadingState } from '../components/common/LoadingState';
import { EmptyState } from '../components/common/EmptyState';
import { ProjectGrid } from '../components/projects/ProjectGrid';
import { getProviderStyle } from '../utils/projectFormatters';

export const ProjectsExplorerPage: React.FC = () => {
  const navigate = useNavigate();
  const [projects, setProjects] = useState<CloudProject[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [providerFilter, setProviderFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');

  const fetchProjects = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);

    try {
      const data = await api.getProjects();
      setProjects(Array.isArray(data) ? data : []);
    } catch (err: any) {
      setError(err?.message || 'Failed to load connected cloud projects.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    fetchProjects(false);
  }, [fetchProjects]);

  const availableProviders = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const p of projects) {
      const key = (p.provider || 'other').toLowerCase();
      counts[key] = (counts[key] || 0) + 1;
    }
    return Object.entries(counts).sort((a, b) => a[0].localeCompare(b[0]));
  }, [projects]);

  const filteredProjects = useMemo(() => {
    const needle = searchQuery.trim().toLowerCase();
    return projects.filter((p) => {
      if (providerFilter !== 'all' && p.provider.toLowerCase() !== providerFilter) return false;
      if (statusFilter !== 'all') {
        const s = p.connection_status.toLowerCase();
        if (statusFilter === 'connected' && s !== 'connected') return false;
        if (
          statusFilter === 'attention' &&
          !['partial', 'error', 'syncing'].includes(s) &&
          p.health_status === 'healthy'
        ) {
          return false;
        }
        if (statusFilter === 'disconnected' && s !== 'disconnected') return false;
      }
      if (needle) {
        const matches =
          p.name.toLowerCase().includes(needle) ||
          p.external_project_id.toLowerCase().includes(needle) ||
          p.provider.toLowerCase().includes(needle) ||
          p.provider_display_name.toLowerCase().includes(needle) ||
          p.region.toLowerCase().includes(needle) ||
          p.connection_name.toLowerCase().includes(needle);
        if (!matches) return false;
      }
      return true;
    });
  }, [projects, searchQuery, providerFilter, statusFilter]);

  const stats = useMemo(() => {
    const total = projects.length;
    const connected = projects.filter((p) => p.connection_status === 'connected').length;
    const attention = projects.filter(
      (p) =>
        ['partial', 'error', 'disconnected'].includes(p.connection_status) ||
        ['warning', 'critical', 'degraded'].includes(p.health_status)
    ).length;
    const totalResources = projects.reduce((acc, p) => acc + (p.resource_count || 0), 0);
    return { total, connected, attention, totalResources };
  }, [projects]);

  return (
    <PageContainer>
      <PageHeader
        title="Projects Explorer"
        description="Select any discovered or connected cloud project to open its dedicated metrics, resources, alerts, and logs."
        actions={
          <>
            <button
              type="button"
              onClick={() => fetchProjects(true)}
              disabled={refreshing || loading}
              className="cs-btn-secondary"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              {refreshing ? 'Syncing...' : 'Refresh'}
            </button>
            <button
              type="button"
              onClick={() => navigate('/connections')}
              className="cs-btn-primary"
            >
              <Plus className="w-3.5 h-3.5" />
              Connect Cloud
            </button>
          </>
        }
      />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <MetricCard
          label="Connected Projects"
          value={stats.total}
          subtext="Discovered cloud workspaces"
          icon={<FolderKanban className="w-4 h-4 text-slate-400" />}
        />
        <MetricCard
          label="Live & Connected"
          value={stats.connected}
          tone="healthy"
          subtext="Streaming active telemetry"
          icon={<Activity className="w-4 h-4 text-emerald-500" />}
        />
        <MetricCard
          label="Discovered Resources"
          value={stats.totalResources}
          tone="info"
          subtext="Across connected accounts"
          icon={<Server className="w-4 h-4 text-blue-600" />}
        />
        <MetricCard
          label="Needs Attention"
          value={stats.attention}
          tone={stats.attention > 0 ? 'warning' : 'default'}
          subtext="Degraded, partial, or alerts"
          icon={<AlertTriangle className={`w-4 h-4 ${stats.attention > 0 ? 'text-amber-500' : 'text-slate-300'}`} />}
        />
      </div>

      <FilterBar
        secondary={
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
              All ({projects.length})
            </button>
            {availableProviders.map(([prov, count]) => {
              const pStyle = getProviderStyle(prov);
              const active = providerFilter === prov;
              return (
                <button
                  key={prov}
                  type="button"
                  onClick={() => setProviderFilter(prov)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold border transition-all ${
                    active
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <ProviderLogo provider={prov} size={14} />
                  <span>{pStyle.shortLabel}</span>
                  <span className={active ? 'text-slate-300' : 'text-slate-400'}>({count})</span>
                </button>
              );
            })}
          </>
        }
      >
        <SearchInput
          value={searchQuery}
          onChange={setSearchQuery}
          placeholder="Search projects by name, project ID, provider, or region..."
          className="flex-1 max-w-md"
        />

        <div className="flex items-center gap-1.5 flex-wrap">
          {(['all', 'connected', 'attention', 'disconnected'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold capitalize transition-colors ${
                statusFilter === st
                  ? 'bg-slate-900 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {st === 'all' ? 'All Statuses' : st}
            </button>
          ))}
        </div>
      </FilterBar>

      {error && (
        <ErrorBanner
          title="Unable to load cloud projects"
          message={error}
          onRetry={() => fetchProjects(true)}
        />
      )}

      {loading && <LoadingState variant="cards" count={3} />}

      {!loading && !error && projects.length === 0 && (
        <EmptyState
          icon={<CloudOff className="w-6 h-6" />}
          title="No cloud projects discovered yet"
          description="Connect AWS, Azure, Google Cloud, Supabase, Docker, or any supported provider to discover your projects and stream dedicated metrics."
          action={
            <button type="button" onClick={() => navigate('/connections')} className="cs-btn-primary">
              <Plus className="w-3.5 h-3.5" />
              Add Cloud Connection
            </button>
          }
        />
      )}

      {!loading && !error && projects.length > 0 && filteredProjects.length === 0 && (
        <EmptyState
          icon={<FolderKanban className="w-6 h-6" />}
          title="No projects match your current filters"
          description="Try clearing the search query or switching provider and status filters."
          action={
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setProviderFilter('all');
                setStatusFilter('all');
              }}
              className="cs-btn-secondary"
            >
              Reset Filters
            </button>
          }
        />
      )}

      {!loading && filteredProjects.length > 0 && <ProjectGrid projects={filteredProjects} />}
    </PageContainer>
  );
};
