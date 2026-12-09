import React from 'react';
import { HashRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { api } from './services/api';
import { AppShell } from './components/layout/AppShell';
import { ToastProvider } from './components/common/ToastContainer';
import { OverviewPage } from './pages/OverviewPage';
import { ConnectionsPage } from './pages/ConnectionsPage';
import { InventoryPage } from './pages/InventoryPage';
import { ProjectsExplorerPage } from './pages/ProjectsExplorerPage';
import { ProjectMetricsPage } from './pages/ProjectMetricsPage';
import { ProjectResourcesPage } from './pages/ProjectResourcesPage';
import { ProjectAlertsPage } from './pages/ProjectAlertsPage';
import { ProjectLogsPage } from './pages/ProjectLogsPage';
import { AIIntelligencePage } from './pages/AIIntelligencePage';
import { IncidentsPage } from './pages/IncidentsPage';
import { CostAnalyticsPage } from './pages/CostAnalyticsPage';
import { ReportsPage } from './pages/ReportsPage';
import { AIAssistantPage } from './pages/AIAssistantPage';
import { SettingsPage } from './pages/SettingsPage';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: true,
      retry: 1,
      staleTime: 5000,
    },
  },
});

const pageTitles: Record<string, string> = {
  '/': 'Overview Dashboard',
  '/connections': 'Cloud Connections',
  '/inventory': 'Resource Inventory',
  '/projects': 'Projects Explorer',
  '/ai-intelligence': 'Your AI Team',
  '/incidents': 'Task Pipeline',
  '/costs': 'Cost Analytics',
  '/reports': 'Reports & Export',
  '/assistant': 'AI Assistant',
  '/settings': 'Settings & Diagnostics',
};

const resolvePageTitle = (pathname: string): string => {
  if (pageTitles[pathname]) return pageTitles[pathname];
  if (pathname.startsWith('/projects/')) {
    if (pathname.endsWith('/resources')) return 'Project Resources';
    if (pathname.endsWith('/alerts')) return 'Project Alerts';
    if (pathname.endsWith('/logs')) return 'Project Logs';
    return 'Project Metrics Explorer';
  }
  return 'CloudSentinel AI';
};

const MainLayout: React.FC = () => {
  const location = useLocation();
  const isAssistantRoute = location.pathname === '/assistant';
  const pageTitle = resolvePageTitle(location.pathname);

  const { data: health, refetch: refetchHealth, isRefetching } = useQuery({
    queryKey: ['system-health'],
    queryFn: () => api.getHealth(),
    refetchInterval: 15000,
  });

  const { data: overview } = useQuery({
    queryKey: ['monitoring-overview-counter'],
    queryFn: () => api.getOverview(),
    refetchInterval: 15000,
  });

  const { data: connections } = useQuery({
    queryKey: ['cloud-connections'],
    queryFn: () => api.getConnections(),
    refetchInterval: 20000,
  });

  const { data: settingsData } = useQuery({
    queryKey: ['app-settings'],
    queryFn: () => api.getSettings(),
  });

  const { data: ollamaModels } = useQuery({
    queryKey: ['ollama-models'],
    queryFn: () => api.getOllamaModels(),
    refetchInterval: 30000,
  });

  const installedModels = ollamaModels?.models || [];
  const activeSelectedModel =
    settingsData?.ollama_model &&
    (installedModels.length === 0 || installedModels.includes(settingsData.ollama_model))
      ? settingsData.ollama_model
      : installedModels[0] || settingsData?.ollama_model || 'Local';

  return (
    <AppShell
      title={pageTitle}
      health={health || null}
      connections={connections || []}
      selectedModel={activeSelectedModel}
      installedModelsCount={installedModels.length}
      activeIncidentsCount={overview?.active_incidents || 0}
      onRefresh={() => {
        refetchHealth();
        queryClient.invalidateQueries();
      }}
      isRefreshing={isRefetching}
      fullBleedMain={isAssistantRoute}
    >
      <Routes>
        <Route path="/" element={<OverviewPage />} />
        <Route path="/connections" element={<ConnectionsPage />} />
        <Route path="/inventory" element={<InventoryPage />} />
        <Route path="/monitoring" element={<Navigate to="/projects" replace />} />
        <Route path="/projects" element={<ProjectsExplorerPage />} />
        <Route path="/projects/:projectId/metrics" element={<ProjectMetricsPage />} />
        <Route path="/projects/:projectId/resources" element={<ProjectResourcesPage />} />
        <Route path="/projects/:projectId/alerts" element={<ProjectAlertsPage />} />
        <Route path="/projects/:projectId/logs" element={<ProjectLogsPage />} />
        <Route path="/metrics-explorer" element={<Navigate to="/projects" replace />} />
        <Route path="/security" element={<Navigate to="/" replace />} />
        <Route path="/ai-intelligence" element={<AIIntelligencePage />} />
        <Route path="/incidents" element={<IncidentsPage />} />
        <Route path="/costs" element={<CostAnalyticsPage />} />
        <Route path="/reports" element={<ReportsPage />} />
        <Route path="/assistant" element={<AIAssistantPage />} />
        <Route path="/settings" element={<SettingsPage />} />
      </Routes>
    </AppShell>
  );
};

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <HashRouter>
          <MainLayout />
        </HashRouter>
      </ToastProvider>
    </QueryClientProvider>
  );
}

export default App;
