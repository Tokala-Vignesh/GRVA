import React from 'react';
import { Sidebar } from '../Sidebar';
import { Header } from '../Header';
import { CloudConnection, SystemHealth } from '../../types';

interface AppShellProps {
  title: string;
  health: SystemHealth | null;
  connections: CloudConnection[];
  selectedModel?: string;
  installedModelsCount: number;
  activeIncidentsCount: number;
  onRefresh: () => void;
  isRefreshing: boolean;
  fullBleedMain?: boolean;
  children: React.ReactNode;
}

export const AppShell: React.FC<AppShellProps> = ({
  title,
  health,
  connections,
  selectedModel,
  installedModelsCount,
  activeIncidentsCount,
  onRefresh,
  isRefreshing,
  fullBleedMain = false,
  children,
}) => {
  return (
    <div className="flex h-screen bg-[#F5F7FA] text-[#0F172A] overflow-hidden font-sans">
      <Sidebar activeIncidentsCount={activeIncidentsCount} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <Header
          title={title}
          health={health}
          connections={connections}
          selectedModel={selectedModel}
          installedModelsCount={installedModelsCount}
          activeIncidentsCount={activeIncidentsCount}
          onRefresh={onRefresh}
          isRefreshing={isRefreshing}
        />
        <main
          className={
            fullBleedMain
              ? 'flex-1 min-h-0 overflow-hidden'
              : 'flex-1 overflow-y-auto px-6 py-6 lg:px-8 lg:py-7'
          }
        >
          {children}
        </main>
      </div>
    </div>
  );
};
