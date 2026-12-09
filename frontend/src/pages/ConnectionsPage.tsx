import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ExternalLink,
  HelpCircle,
  Lock,
  Plus,
  RefreshCw,
  Server,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../services/api';
import { CloudConnection, CloudProvider } from '../types';
import { ProviderLogo } from '../components/ProviderLogos';
import { PageContainer } from '../components/layout/PageContainer';
import { PageHeader } from '../components/layout/PageHeader';
import { StatusBadge, inferStatusTone } from '../components/common/StatusBadge';
import { EmptyState } from '../components/common/EmptyState';
import { LoadingState } from '../components/common/LoadingState';
import { SearchInput } from '../components/common/SearchInput';
import { ConfirmDialog } from '../components/common/ConfirmDialog';
import { useToast } from '../components/common/ToastContainer';

type ProviderCategory = 'all' | 'hyperscale' | 'vps' | 'paas' | 'containers';

interface PlatformMeta {
  id: CloudProvider;
  name: string;
  category: 'hyperscale' | 'vps' | 'paas' | 'containers';
  categoryLabel: string;
  tag: string;
  description: string;
  configHint: string;
  docUrl: string;
}

const PLATFORMS: PlatformMeta[] = [
  {
    id: 'aws',
    name: 'Amazon Web Services',
    category: 'hyperscale',
    categoryLabel: 'Hyperscale Cloud',
    tag: 'Free Tier Available',
    description: 'EC2 instances, CloudWatch metrics, S3, and Cost Explorer.',
    configHint:
      'Generate an IAM Access Key & Secret in AWS Console -> IAM -> Users -> Security Credentials. Requires ReadOnlyAccess or CloudWatchReadOnlyAccess.',
    docUrl: 'https://docs.aws.amazon.com/general/latest/gr/aws-sec-cred-types.html',
  },
  {
    id: 'gcp',
    name: 'Google Cloud Platform',
    category: 'hyperscale',
    categoryLabel: 'Hyperscale Cloud',
    tag: '1M Free Read Calls/Mo',
    description: 'Compute Engine, Cloud Operations Suite, and Cloud Logging.',
    configHint:
      'Create a Service Account in GCP Console -> IAM & Admin -> Service Accounts with "Monitoring Viewer" and "Compute Viewer" roles, then export the JSON key.',
    docUrl: 'https://cloud.google.com/iam/docs/creating-managing-service-account-keys',
  },
  {
    id: 'azure',
    name: 'Microsoft Azure',
    category: 'hyperscale',
    categoryLabel: 'Hyperscale Cloud',
    tag: 'Enterprise & Free Tier',
    description: 'Azure VMs, Azure Monitor Metrics, and Resource Groups.',
    configHint:
      'Register an App in Microsoft Entra ID (Azure AD), generate a Client Secret, and assign the "Reader" role on your Subscription.',
    docUrl: 'https://learn.microsoft.com/en-us/azure/active-directory/develop/howto-create-service-principal-portal',
  },
  {
    id: 'oci',
    name: 'Oracle Cloud (OCI)',
    category: 'hyperscale',
    categoryLabel: 'Hyperscale Cloud',
    tag: 'Always-Free Tier',
    description: 'Always-Free ARM Ampere & AMD micro VMs with free Telemetry.',
    configHint:
      'Copy your Tenancy OCID from OCI Console -> Profile -> Tenancy (format: ocid1.tenancy.oc1..[id]). The Telemetry Monitoring API is 100% free.',
    docUrl: 'https://docs.oracle.com/en-us/iaas/Content/General/Concepts/identifiers.htm',
  },
  {
    id: 'digitalocean',
    name: 'DigitalOcean',
    category: 'vps',
    categoryLabel: 'Developer & VPS',
    tag: 'Free Monitoring API',
    description: 'Droplets, App Platform, and free 1-minute do-agent CPU/Memory metrics.',
    configHint:
      'Generate a Personal Access Token in DigitalOcean Dashboard -> API -> Generate New Token with "Read" scope.',
    docUrl: 'https://docs.digitalocean.com/reference/api/api-reference/#section/Authentication',
  },
  {
    id: 'hetzner',
    name: 'Hetzner Cloud',
    category: 'vps',
    categoryLabel: 'Developer & VPS',
    tag: 'Free REST API',
    description: 'High-performance cloud servers, live status, and CPU time-series metrics.',
    configHint:
      'In Hetzner Cloud Console -> Select Project -> Security -> API Tokens -> Generate API Token with "Read" permissions.',
    docUrl: 'https://docs.hetzner.cloud/#getting-started',
  },
  {
    id: 'render',
    name: 'Render',
    category: 'paas',
    categoryLabel: 'PaaS & Serverless',
    tag: 'Free Web Services',
    description: 'Web services, static sites, background workers, and PostgreSQL.',
    configHint:
      'Generate an All-Access API Key (or Scoped Key with Owners: Read, Services: Read, and Postgres/KeyValue: Read) in Render Dashboard -> Account Settings -> API Keys.',
    docUrl: 'https://render.com/docs/api',
  },
  {
    id: 'cloudflare',
    name: 'Cloudflare',
    category: 'paas',
    categoryLabel: 'PaaS & Serverless',
    tag: '100K Free Req/Day',
    description: 'Edge Worker scripts, Pages projects, request volume, and execution CPU time.',
    configHint:
      'Requires your Account ID (from dashboard sidebar) and an API Token with "Account.Workers Scripts: Read" and "Account.Analytics: Read" permissions.',
    docUrl: 'https://developers.cloudflare.com/fundamentals/api/get-started/create-token/',
  },
  {
    id: 'vercel',
    name: 'Vercel',
    category: 'paas',
    categoryLabel: 'PaaS & Serverless',
    tag: 'Free Hobby Tier',
    description: 'Frontend Next.js/React apps, deployment preview statuses, and serverless functions.',
    configHint:
      'Generate a Personal Access Token in Vercel Dashboard -> Account Settings -> Tokens -> Create.',
    docUrl: 'https://vercel.com/docs/rest-api#creating-an-api-token',
  },
  {
    id: 'supabase',
    name: 'Supabase',
    category: 'paas',
    categoryLabel: 'PaaS & Serverless',
    tag: 'Managed Postgres',
    description: 'Managed PostgreSQL database health, SQL statistics, connections, and storage.',
    configHint:
      'Generate an Access Token in Supabase Dashboard -> Account -> Access Tokens -> Generate New Token.',
    docUrl: 'https://supabase.com/docs/reference/api/introduction',
  },
  {
    id: 'flyio',
    name: 'Fly.io',
    category: 'paas',
    categoryLabel: 'PaaS & Serverless',
    tag: 'MicroVM Architecture',
    description: 'Global Firecracker microVMs, app health, and machine states.',
    configHint:
      'Generate an auth token via flyctl (`fly auth token`) or via your Fly.io user account settings.',
    docUrl: 'https://fly.io/docs/machines/api/',
  },
  {
    id: 'docker',
    name: 'Docker Engine',
    category: 'containers',
    categoryLabel: 'Containers & Servers',
    tag: 'Local / Remote',
    description: 'Inspect live container CPU %, memory %, network I/O, and container health.',
    configHint:
      'Uses Windows Named Pipe or http://127.0.0.1:2375. On Docker Desktop (Windows/Mac), ensure Docker Desktop is running (optionally expose daemon TCP on 2375).',
    docUrl: 'https://docs.docker.com/engine/api/v1.43/',
  },
  {
    id: 'kubernetes',
    name: 'Kubernetes Cluster',
    category: 'containers',
    categoryLabel: 'Containers & Servers',
    tag: 'K3s / Minikube / EKS',
    description: 'Cluster Nodes, Pods health, and K8s Metrics Server utilization.',
    configHint:
      'Default local server: https://127.0.0.1:6443. Provide a ServiceAccount Bearer Token or local cluster endpoint.',
    docUrl: 'https://kubernetes.io/docs/reference/using-api/',
  },
  {
    id: 'private',
    name: 'Linux & Bare-Metal Server',
    category: 'containers',
    categoryLabel: 'Containers & Servers',
    tag: 'Prometheus Node Exporter',
    description: 'Scrapes standard Prometheus Node Exporter on Linux servers and homelabs.',
    configHint:
      'Install prometheus-node-exporter on your Linux node (`sudo apt install prometheus-node-exporter`). Endpoint defaults to http://127.0.0.1:9100/metrics.',
    docUrl: 'https://prometheus.io/docs/guides/node-exporter/',
  },
];

