export function formatRelativeTime(isoString?: string | null): string {
  if (!isoString) return 'Never synced';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return 'Unknown';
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
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return isoString;
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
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
