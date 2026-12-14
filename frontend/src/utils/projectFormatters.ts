import { CloudProject, ProjectResourceSummary } from '../types';

export function parseUtcDate(isoString?: string | null): Date | null {
  if (!isoString) return null;
  const trimmed = isoString.trim();
  if (!trimmed) return null;
  const hasZone = /([zZ]|[+-]\d{2}:?\d{2})$/.test(trimmed);
  const normalized = hasZone ? trimmed : `${trimmed.replace(' ', 'T')}Z`;
  const date = new Date(normalized);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function formatRelativeTime(isoString?: string | null): string {
  if (!isoString) return 'Never synced';
  const date = parseUtcDate(isoString);
  if (!date) return 'Unknown';
  const diffSec = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  return `${diffDays}d ago`;
}

export function formatUtcTimestamp(isoString?: string | null): string {
  if (!isoString) return 'Never';
  const date = parseUtcDate(isoString);
  if (!date) return isoString;
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

const STOPPED_RESOURCE_STATUSES = new Set(['stopped', 'paused', 'inactive', 'terminated', 'suspended']);
const RUNNING_RESOURCE_STATUSES = new Set(['running', 'ready', 'warning', 'degraded', 'healthy', 'active']);
const ERROR_RESOURCE_STATUSES = new Set(['error', 'critical', 'unhealthy', 'failed']);

export type ComputeMetricKind = 'cpu' | 'memory' | 'disk' | 'network';

export function getComputeMetricStatus(
  kind: ComputeMetricKind,
  project: CloudProject,
  resources: ProjectResourceSummary[],
  timeRange: string
): { value: string; subtext: string } {
  const total = resources.length;
  if (total === 0) {
    return { value: 'No resources', subtext: 'No discovered resources' };
  }

  const connStatus = (project.connection_status || '').toLowerCase();
  if (connStatus === 'error') {
    return { value: 'Sync error', subtext: 'Check connection credentials' };
  }
  if (connStatus === 'disconnected') {
    return { value: 'Disconnected', subtext: 'Connection is disconnected' };
  }

  const runningCount = resources.filter((r) => RUNNING_RESOURCE_STATUSES.has((r.status || '').toLowerCase())).length;
  const stoppedCount = resources.filter((r) => STOPPED_RESOURCE_STATUSES.has((r.status || '').toLowerCase())).length;
  const errorCount = resources.filter((r) => ERROR_RESOURCE_STATUSES.has((r.status || '').toLowerCase())).length;
  const collectedCount = resources.filter((r) => Boolean(r.last_collected_at)).length;

  if (runningCount === 0 && stoppedCount > 0) {
    return {
      value: 'Stopped',
      subtext: `${stoppedCount} of ${total} resource${total === 1 ? '' : 's'} stopped`,
    };
  }
  if (runningCount === 0 && errorCount > 0) {
    return {
      value: 'Unhealthy',
      subtext: `${errorCount} resource${errorCount === 1 ? '' : 's'} in error state`,
    };
  }
  if (collectedCount === 0) {
    return {
      value: 'Pending poll',
      subtext: 'Awaiting first metric collection',
    };
  }

  const provider = (project.provider || '').toLowerCase();
  if (['aws', 'azure', 'gcp'].includes(provider) && (kind === 'memory' || kind === 'disk')) {
    return {
      value: 'Agent required',
      subtext: `Requires host ${kind} agent`,
    };
  }

  return {
    value: 'Idle',
    subtext:
      kind === 'network'
        ? `No traffic in ${timeRange} · ${runningCount} running`
        : `${runningCount} running · 0 samples in ${timeRange}`,
  };
}

export function formatResourceMetricCell(
  value: number | null | undefined,
  kind: 'cpu' | 'memory' | 'disk',
  resource: ProjectResourceSummary,
  provider: string
): string {
  if (value !== null && value !== undefined) {
    return `${value.toFixed(1)}%`;
  }
  const st = (resource.status || '').toLowerCase();
  if (STOPPED_RESOURCE_STATUSES.has(st)) {
    return st === 'paused' ? 'Paused' : 'Stopped';
  }
  if (ERROR_RESOURCE_STATUSES.has(st)) {
    return 'Error';
  }
  if (!resource.last_collected_at) {
    return 'Pending poll';
  }
  if (['aws', 'azure', 'gcp'].includes((provider || '').toLowerCase()) && (kind === 'memory' || kind === 'disk')) {
    return 'Agent required';
  }
  return 'Idle';
}

const RESOURCE_TYPE_LABELS: Record<string, string> = {
  virtual_machine: 'Virtual Machine',
  ec2_instance: 'EC2 Instance',
  compute_instance: 'Compute Instance',
  droplet: 'Droplet',
  server: 'Cloud Server',
  private_host: 'Private Server',
  managed_postgres: 'Managed PostgreSQL',
  managed_database: 'Managed Database',
  postgresql: 'PostgreSQL',
  supabase_project: 'Supabase PostgreSQL',
  redis_key_value: 'Redis Key-Value',
  web_service: 'Web Service',
  static_site: 'Static Site',
  private_service: 'Private Service',
  background_worker: 'Background Worker',
  cron_job: 'Cron Job',
  vercel_project: 'Vercel Deployment',
  serverless_function: 'Serverless Function',
  container: 'Container',
  pod: 'Kubernetes Pod',
  deployment: 'Deployment',
  fly_machine: 'Fly Machine',
  dns_zone: 'DNS Zone',
  worker_script: 'Edge Worker',
};

export function formatResourceTypeLabel(resourceType?: string | null): string {
  if (!resourceType) return 'Resource';
  const key = resourceType.toLowerCase();
  if (RESOURCE_TYPE_LABELS[key]) return RESOURCE_TYPE_LABELS[key];
  return resourceType
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export type ResourceCategory = 'database' | 'web' | 'container' | 'serverless' | 'compute';

export function getResourceCategory(resourceType?: string | null, provider?: string | null): ResourceCategory {
  const rt = (resourceType || '').toLowerCase();
  const prov = (provider || '').toLowerCase();
  if (
    prov === 'supabase' ||
    ['managed_postgres', 'managed_database', 'postgresql', 'supabase_project', 'redis_key_value'].includes(rt)
  ) {
    return 'database';
  }
  if (['web_service', 'static_site', 'private_service', 'background_worker', 'cron_job', 'vercel_project', 'worker_script', 'dns_zone'].includes(rt)) {
    return 'web';
  }
  if (['container', 'pod', 'deployment', 'fly_machine'].includes(rt)) {
    return 'container';
  }
  if (rt === 'serverless_function') {
    return 'serverless';
  }
  return 'compute';
}

export function formatBytesCompact(val?: number | null): string {
  if (val === null || val === undefined || Number.isNaN(val)) return 'N/A';
  if (val < 1024) return `${val.toFixed(0)} B`;
  if (val < 1024 * 1024) return `${(val / 1024).toFixed(1)} KB`;
  if (val < 1024 * 1024 * 1024) return `${(val / (1024 * 1024)).toFixed(2)} MB`;
  return `${(val / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export interface ProviderThemeStyle {
  badgeBg: string;
  badgeText: string;
  badgeBorder: string;
  accentBar: string;
  shortLabel: string;
}

const PROVIDER_STYLES: Record<string, ProviderThemeStyle> = {
  aws: {
    badgeBg: 'bg-amber-50',
    badgeText: 'text-amber-700',
    badgeBorder: 'border-amber-200',
    accentBar: 'from-amber-400 to-orange-500',
    shortLabel: 'AWS',
  },
  azure: {
    badgeBg: 'bg-sky-50',
    badgeText: 'text-sky-700',
    badgeBorder: 'border-sky-200',
    accentBar: 'from-sky-400 to-blue-600',
    shortLabel: 'Azure',
  },
  gcp: {
    badgeBg: 'bg-blue-50',
    badgeText: 'text-blue-700',
    badgeBorder: 'border-blue-200',
    accentBar: 'from-blue-500 to-indigo-600',
    shortLabel: 'GCP',
  },
  supabase: {
    badgeBg: 'bg-emerald-50',
    badgeText: 'text-emerald-700',
    badgeBorder: 'border-emerald-200',
    accentBar: 'from-emerald-400 to-teal-600',
    shortLabel: 'Supabase',
  },
  render: {
    badgeBg: 'bg-teal-50',
    badgeText: 'text-teal-700',
    badgeBorder: 'border-teal-200',
    accentBar: 'from-teal-400 to-emerald-500',
    shortLabel: 'Render',
  },
  vercel: {
    badgeBg: 'bg-slate-100',
    badgeText: 'text-slate-800',
    badgeBorder: 'border-slate-300',
    accentBar: 'from-slate-600 to-slate-900',
    shortLabel: 'Vercel',
  },
  cloudflare: {
    badgeBg: 'bg-orange-50',
    badgeText: 'text-orange-700',
    badgeBorder: 'border-orange-200',
    accentBar: 'from-orange-400 to-amber-500',
    shortLabel: 'Cloudflare',
  },
  docker: {
    badgeBg: 'bg-cyan-50',
    badgeText: 'text-cyan-700',
    badgeBorder: 'border-cyan-200',
    accentBar: 'from-cyan-500 to-blue-600',
    shortLabel: 'Docker',
  },
};

export function getProviderStyle(provider: string): ProviderThemeStyle {
  const key = (provider || '').toLowerCase();
  return (
    PROVIDER_STYLES[key] || {
      badgeBg: 'bg-slate-100',
      badgeText: 'text-slate-700',
      badgeBorder: 'border-slate-200',
      accentBar: 'from-slate-500 to-slate-700',
      shortLabel: (provider || 'Cloud').toUpperCase(),
    }
  );
}

export function getConnectionStatusMeta(status: string): {
  label: string;
  dotClass: string;
  pillClass: string;
} {
  const s = (status || '').toLowerCase();
  if (s === 'connected') {
    return {
      label: 'Connected',
      dotClass: 'bg-emerald-500',
      pillClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    };
  }
  if (s === 'syncing') {
    return {
      label: 'Syncing',
      dotClass: 'bg-blue-500 animate-pulse',
      pillClass: 'bg-blue-50 text-blue-700 border-blue-200',
    };
  }
  if (s === 'partial') {
    return {
      label: 'Partially Available',
      dotClass: 'bg-amber-500',
      pillClass: 'bg-amber-50 text-amber-700 border-amber-200',
    };
  }
  if (s === 'error') {
    return {
      label: 'Connection Error',
      dotClass: 'bg-rose-500',
      pillClass: 'bg-rose-50 text-rose-700 border-rose-200',
    };
  }
  return {
    label: 'Disconnected',
    dotClass: 'bg-slate-400',
    pillClass: 'bg-slate-100 text-slate-600 border-slate-200',
  };
}

export function getHealthStatusMeta(status: string): {
  label: string;
  pillClass: string;
} {
  const s = (status || '').toLowerCase();
  if (s === 'healthy') {
    return {
      label: 'Healthy',
      pillClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    };
  }
  if (s === 'warning') {
    return {
      label: 'Warning',
      pillClass: 'bg-amber-50 text-amber-700 border-amber-200',
    };
  }
  if (s === 'degraded') {
    return {
      label: 'Degraded',
      pillClass: 'bg-orange-50 text-orange-700 border-orange-200',
    };
  }
  if (s === 'critical') {
    return {
      label: 'Critical',
      pillClass: 'bg-rose-50 text-rose-700 border-rose-200',
    };
  }
  return {
    label: 'Unknown',
    pillClass: 'bg-slate-100 text-slate-600 border-slate-200',
  };
}