export const ConnectionsPage: React.FC = () => {
  const queryClient = useQueryClient();
  const { pushToast } = useToast();
  const [selectedCategory, setSelectedCategory] = useState<ProviderCategory>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [showAddModal, setShowAddModal] = useState<boolean>(false);
  const [selectedPlatform, setSelectedPlatform] = useState<CloudProvider>('aws');
  const [testResult, setTestResult] = useState<Record<string, any>>({});
  const [syncStatus, setSyncStatus] = useState<Record<string, string>>({});
  const [syncResult, setSyncResult] = useState<Record<string, any>>({});
  const [pendingDelete, setPendingDelete] = useState<CloudConnection | null>(null);

  const [formData, setFormData] = useState<Record<string, string>>({
    name: '',
    aws_access_key_id: '',
    aws_secret_access_key: '',
    aws_session_token: '',
    role_arn: '',
    region: 'us-east-1',
    project_id: '',
    service_account_json: '',
    subscription_id: '',
    tenant_id: '',
    client_id: '',
    client_secret: '',
    tenancy_ocid: '',
    user_ocid: '',
    fingerprint: '',
    private_key: '',
    api_token: '',
    api_key: '',
    account_id: '',
    team_id: '',
    daemon_url: 'http://127.0.0.1:2375',
    api_server_url: 'https://127.0.0.1:6443',
    bearer_token: '',
    namespace: 'default',
    endpoint_url: 'http://127.0.0.1:9100/metrics',
    auth_token: '',
  });

  const { data: connections, isLoading } = useQuery({
    queryKey: ['connections-list'],
    queryFn: () => api.getConnections(),
  });

  const createConnMutation = useMutation({
    mutationFn: async () => {
      const p = selectedPlatform;
      if (p === 'aws') {
        return api.createAWSConnection({
          name: formData.name,
          aws_access_key_id: formData.aws_access_key_id,
          aws_secret_access_key: formData.aws_secret_access_key,
          aws_session_token: formData.aws_session_token || undefined,
          role_arn: formData.role_arn || undefined,
          region: formData.region || 'us-east-1',
        });
      }
      if (p === 'gcp') {
        return api.createGCPConnection({
          name: formData.name,
          project_id: formData.project_id,
          service_account_json: formData.service_account_json || undefined,
          region: formData.region || 'us-central1',
        });
      }
      if (p === 'azure') {
        return api.createAzureConnection({
          name: formData.name,
          subscription_id: formData.subscription_id,
          tenant_id: formData.tenant_id,
          client_id: formData.client_id,
          client_secret: formData.client_secret,
          region: formData.region || 'eastus',
        });
      }
      if (p === 'oci') {
        return api.createOCIConnection({
          name: formData.name,
          tenancy_ocid: formData.tenancy_ocid,
          user_ocid: formData.user_ocid || undefined,
          fingerprint: formData.fingerprint || undefined,
          private_key: formData.private_key || undefined,
          region: formData.region || 'us-ashburn-1',
        });
      }
      if (p === 'digitalocean') {
        return api.createDigitalOceanConnection({
          name: formData.name,
          api_token: formData.api_token,
        });
      }
      if (p === 'hetzner') {
        return api.createHetznerConnection({
          name: formData.name,
          api_token: formData.api_token,
        });
      }
      if (p === 'render') {
        return api.createRenderConnection({
          name: formData.name,
          api_key: formData.api_key || formData.api_token,
        });
      }
      if (p === 'cloudflare') {
        return api.createCloudflareConnection({
          name: formData.name,
          api_token: formData.api_token,
          account_id: formData.account_id,
        });
      }
      if (p === 'vercel') {
        return api.createVercelConnection({
          name: formData.name,
          api_token: formData.api_token,
          team_id: formData.team_id || undefined,
        });
      }
      if (p === 'supabase') {
        return api.createSupabaseConnection({
          name: formData.name,
          api_token: formData.api_token,
        });
      }
      if (p === 'flyio') {
        return api.createFlyioConnection({
          name: formData.name,
          api_token: formData.api_token,
        });
      }
      if (p === 'docker') {
        return api.createDockerConnection({
          name: formData.name,
          daemon_url: formData.daemon_url,
          tls_verify: false,
        });
      }
      if (p === 'kubernetes') {
        return api.createKubernetesConnection({
          name: formData.name,
          api_server_url: formData.api_server_url,
          bearer_token: formData.bearer_token || undefined,
          namespace: formData.namespace || 'default',
        });
      }
      return api.createPrivateConnection({
        name: formData.name,
        endpoint_url: formData.endpoint_url,
        auth_token: formData.auth_token || undefined,
        region: 'on-premise',
      });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries();
      setShowAddModal(false);
      setFormData((prev) => ({ ...prev, name: '' }));
      pushToast({
        tone: 'success',
        title: 'Cloud connection added',
        description: 'Credentials stored in encrypted local vault and queued for sync.',
      });
    },
    onError: (err: any) => {
      pushToast({
        tone: 'error',
        title: 'Connection verification failed',
        description: err?.message || 'Unable to verify platform credentials.',
      });
    },
  });

  const deleteConnMutation = useMutation({
    mutationFn: (id: string) => api.deleteConnection(id),
    onSuccess: async () => {
      const removedName = pendingDelete?.name;
      setPendingDelete(null);
      await queryClient.invalidateQueries();
      pushToast({
        tone: 'info',
        title: 'Connection removed',
        description: removedName ? `${removedName} disconnected.` : undefined,
      });
    },
  });

  const testConnMutation = useMutation({
    mutationFn: (id: string) => api.testConnection(id),
    onSuccess: async (data, id) => {
      setTestResult((prev) => ({ ...prev, [id]: data }));
      await queryClient.invalidateQueries();
      pushToast({
        tone: data?.status === 'success' ? 'success' : 'error',
        title: data?.status === 'success' ? 'Connection verified' : 'Connection check failed',
        description: data?.error || undefined,
      });
    },
  });

  const syncConnMutation = useMutation({
    mutationFn: (id: string) => {
      setSyncStatus((prev) => ({ ...prev, [id]: 'Syncing...' }));
      return api.syncConnection(id);
    },
    onSuccess: async (data, id) => {
      setSyncResult((prev) => ({ ...prev, [id]: data }));
      setSyncStatus((prev) => ({ ...prev, [id]: data?.status === 'success' ? 'Synced' : 'Retry Sync' }));
      await queryClient.invalidateQueries();
      pushToast({
        tone: data?.status === 'success' ? 'success' : 'error',
        title: data?.status === 'success' ? 'Sync complete' : 'Sync reported error',
        description:
          data?.status === 'success'
            ? `Discovered ${data?.discovered_count ?? 0} resource(s), ingested ${data?.metrics_ingested ?? 0} sample(s).`
            : data?.error || 'Synchronization failed.',
      });
    },
    onError: (err: any, id) => {
      setSyncResult((prev) => ({ ...prev, [id]: { status: 'error', error: err?.message || 'Sync failed' } }));
      setSyncStatus((prev) => ({ ...prev, [id]: 'Retry Sync' }));
    },
  });

  const filteredPlatforms = PLATFORMS.filter((plat) => {
    const matchesCategory = selectedCategory === 'all' || plat.category === selectedCategory;
    const q = searchQuery.toLowerCase();
    const matchesSearch =
      plat.name.toLowerCase().includes(q) ||
      plat.id.toLowerCase().includes(q) ||
      plat.tag.toLowerCase().includes(q);
    return matchesCategory && matchesSearch;
  });

  const currentPlatformMeta = PLATFORMS.find((p) => p.id === selectedPlatform) || PLATFORMS[0];

  return (
    <PageContainer>
      <PageHeader
        title="Cloud Connections"
        description="Configure authenticated cloud providers, PaaS accounts, and container runtimes in your local vault."
        actions={
          <button
            type="button"
            onClick={() => setShowAddModal(true)}
            className="cs-btn-primary"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Cloud Connection
          </button>
        }
      />

      <div className="cs-card p-4 bg-emerald-50/70 border-emerald-200 flex items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-xl bg-emerald-100 flex items-center justify-center text-emerald-700 shrink-0">
            <Lock className="w-4 h-4" />
          </div>
          <div>
            <span className="text-xs font-bold text-emerald-950 block">Zero-Cloud-Leak Vault Security</span>
            <p className="text-xs text-emerald-800 mt-0.5 leading-relaxed">
              API tokens, session secrets, and private keys are encrypted in your native OS Keyring / AES-256 vault and never leave your machine.
            </p>
          </div>
        </div>
        <div className="hidden md:flex shrink-0">
          <StatusBadge
            label="Local Vault Encrypted"
            tone="healthy"
            icon={<ShieldCheck className="w-3 h-3" />}
          />
        </div>
      </div>

      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="cs-section-title">Active Connected Platforms</h3>
          <StatusBadge label={`${connections?.length || 0} configured`} tone="neutral" />
        </div>

        {isLoading ? (
          <LoadingState variant="cards" count={3} />
        ) : connections && connections.length > 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {connections.map((conn) => {
              const meta = PLATFORMS.find((p) => p.id === conn.provider);
              return (
                <div key={conn.id} className="cs-card p-5 space-y-4 flex flex-col justify-between">
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-9 h-9 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-center shrink-0">
                          <ProviderLogo provider={conn.provider} size={20} />
                        </div>
                        <div className="min-w-0">
                          <h4 className="font-semibold text-slate-900 text-xs truncate">{conn.name}</h4>
                          <span className="text-[11px] text-slate-500 block truncate">
                            {meta?.name || conn.provider.toUpperCase()}
                          </span>
                        </div>
                      </div>

                      <StatusBadge
                        label={conn.status}
                        tone={inferStatusTone(conn.status)}
                        dot
                      />
                    </div>

                    <div className="text-[11px] text-slate-600 space-y-1.5 font-mono bg-slate-50 p-3 rounded-xl border border-slate-200/80">
                      <div className="truncate">
                        <span className="text-slate-400">ID / Target: </span>
                        <span className="text-slate-900 font-semibold">{conn.account_id}</span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span>
                          <span className="text-slate-400">Region: </span>
                          <span className="text-slate-700">{conn.region || 'global'}</span>
                        </span>
                        <span className="text-slate-800 font-semibold">
                          {conn.resource_count ?? 0} {(conn.resource_count ?? 0) === 1 ? 'asset' : 'assets'}
                        </span>
                      </div>
                      {conn.last_sync_at && (
                        <div className="text-[10px] text-slate-400">
                          Last sync: {new Date(conn.last_sync_at).toLocaleTimeString()}
                        </div>
                      )}
                    </div>
                  </div>

                  {(testResult[conn.id] || syncResult[conn.id] || conn.last_error) && (
                    <div className="space-y-1.5">
                      {testResult[conn.id] && (
                        <div
                          className={`p-2.5 rounded-xl text-[11px] font-mono border break-words ${
                            testResult[conn.id].status === 'success'
                              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                              : 'bg-rose-50 border-rose-200 text-rose-800'
                          }`}
                        >
                          {testResult[conn.id].status === 'success'
                            ? 'Connection verified successfully'
                            : testResult[conn.id].error || 'Validation failed'}
                        </div>
                      )}
                      {syncResult[conn.id] && (
                        <div
                          className={`p-2.5 rounded-xl text-[11px] font-mono border break-words ${
                            syncResult[conn.id].status === 'success'
                              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                              : 'bg-rose-50 border-rose-200 text-rose-800'
                          }`}
                        >
                          {syncResult[conn.id].status === 'success'
                            ? `Discovered ${syncResult[conn.id].discovered_count ?? 0} resource(s) · ${syncResult[conn.id].metrics_ingested ?? 0} metric sample(s)`
                            : syncResult[conn.id].error || 'Sync failed'}
                        </div>
                      )}
                      {!testResult[conn.id] && !syncResult[conn.id] && conn.last_error && (
                        <div className="p-2.5 rounded-xl text-[11px] font-mono border bg-rose-50 border-rose-200 text-rose-800 break-words">
                          {conn.last_error}
                        </div>
                      )}
                    </div>
                  )}

                  <div className="flex items-center justify-between pt-3 border-t border-slate-100">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => testConnMutation.mutate(conn.id)}
                        disabled={testConnMutation.isPending}
                        className="cs-btn-secondary !h-8 !px-3"
                      >
                        Test
                      </button>
                      <button
                        type="button"
                        onClick={() => syncConnMutation.mutate(conn.id)}
                        disabled={syncConnMutation.isPending}
                        className="cs-btn-secondary !h-8 !px-3"
                      >
                        <RefreshCw
                          className={`w-3 h-3 ${syncStatus[conn.id] === 'Syncing...' ? 'animate-spin' : ''}`}
                        />
                        {syncStatus[conn.id] || 'Sync'}
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() => setPendingDelete(conn)}
                      className="h-8 w-8 inline-flex items-center justify-center text-slate-400 hover:text-rose-600 rounded-lg hover:bg-rose-50 transition"
                      title="Delete connection"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <EmptyState
            icon={<Server className="w-6 h-6" />}
            title="No active cloud connections"
            description="Connect AWS, GCP, Azure, Supabase, Render, or local Docker/Kubernetes infrastructure to discover projects and stream telemetry."
            action={
              <button type="button" onClick={() => setShowAddModal(true)} className="cs-btn-primary">
                <Plus className="w-3.5 h-3.5" />
                Add Your First Connection
              </button>
            }
          />
        )}
      </div>

      {showAddModal && (
        <div className="fixed inset-0 bg-slate-900/35 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-3xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-5 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-100 pb-4">
              <div>
                <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <Plus className="w-4 h-4 text-slate-900" />
                  Connect Cloud Platform or Infrastructure
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Select a provider below to store encrypted credentials in your local vault.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg hover:bg-slate-100 transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 border-b border-slate-100 pb-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  {[
                    { id: 'all', label: 'All Platforms' },
                    { id: 'hyperscale', label: 'Hyperscale' },
                    { id: 'vps', label: 'VPS' },
                    { id: 'paas', label: 'PaaS' },
                    { id: 'containers', label: 'Containers' },
                  ].map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setSelectedCategory(cat.id as ProviderCategory)}
                      className={`h-8 px-3 rounded-lg text-xs font-semibold transition ${
                        selectedCategory === cat.id
                          ? 'bg-slate-900 text-white'
                          : 'bg-slate-50 text-slate-600 hover:bg-slate-100 border border-slate-200'
                      }`}
                    >
                      {cat.label}
                    </button>
                  ))}
                </div>
                <SearchInput
                  value={searchQuery}
                  onChange={setSearchQuery}
                  placeholder="Filter providers..."
                  className="sm:w-52"
                />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5 max-h-48 overflow-y-auto p-0.5">
                {filteredPlatforms.map((plat) => {
                  const isSelected = selectedPlatform === plat.id;
                  return (
                    <button
                      key={plat.id}
                      type="button"
                      onClick={() => {
                        setSelectedPlatform(plat.id);
                        createConnMutation.reset();
                        setFormData((prev) => ({ ...prev, name: plat.name }));
                      }}
                      className={`p-3 rounded-xl border text-left transition flex flex-col justify-between gap-2 ${
                        isSelected
                          ? 'bg-slate-50 border-slate-900 ring-1 ring-slate-900'
                          : 'bg-white border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <ProviderLogo provider={plat.id} size={18} />
                        <StatusBadge label={plat.categoryLabel.split(' ')[0]} tone="neutral" />
                      </div>
                      <div className="min-w-0">
                        <span className="font-semibold text-xs text-slate-900 block truncate">
                          {plat.name}
                        </span>
                        <span className="text-[10px] text-slate-500 block truncate">{plat.tag}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-2xl p-5 space-y-4">
              <div className="flex items-center justify-between border-b border-slate-200 pb-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <ProviderLogo provider={currentPlatformMeta.id} size={22} />
                  <div className="min-w-0">
                    <h4 className="text-xs font-bold text-slate-900 truncate">
                      {currentPlatformMeta.name}
                    </h4>
                    <span className="text-[11px] text-slate-500 block truncate">
                      {currentPlatformMeta.description}
                    </span>
                  </div>
                </div>
                <a
                  href={currentPlatformMeta.docUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-xs text-blue-600 hover:text-blue-800 inline-flex items-center gap-1 font-semibold shrink-0"
                >
                  Docs
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>

              <div className="p-3 rounded-xl bg-blue-50/80 border border-blue-200 text-xs text-blue-900 flex items-start gap-2.5 leading-relaxed">
                <HelpCircle className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
                <div>
                  <span className="font-semibold block mb-0.5 text-blue-950">How to get credentials:</span>
                  <p className="text-[11px] text-blue-800">{currentPlatformMeta.configHint}</p>
                </div>
              </div>

              <div className="space-y-3 text-xs">
                <div>
                  <label className="cs-label block mb-1.5">Connection Display Name</label>
                  <input
                    type="text"
                    value={formData.name}
                    onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                    placeholder={`e.g. Production ${currentPlatformMeta.name}`}
                    className="cs-input w-full"
                  />
                </div>

                {selectedPlatform === 'aws' && (
                  <div className="space-y-3">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div>
                        <label className="cs-label block mb-1.5">AWS Access Key ID</label>
                        <input
                          type="text"
                          placeholder="AKIAIOSFODNN7EXAMPLE"
                          value={formData.aws_access_key_id}
                          onChange={(e) => setFormData({ ...formData, aws_access_key_id: e.target.value })}
                          className="cs-input w-full font-mono"
                        />
                      </div>
                      <div>
                        <label className="cs-label block mb-1.5">AWS Secret Access Key</label>
                        <input
                          type="password"
                          placeholder="••••••••••••••••••••"
                          value={formData.aws_secret_access_key}
                          onChange={(e) =>
                            setFormData({ ...formData, aws_secret_access_key: e.target.value })
                          }
                          className="cs-input w-full font-mono"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="cs-label block mb-1.5">Region</label>
                      <input
                        type="text"
                        value={formData.region}
                        onChange={(e) => setFormData({ ...formData, region: e.target.value })}
                        placeholder="us-east-1"
                        className="cs-input w-full font-mono"
                      />
                    </div>
                  </div>
                )}

                {selectedPlatform === 'gcp' && (
                  <div className="space-y-3">
                    <div>
                      <label className="cs-label block mb-1.5">GCP Project ID</label>
                      <input
                        type="text"
                        placeholder="my-gcp-project-12345"
                        value={formData.project_id}
                        onChange={(e) => setFormData({ ...formData, project_id: e.target.value })}
                        className="cs-input w-full font-mono"
                      />
                    </div>
                    <div>
                      <label className="cs-label block mb-1.5">Service Account JSON Content</label>
                      <textarea
                        rows={3}
                        placeholder='{"type": "service_account", "project_id": ...}'
                        value={formData.service_account_json}
                        onChange={(e) => setFormData({ ...formData, service_account_json: e.target.value })}
                        className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-slate-900 font-mono text-[11px] focus:outline-none focus:border-slate-400"
                      />
                    </div>
                  </div>
                )}

                {selectedPlatform === 'azure' && (
                  <div className="space-y-3">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div>
                        <label className="cs-label block mb-1.5">Subscription ID</label>
                        <input
                          type="text"
                          placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
                          value={formData.subscription_id}
                          onChange={(e) => setFormData({ ...formData, subscription_id: e.target.value })}
                          className="cs-input w-full font-mono"
                        />
                      </div>
                      <div>
                        <label className="cs-label block mb-1.5">Tenant ID</label>
                        <input
                          type="text"
                          placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
                          value={formData.tenant_id}
                          onChange={(e) => setFormData({ ...formData, tenant_id: e.target.value })}
                          className="cs-input w-full font-mono"
                        />
                      </div>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div>
                        <label className="cs-label block mb-1.5">Client (App) ID</label>
                        <input
                          type="text"
                          value={formData.client_id}
                          onChange={(e) => setFormData({ ...formData, client_id: e.target.value })}
                          className="cs-input w-full font-mono"
                        />
                      </div>
                      <div>
                        <label className="cs-label block mb-1.5">Client Secret</label>
                        <input
                          type="password"
                          value={formData.client_secret}
                          onChange={(e) => setFormData({ ...formData, client_secret: e.target.value })}
                          className="cs-input w-full font-mono"
                        />
                      </div>
                    </div>
                  </div>
                )}

                {selectedPlatform === 'oci' && (
                  <div className="space-y-3">
                    <div>
                      <label className="cs-label block mb-1.5">Tenancy OCID</label>
                      <input
                        type="text"
                        placeholder="ocid1.tenancy.oc1..aaaaaaaaxxxxxxxxxxxxxxxxx"
                        value={formData.tenancy_ocid}
                        onChange={(e) => setFormData({ ...formData, tenancy_ocid: e.target.value })}
                        className="cs-input w-full font-mono"
                      />
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div>
                        <label className="cs-label block mb-1.5">Region</label>
                        <input
                          type="text"
                          placeholder="us-ashburn-1, eu-frankfurt-1"
                          value={formData.region}
                          onChange={(e) => setFormData({ ...formData, region: e.target.value })}
                          className="cs-input w-full font-mono"
                        />
                      </div>
                      <div>
                        <label className="cs-label block mb-1.5">User OCID (Optional)</label>
                        <input
                          type="text"
                          placeholder="ocid1.user.oc1..aaaaaaaaxxxxx"
                          value={formData.user_ocid}
                          onChange={(e) => setFormData({ ...formData, user_ocid: e.target.value })}
                          className="cs-input w-full font-mono"
                        />
                      </div>
                    </div>
                  </div>
                )}

                {['digitalocean', 'hetzner', 'supabase', 'flyio', 'vercel'].includes(selectedPlatform) && (
                  <div>
                    <label className="cs-label block mb-1.5">Personal Access Token / API Token</label>
                    <input
                      type="password"
                      placeholder="Bearer token or API key"
                      value={formData.api_token}
                      onChange={(e) => setFormData({ ...formData, api_token: e.target.value })}
                      className="cs-input w-full font-mono"
                    />
                  </div>
                )}

                {selectedPlatform === 'render' && (
                  <div>
                    <label className="cs-label block mb-1.5">Render API Key</label>
                    <input
                      type="password"
                      placeholder="rnd_xxxxxxxxxxxxxxxxxxxxxxxx"
                      value={formData.api_key}
                      onChange={(e) => setFormData({ ...formData, api_key: e.target.value })}
                      className="cs-input w-full font-mono"
                    />
                  </div>
                )}

                {selectedPlatform === 'cloudflare' && (
                  <div className="space-y-3">
                    <div>
                      <label className="cs-label block mb-1.5">Cloudflare Account ID</label>
                      <input
                        type="text"
                        placeholder="e.g. 1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d"
                        value={formData.account_id}
                        onChange={(e) => setFormData({ ...formData, account_id: e.target.value })}
                        className="cs-input w-full font-mono"
                      />
                    </div>
                    <div>
                      <label className="cs-label block mb-1.5">Cloudflare API Token</label>
                      <input
                        type="password"
                        placeholder="API Token with Workers & Analytics Read permissions"
                        value={formData.api_token}
                        onChange={(e) => setFormData({ ...formData, api_token: e.target.value })}
                        className="cs-input w-full font-mono"
                      />
                    </div>
                  </div>
                )}

                {selectedPlatform === 'docker' && (
                  <div>
                    <label className="cs-label block mb-1.5">Docker Daemon URL / Socket</label>
                    <input
                      type="text"
                      value={formData.daemon_url}
                      onChange={(e) => setFormData({ ...formData, daemon_url: e.target.value })}
                      placeholder="http://127.0.0.1:2375"
                      className="cs-input w-full font-mono"
                    />
                    <span className="text-[11px] text-slate-500 mt-1 block">
                      Windows Named Pipe supported automatically · TCP: http://127.0.0.1:2375
                    </span>
                  </div>
                )}

                {selectedPlatform === 'kubernetes' && (
                  <div className="space-y-3">
                    <div>
                      <label className="cs-label block mb-1.5">Kubernetes API Server URL</label>
                      <input
                        type="text"
                        value={formData.api_server_url}
                        onChange={(e) => setFormData({ ...formData, api_server_url: e.target.value })}
                        placeholder="https://127.0.0.1:6443"
                        className="cs-input w-full font-mono"
                      />
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div>
                        <label className="cs-label block mb-1.5">Bearer Token (ServiceAccount)</label>
                        <input
                          type="password"
                          placeholder="Optional for local development clusters"
                          value={formData.bearer_token}
                          onChange={(e) => setFormData({ ...formData, bearer_token: e.target.value })}
                          className="cs-input w-full font-mono"
                        />
                      </div>
                      <div>
                        <label className="cs-label block mb-1.5">Namespace</label>
                        <input
                          type="text"
                          value={formData.namespace}
                          onChange={(e) => setFormData({ ...formData, namespace: e.target.value })}
                          placeholder="default"
                          className="cs-input w-full font-mono"
                        />
                      </div>
                    </div>
                  </div>
                )}

                {selectedPlatform === 'private' && (
                  <div className="space-y-3">
                    <div>
                      <label className="cs-label block mb-1.5">Prometheus Node Exporter URL</label>
                      <input
                        type="text"
                        value={formData.endpoint_url}
                        onChange={(e) => setFormData({ ...formData, endpoint_url: e.target.value })}
                        placeholder="http://192.168.1.100:9100/metrics"
                        className="cs-input w-full font-mono"
                      />
                    </div>
                    <div>
                      <label className="cs-label block mb-1.5">Bearer Auth Token (Optional)</label>
                      <input
                        type="password"
                        value={formData.auth_token}
                        onChange={(e) => setFormData({ ...formData, auth_token: e.target.value })}
                        placeholder="Optional HTTP bearer token if protected"
                        className="cs-input w-full font-mono"
                      />
                    </div>
                  </div>
                )}
              </div>

              {createConnMutation.isError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs">
                  {(createConnMutation.error as any)?.message || 'Failed to save connection.'}
                </div>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="cs-btn-secondary"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => createConnMutation.mutate()}
                  disabled={createConnMutation.isPending || !formData.name.trim()}
                  className="cs-btn-primary"
                >
                  {createConnMutation.isPending ? 'Verifying...' : 'Save & Connect Platform'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="Remove Cloud Connection"
        description={`Disconnect "${pendingDelete?.name}" (${pendingDelete?.provider?.toUpperCase()})? Its stored credentials will be removed from the local vault.`}
        confirmLabel="Remove Connection"
        danger
        loading={deleteConnMutation.isPending}
        onConfirm={() => pendingDelete && deleteConnMutation.mutate(pendingDelete.id)}
        onCancel={() => setPendingDelete(null)}
      />
    </PageContainer>
  );
};
