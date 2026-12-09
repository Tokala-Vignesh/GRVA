import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { LayoutGrid, List, RefreshCw, Server, Sparkles } from 'lucide-react';
import { api } from '../services/api';
import { CloudProvider, CloudResource } from '../types';
import { ProviderLogo } from '../components/ProviderLogos';
import { PageContainer } from '../components/layout/PageContainer';
import { PageHeader } from '../components/layout/PageHeader';
import { FilterBar } from '../components/common/FilterBar';
import { SearchInput } from '../components/common/SearchInput';
import { DataTable, DataTableColumn } from '../components/common/DataTable';
import { StatusBadge, inferStatusTone } from '../components/common/StatusBadge';
import { SlideOverPanel } from '../components/common/SlideOverPanel';
import { EmptyState } from '../components/common/EmptyState';
import { LoadingState } from '../components/common/LoadingState';

type CloudCategory = 'all' | 'hyperscale' | 'vps' | 'paas' | 'containers';

const CATEGORY_MAP: Record<CloudCategory, { label: string; providers: CloudProvider[] }> = {
  all: {
    label: 'All Platforms (14)',
    providers: [
      'aws', 'gcp', 'azure', 'oci',
      'digitalocean', 'hetzner', 'render', 'cloudflare',
      'vercel', 'supabase', 'flyio', 'docker', 'kubernetes', 'private',
    ],
  },
  hyperscale: { label: 'Hyperscale Cloud', providers: ['aws', 'gcp', 'azure', 'oci'] },
  vps: { label: 'Developer & VPS', providers: ['digitalocean', 'hetzner'] },
  paas: { label: 'PaaS & Serverless', providers: ['render', 'cloudflare', 'vercel', 'supabase', 'flyio'] },
  containers: { label: 'Containers & Bare-Metal', providers: ['docker', 'kubernetes', 'private'] },
};

