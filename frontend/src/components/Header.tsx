import React from 'react';
import { useNavigate } from 'react-router-dom';
import { RefreshCw, Bell, Sparkles } from 'lucide-react';
import { SystemHealth, CloudConnection } from '../types';

interface HeaderProps {
  title: string;
  health: SystemHealth | null;
  connections?: CloudConnection[];
  selectedModel?: string;
  installedModelsCount?: number;
  activeIncidentsCount?: number;
  onRefresh?: () => void;
  isRefreshing?: boolean;
}

export const Header: React.FC<HeaderProps> = ({
  title,
  health,
  connections = [],
  selectedModel,
  installedModelsCount = 0,
  activeIncidentsCount = 0,
  onRefresh,
  isRefreshing = false,
}) => {
  const navigate = useNavigate();
  const isOllamaOnline = health?.ollama?.available ?? false;
  const connectedCount = connections.filter((c) => c.status === 'connected').length;
  const totalConnections = connections.length;
  const errorCount = connections.filter((c) => c.status === 'error').length;

  const cloudStatusLabel =
    totalConnections === 0
      ? '0 Clouds'
      : errorCount > 0
      ? `${connectedCount}/${totalConnections} Clouds`
      : `${connectedCount} Clouds`;

  const cloudDotClass =
    totalConnections === 0
      ? 'bg-slate-400'
      : errorCount > 0
      ? 'bg-amber-500'
      : 'bg-emerald-500';

  const ollamaHasModel = isOllamaOnline && installedModelsCount > 0;

  return (
    <header className="h-16 bg-white border-b border-slate-200 px-6 flex items-center justify-between gap-4 shrink-0 z-30 shadow-[0_1px_2px_rgba(15,23,42,0.02)]">
      <div className="min-w-0">
        <h1 className="text-lg font-bold text-slate-900 tracking-tight leading-tight truncate">
          {title}
        </h1>
      </div>

      {/* Top Right Controls (strictly observability controls — no profile/user menu) */}
      <div className="flex items-center gap-2.5 shrink-0">
        <button
          type="button"
          onClick={() => navigate('/assistant')}
          className="hidden sm:flex items-center justify-between gap-3 h-9 bg-slate-50 hover:bg-slate-100 border border-slate-200 hover:border-slate-300 rounded-xl px-3.5 text-xs text-slate-500 transition-colors min-w-[230px] md:min-w-[270px] text-left group"
        >
          <div className="flex items-center gap-2 truncate">
            <Sparkles className="w-3.5 h-3.5 text-slate-500 group-hover:text-slate-900 transition-colors" />
            <span className="truncate group-hover:text-slate-700">Ask CloudSentinel anything...</span>
          </div>
          <kbd className="hidden md:inline-flex items-center px-1.5 py-0.5 text-[10px] font-semibold text-slate-400 bg-white border border-slate-200 rounded">
            ⌘K
          </kbd>
        </button>

        <div
          className="hidden lg:flex items-center gap-1.5 h-9 px-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600"
          title={
            totalConnections === 0
              ? 'Configure cloud credentials in Cloud Connections'
              : `${connectedCount} connected out of ${totalConnections} configured accounts`
          }
        >
          <span className={`w-2 h-2 rounded-full shrink-0 ${cloudDotClass}`} />
          <span className="font-semibold text-slate-700">{cloudStatusLabel}</span>
        </div>

        <button
          type="button"
          onClick={() => navigate('/settings')}
          className="flex items-center gap-1.5 h-9 px-3 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200 text-xs text-slate-700 transition-colors"
          title={
            ollamaHasModel
              ? `Ollama v${health?.ollama?.version || ''} ready: ${selectedModel || 'model loaded'}`
              : isOllamaOnline
              ? `Ollama v${health?.ollama?.version || ''} running with 0 models downloaded. Run: ollama pull llama3.2`
              : 'Ollama offline — using local telemetry'
          }
        >
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              ollamaHasModel ? 'bg-emerald-500' : 'bg-amber-500'
            }`}
          />
          <span className="hidden sm:inline font-semibold max-w-[140px] truncate">
            {ollamaHasModel
              ? selectedModel || 'Ollama'
              : isOllamaOnline
              ? 'No Ollama model'
              : 'Local'}
          </span>
        </button>

        {onRefresh && (
          <button
            type="button"
            onClick={onRefresh}
            disabled={isRefreshing}
            className="w-9 h-9 rounded-xl flex items-center justify-center text-slate-600 hover:text-slate-900 bg-white hover:bg-slate-50 border border-slate-200 transition-colors disabled:opacity-50"
            title="Refresh infrastructure metrics"
            aria-label="Refresh metrics"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
          </button>
        )}

        <div className="relative">
          <button
            type="button"
            onClick={() => navigate('/incidents')}
            className="w-9 h-9 rounded-xl flex items-center justify-center bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 transition-colors"
            title={activeIncidentsCount > 0 ? `${activeIncidentsCount} active incident(s)` : 'Alerts and notifications'}
            aria-label="Notifications"
          >
            <Bell className="w-4 h-4" />
          </button>
          {activeIncidentsCount > 0 && (
            <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-rose-500 ring-2 ring-white" />
          )}
        </div>
      </div>
    </header>
  );
};
