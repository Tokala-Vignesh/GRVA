import React, { useMemo, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { AlertCircle, Cloud, DollarSign, Receipt, RefreshCw, ShieldCheck } from 'lucide-react';
import { api } from '../services/api';
import { ProviderLogo } from '../components/ProviderLogos';
import { PageContainer } from '../components/layout/PageContainer';
import { PageHeader } from '../components/layout/PageHeader';
import { MetricCard } from '../components/common/MetricCard';
import { DataTable, DataTableColumn } from '../components/common/DataTable';
import { EmptyState } from '../components/common/EmptyState';
import { ErrorBanner } from '../components/common/ErrorBanner';
import { StatusBadge } from '../components/common/StatusBadge';
import { useToast } from '../components/common/ToastContainer';
import { ChartContainer } from '../components/charts/ChartContainer';
import { ObservabilityBarChart } from '../components/charts/ObservabilityBarChart';
import { CHART_COLORS } from '../components/charts/chartTheme';

interface CostRecordRow {
  id: string;
  provider: string;
  service_name: string;
  region: string;
  billing_period_start?: string;
  amount: number;
  currency: string;
}

export const CostAnalyticsPage: React.FC = () => {
  const { pushToast } = useToast();
  const [syncInfo, setSyncInfo] = useState<{ records_ingested?: number; diagnostics?: string[] } | null>(null);

  const { data: connections } = useQuery({
    queryKey: ['connections-list'],
    queryFn: () => api.getConnections(),
  });

  const {
    data: costData,
    isError,
    error,
    refetch: refetchCosts,
  } = useQuery({
    queryKey: ['monitoring-costs'],
    queryFn: () => api.getCosts(),
  });

  const syncCostMutation = useMutation({
    mutationFn: () => api.syncCosts(),
    onSuccess: async (res) => {
      setSyncInfo(res);
      await refetchCosts();
      pushToast({
        tone: 'success',
        title: 'Billing sync completed',
        description: `${res?.records_ingested ?? 0} billing record(s) synchronized from provider APIs.`,
      });
    },
    onError: (err: any) => {
      pushToast({
        tone: 'error',
        title: 'Billing sync failed',
        description: err?.message || 'Unable to query provider billing APIs.',
      });
    },
  });

  const records: CostRecordRow[] = costData?.records || [];
  const totalSpend = costData?.total_spend ?? 0;
  const currency = costData?.currency || 'USD';

  const providerSpendData = useMemo(() => {
    const totals = new Map<string, number>();
    for (const rec of records) {
      const key = (rec.provider || 'unknown').toUpperCase();
      totals.set(key, (totals.get(key) || 0) + (Number(rec.amount) || 0));
    }
    return Array.from(totals.entries())
      .map(([provider, spend]) => ({
        provider,
        spend: Number(spend.toFixed(4)),
      }))
      .sort((a, b) => b.spend - a.spend);
  }, [records]);

  const columns: DataTableColumn<CostRecordRow>[] = [
    {
      key: 'provider',
      header: 'Provider',
      render: (rec) => (
        <div className="flex items-center gap-2">
          <div className="w-6 h-6 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-center shrink-0">
            <ProviderLogo provider={rec.provider} size={13} />
          </div>
          <span className="font-semibold uppercase text-[11px] text-slate-700">{rec.provider}</span>
        </div>
      ),
    },
    {
      key: 'service',
      header: 'Service',
      render: (rec) => <span className="font-semibold text-slate-900">{rec.service_name}</span>,
    },
    {
      key: 'region',
      header: 'Region',
      render: (rec) => <span className="font-mono text-slate-500">{rec.region || 'global'}</span>,
    },
    {
      key: 'period',
      header: 'Billing Period',
      render: (rec) => (
        <span className="font-mono text-slate-500">
          {rec.billing_period_start ? rec.billing_period_start.slice(0, 10) : '—'}
        </span>
      ),
    },
    {
      key: 'amount',
      header: 'Amount',
      className: 'text-right',
      render: (rec) => (
        <span className="font-mono font-semibold text-slate-900">
          {Number(rec.amount || 0).toFixed(4)} {rec.currency || currency}
        </span>
      ),
    },
  ];

  return (
    <PageContainer>
      <PageHeader
        title="Cost Analytics"
        description="Track real cloud expenditure by provider, service, and region using on-demand billing synchronization."
        actions={
          <button
            type="button"
            onClick={() => syncCostMutation.mutate()}
            disabled={syncCostMutation.isPending}
            className="cs-btn-primary"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncCostMutation.isPending ? 'animate-spin' : ''}`} />
            {syncCostMutation.isPending ? 'Syncing Billing Data...' : 'Sync Billing Data'}
          </button>
        }
      />

      {isError && (
        <ErrorBanner
          title="Unable to load billing records"
          message={(error as Error)?.message || 'The cost analytics API did not respond.'}
          onRetry={() => refetchCosts()}
        />
      )}

      <div className="cs-card p-4 bg-amber-50/70 border-amber-200 flex items-start gap-3">
        <AlertCircle className="w-4 h-4 shrink-0 text-amber-600 mt-0.5" />
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h4 className="text-xs font-bold text-amber-950">
              On-Demand Billing Queries (Zero Automated Polling Fees)
            </h4>
            <StatusBadge label="Cost Protected" tone="warning" />
          </div>
          <p className="text-xs text-amber-800 mt-1 leading-relaxed">
            Provider billing endpoints (such as AWS Cost Explorer) can charge per API request. CloudSentinel AI fetches billing telemetry only when you explicitly click Sync Billing Data.
          </p>
        </div>
      </div>

      {syncInfo && (
        <div className="cs-card p-4 bg-slate-50 space-y-1.5 text-xs">
          <div className="font-semibold text-slate-900">
            Billing Sync Completed: {syncInfo.records_ingested ?? 0} new record(s) stored.
          </div>
          {syncInfo.diagnostics && syncInfo.diagnostics.length > 0 && (
            <ul className="list-disc pl-4 space-y-0.5 text-[11px] text-slate-600">
              {syncInfo.diagnostics.map((d, i) => (
                <li key={i}>{d}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <MetricCard
          label="Connected Cloud Accounts"
          value={connections?.length || 0}
          subtext="Available for cost reconciliation"
          icon={<Cloud className="w-4 h-4" />}
        />
        <MetricCard
          label="Tracked 30-Day Spend"
          value={`${currency === 'USD' ? '$' : `${currency} `}${totalSpend.toFixed(2)}`}
          subtext={
            records.length > 0
              ? `Summed across ${records.length} synced line item(s)`
              : 'No synthetic estimates · run sync to fetch actual spend'
          }
          icon={<DollarSign className="w-4 h-4" />}
          tone="info"
        />
        <MetricCard
          label="Synchronization Policy"
          value="On-Demand"
          subtext="Protected against background billing API charges"
          icon={<ShieldCheck className="w-4 h-4" />}
          tone="healthy"
        />
      </div>

      <ChartContainer
        title="Spend by Cloud Provider"
        subtitle={`Aggregated from ${records.length} synced billing line item(s) (${currency})`}
        badge={<StatusBadge label={`${providerSpendData.length} providers`} tone="neutral" />}
        isEmpty={providerSpendData.length === 0}
        emptyTitle="No billing breakdown available"
        emptyDescription="Trigger Sync Billing Data to plot provider expenditure from real billing APIs."
        heightClass="h-64"
      >
        <ObservabilityBarChart
          data={providerSpendData}
          xKey="provider"
          series={[{ dataKey: 'spend', label: `Spend (${currency})`, color: CHART_COLORS.blue }]}
          showLegend={false}
          yTickFormatter={(v) => `${currency === 'USD' ? '$' : ''}${Number(v).toFixed(2)}`}
        />
      </ChartContainer>

      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="cs-section-title">Expenditure by Cloud Service &amp; Region</h3>
          <StatusBadge label={`${records.length} line item(s)`} tone="neutral" />
        </div>

        <DataTable
          columns={columns}
          data={records}
          rowKey={(rec) => rec.id}
          pageSize={15}
          emptyState={
            <EmptyState
              icon={<Receipt className="w-6 h-6" />}
              title="No billing data ingested"
              description="Click Sync Billing Data to fetch real spending from cloud billing APIs (requires provider billing read scopes such as AWS ce:GetCostAndUsage)."
              action={
                <button
                  type="button"
                  onClick={() => syncCostMutation.mutate()}
                  disabled={syncCostMutation.isPending}
                  className="cs-btn-primary"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${syncCostMutation.isPending ? 'animate-spin' : ''}`} />
                  Sync Billing Data
                </button>
              }
            />
          }
        />
      </div>
    </PageContainer>
  );
};