export const InventoryPage: React.FC = () => {
  const navigate = useNavigate();
  const [selectedCategory, setSelectedCategory] = useState<CloudCategory>('all');
  const [selectedProvider, setSelectedProvider] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [viewMode, setViewMode] = useState<'table' | 'grid'>('table');
  const [inspectResource, setInspectResource] = useState<CloudResource | null>(null);

  const { data: resources, isLoading, refetch, isRefetching } = useQuery({
    queryKey: ['resources-inventory'],
    queryFn: () => api.getResources(),
    refetchInterval: 15000,
  });

  const availableProviders = useMemo(() => {
    const set = new Set<string>();
    (resources || []).forEach((r) => set.add(r.provider));
    return Array.from(set).sort();
  }, [resources]);

  const filteredResources = useMemo(
    () =>
      (resources || []).filter((r) => {
        if (selectedCategory !== 'all') {
          if (!CATEGORY_MAP[selectedCategory].providers.includes(r.provider as CloudProvider)) return false;
        }
        if (selectedProvider !== 'all' && r.provider !== selectedProvider) return false;
        if (statusFilter !== 'all' && r.status !== statusFilter) return false;
        if (searchTerm.trim()) {
          const term = searchTerm.toLowerCase();
          const matches =
            r.resource_name.toLowerCase().includes(term) ||
            r.resource_id.toLowerCase().includes(term) ||
            r.region.toLowerCase().includes(term) ||
            (r.ip_address && r.ip_address.includes(term)) ||
            r.provider.toLowerCase().includes(term);
          if (!matches) return false;
        }
        return true;
      }),
    [resources, selectedCategory, selectedProvider, statusFilter, searchTerm]
  );

  const columns: DataTableColumn<CloudResource>[] = [
    {
      key: 'resource',
      header: 'Resource',
      render: (res) => (
        <div>
          <div className="font-semibold text-slate-900">{res.resource_name}</div>
          <div className="text-[11px] text-slate-400 font-mono">{res.resource_id}</div>
        </div>
      ),
    },
    {
      key: 'provider',
      header: 'Provider',
      render: (res) => (
        <div className="flex items-center gap-2">
          <div className="w-5 h-5 rounded-md bg-slate-50 border border-slate-200 flex items-center justify-center shrink-0">
            <ProviderLogo provider={res.provider} size={12} />
          </div>
          <span className="uppercase text-[11px] font-bold text-slate-700">{res.provider}</span>
        </div>
      ),
    },
    {
      key: 'type',
      header: 'Type',
      render: (res) => <span className="text-slate-600 font-medium capitalize">{res.resource_type}</span>,
    },
    {
      key: 'region',
      header: 'Region',
      render: (res) => <span className="text-slate-500 font-mono text-[11px]">{res.region}</span>,
    },
    {
      key: 'status',
      header: 'Status',
      render: (res) => <StatusBadge label={res.status} tone={inferStatusTone(res.status)} dot />,
    },
    {
      key: 'cpu',
      header: 'CPU %',
      render: (res) =>
        res.latest_cpu !== null ? (
          <span className={`font-semibold ${res.latest_cpu >= 70 ? 'text-rose-600' : 'text-slate-800'}`}>
            {res.latest_cpu.toFixed(1)}%
          </span>
        ) : (
          <span className="text-slate-300">—</span>
        ),
    },
    {
      key: 'ram',
      header: 'RAM %',
      render: (res) =>
        res.latest_mem !== null ? (
          <span className={`font-semibold ${res.latest_mem >= 80 ? 'text-amber-600' : 'text-slate-800'}`}>
            {res.latest_mem.toFixed(1)}%
          </span>
        ) : (
          <span className="text-slate-300">—</span>
        ),
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (res) => (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            navigate(`/assistant?resource=${res.id}`);
          }}
          className="cs-btn-secondary h-7 px-2.5 text-[11px]"
        >
          Investigate
        </button>
      ),
    },
  ];

  return (
    <PageContainer>
      <PageHeader
        title="Resource Inventory"
        description="Unified multi-cloud asset directory with live telemetry snapshots and project drilldown."
        actions={
          <>
            <StatusBadge label={`${filteredResources.length} of ${resources?.length || 0} Assets`} tone="neutral" />
            <button
              type="button"
              onClick={() => refetch()}
              disabled={isRefetching}
              className="cs-btn-secondary"
              title="Refresh inventory"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isRefetching ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </>
        }
      />

      <FilterBar
        secondary={
          <>
            <span className="cs-label mr-1">Category:</span>
            {(Object.keys(CATEGORY_MAP) as CloudCategory[]).map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setSelectedCategory(cat)}
                className={`px-3 py-1 rounded-full text-xs font-semibold transition ${
                  selectedCategory === cat
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {CATEGORY_MAP[cat].label}
              </button>
            ))}
          </>
        }
      >
        <SearchInput
          value={searchTerm}
          onChange={setSearchTerm}
          placeholder="Search by name, ID, region, or IP..."
          className="flex-1 max-w-sm"
        />

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={selectedProvider}
            onChange={(e) => setSelectedProvider(e.target.value)}
            aria-label="Filter by provider"
            className="cs-select"
          >
            <option value="all">All Providers</option>
            {availableProviders.map((p) => (
              <option key={p} value={p}>
                {p.toUpperCase()}
              </option>
            ))}
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Filter by status"
            className="cs-select"
          >
            <option value="all">All States</option>
            <option value="running">Running</option>
            <option value="stopped">Stopped</option>
            <option value="warning">Warning</option>
            <option value="degraded">Degraded</option>
          </select>

          <div className="flex items-center p-0.5 rounded-[10px] bg-slate-100 border border-slate-200 h-9">
            <button
              type="button"
              onClick={() => setViewMode('table')}
              className={`px-2 h-7 rounded-[8px] transition ${
                viewMode === 'table' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-400 hover:text-slate-700'
              }`}
              title="Table view"
              aria-label="Table view"
            >
              <List className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              className={`px-2 h-7 rounded-[8px] transition ${
                viewMode === 'grid' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-400 hover:text-slate-700'
              }`}
              title="Grid view"
              aria-label="Grid view"
            >
              <LayoutGrid className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </FilterBar>

      {isLoading ? (
        <LoadingState variant={viewMode === 'table' ? 'table' : 'cards'} />
      ) : viewMode === 'table' ? (
        <DataTable
          columns={columns}
          data={filteredResources}
          rowKey={(r) => r.id}
          onRowClick={setInspectResource}
          selectedKey={inspectResource?.id}
          emptyState={
            <EmptyState
              icon={<Server className="w-6 h-6" />}
              title="No cloud resources found"
              description="Adjust your search and provider filters or connect a cloud account."
            />
          }
        />
      ) : filteredResources.length === 0 ? (
        <EmptyState
          icon={<Server className="w-6 h-6" />}
          title="No cloud resources found"
          description="Adjust your search and provider filters or connect a cloud account."
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredResources.map((res) => (
            <div
              key={res.id}
              onClick={() => setInspectResource(res)}
              className="cs-card-interactive p-5 cursor-pointer space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-center shrink-0">
                    <ProviderLogo provider={res.provider} size={16} />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-xs font-bold text-slate-900 truncate">{res.resource_name}</h3>
                    <p className="text-[11px] text-slate-400 truncate">
                      {res.provider.toUpperCase()} · {res.region}
                    </p>
                  </div>
                </div>
                <StatusBadge label={res.status} tone={inferStatusTone(res.status)} />
              </div>

              <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-100 text-xs">
                <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-100">
                  <span className="text-[10px] text-slate-400 block">CPU</span>
                  <span className="font-semibold text-slate-800">
                    {res.latest_cpu !== null ? `${res.latest_cpu.toFixed(1)}%` : '—'}
                  </span>
                </div>
                <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-100">
                  <span className="text-[10px] text-slate-400 block">Memory</span>
                  <span className="font-semibold text-slate-800">
                    {res.latest_mem !== null ? `${res.latest_mem.toFixed(1)}%` : '—'}
                  </span>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      <SlideOverPanel
        open={inspectResource !== null}
        onClose={() => setInspectResource(null)}
        title={inspectResource?.resource_name || ''}
        subtitle={inspectResource ? `${inspectResource.provider.toUpperCase()} asset` : undefined}
        icon={inspectResource ? <ProviderLogo provider={inspectResource.provider} size={18} /> : undefined}
        footer={
          inspectResource && (
            <>
              <button
                type="button"
                onClick={() => {
                  navigate(`/assistant?resource=${inspectResource.id}`);
                  setInspectResource(null);
                }}
                className="cs-btn-primary w-full"
              >
                <Sparkles className="w-3.5 h-3.5 text-purple-300" />
                Investigate in AI Assistant
              </button>
              <button
                type="button"
                onClick={() => {
                  navigate(inspectResource.project_id ? `/projects/${inspectResource.project_id}/metrics` : '/projects');
                  setInspectResource(null);
                }}
                className="cs-btn-secondary w-full"
              >
                Open Project Metrics Explorer
              </button>
            </>
          )
        }
      >
        {inspectResource && (
          <div className="space-y-3 text-xs">
            <div className="grid grid-cols-3 gap-2">
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-center">
                <span className="text-[10px] text-slate-400 block">CPU</span>
                <span className="font-mono font-bold text-slate-900">
                  {inspectResource.latest_cpu !== null ? `${inspectResource.latest_cpu.toFixed(1)}%` : '—'}
                </span>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-center">
                <span className="text-[10px] text-slate-400 block">Memory</span>
                <span className="font-mono font-bold text-slate-900">
                  {inspectResource.latest_mem !== null ? `${inspectResource.latest_mem.toFixed(1)}%` : '—'}
                </span>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-center">
                <span className="text-[10px] text-slate-400 block">Disk</span>
                <span className="font-mono font-bold text-slate-900">
                  {inspectResource.latest_disk !== null ? `${inspectResource.latest_disk.toFixed(1)}%` : '—'}
                </span>
              </div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
              <span className="text-[10px] text-slate-400 font-medium block">Status &amp; Instance Type</span>
              <span className="font-semibold text-slate-800 uppercase">
                {inspectResource.status} · {inspectResource.instance_type || inspectResource.resource_type}
              </span>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
              <span className="text-[10px] text-slate-400 font-medium block">Resource Identifier</span>
              <span className="font-mono font-semibold text-slate-800 text-[11px] break-all">
                {inspectResource.resource_id}
              </span>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
              <span className="text-[10px] text-slate-400 font-medium block">Region &amp; Datacenter</span>
              <span className="font-semibold text-slate-800">{inspectResource.region}</span>
            </div>
            {inspectResource.ip_address && (
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                <span className="text-[10px] text-slate-400 font-medium block">Endpoint / IP</span>
                <span className="font-mono font-semibold text-slate-800 break-all">{inspectResource.ip_address}</span>
              </div>
            )}
          </div>
        )}
      </SlideOverPanel>
    </PageContainer>
  );
};
