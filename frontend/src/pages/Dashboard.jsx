import { Link } from 'react-router-dom';
import { ArrowRight, ReceiptText } from 'lucide-react';
import {
  Area, AreaChart, Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import { useApp } from '../context/AppContext';
import { useT } from '../i18n';
import useFetch from '../lib/useFetch';
import { dateLabel, etb, monthLabel, pct, short, tone } from '../lib/format';
import KpiCards from '../components/KpiCards';
import { Alert, Badge, Card, CardHeader, EmptyState, Progress, Spinner, Td, Th } from '../components/ui';

export const CHART = { spent: '#1d35d7', budget: '#cbd5e1', grid: '#f1f5f9', axis: '#64748b' };

export function MoneyTooltip({ active, payload, label, labelFormatter }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs shadow-lg">
      <div className="mb-1 font-medium text-slate-900">{labelFormatter ? labelFormatter(label) : label}</div>
      {payload.map((p) => (
        <div key={p.dataKey} className="flex items-center gap-2 text-slate-600">
          <span className="h-2 w-2 rounded-full" style={{ background: p.color || p.payload?.fill }} />
          <span>{p.name}</span>
          <span className="num ml-auto pl-4 font-medium text-slate-900">{etb(p.value)}</span>
        </div>
      ))}
    </div>
  );
}

export default function Dashboard() {
  const { scopeParams, scope, version } = useApp();
  const { t, nameOf } = useT();
  const ready = !!scope.fiscalYear;
  const summary = useFetch(ready ? '/reports/summary/' : null, scopeParams, [version]);
  const recent = useFetch(ready ? '/expenses/' : null, { ...scopeParams, page_size: 6 }, [version]);

  if (!ready) return <EmptyState title={t('No fiscal year configured')} message={t('Create a fiscal year under Master data to get started.')} />;
  if (summary.loading && !summary.data) return <Spinner />;
  if (summary.error) return <Alert>{summary.error}</Alert>;
  const s = summary.data;

  return (
    <div className="space-y-6">
      <KpiCards totals={s.totals} />

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader title={t('Monthly expenditure')} subtitle={t('Recorded payments per month')} />
          <div className="h-72 px-2 py-4">
            {s.monthly.length ? (
              <ResponsiveContainer>
                <AreaChart data={s.monthly} margin={{ left: 8, right: 16, top: 8 }}>
                  <defs>
                    <linearGradient id="spentFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor={CHART.spent} stopOpacity={0.25} />
                      <stop offset="100%" stopColor={CHART.spent} stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid stroke={CHART.grid} vertical={false} />
                  <XAxis dataKey="month" tickFormatter={monthLabel} tick={{ fontSize: 12, fill: CHART.axis }} axisLine={false} tickLine={false} />
                  <YAxis tickFormatter={short} tick={{ fontSize: 12, fill: CHART.axis }} axisLine={false} tickLine={false} width={48} />
                  <Tooltip content={<MoneyTooltip labelFormatter={monthLabel} />} />
                  <Area type="monotone" dataKey="spent" name={t('Expenditure')} stroke={CHART.spent} strokeWidth={2} fill="url(#spentFill)" />
                </AreaChart>
              </ResponsiveContainer>
            ) : <EmptyState title={t('No expenditure yet')} message={t('Recorded payments will appear here by month.')} />}
          </div>
        </Card>

        <Card>
          <CardHeader title={t('Funding sources')} subtitle={t('Budget vs. expenditure')} />
          <ul className="divide-y divide-slate-100">
            {s.by_source.map((src) => (
              <li key={src.code} className="px-5 py-3.5">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="text-sm font-medium text-slate-800">{nameOf(src)}</span>
                  <span className="num text-xs text-slate-500">{pct(src.utilization)}</span>
                </div>
                <Progress value={src.utilization} tone={tone(src.utilization)} className="mt-2" />
                <div className="num mt-1.5 flex justify-between text-xs text-slate-500">
                  <span>{t('{amount} spent', { amount: etb(src.spent) })}</span>
                  <span>{t('of {amount}', { amount: etb(src.budget) })}</span>
                </div>
              </li>
            ))}
            {!s.by_source.length && <li className="px-5 py-8 text-center text-sm text-slate-500">{t('No funding recorded.')}</li>}
          </ul>
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Card>
          <CardHeader title={t('Allocation by category')} subtitle={t('Allocated vs. spent per expenditure category')} />
          <div className="h-80 px-2 py-4">
            <ResponsiveContainer>
              <BarChart data={s.by_category} layout="vertical" margin={{ left: 8, right: 24 }} barGap={2}>
                <CartesianGrid stroke={CHART.grid} horizontal={false} />
                <XAxis type="number" tickFormatter={short} tick={{ fontSize: 12, fill: CHART.axis }} axisLine={false} tickLine={false} />
                <YAxis type="category" dataKey="category" width={140} tick={{ fontSize: 12, fill: '#334155' }} axisLine={false} tickLine={false} />
                <Tooltip content={<MoneyTooltip />} cursor={{ fill: '#f8fafc' }} />
                <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="allocated" name={t('Allocated')} fill={CHART.budget} radius={[0, 4, 4, 0]} barSize={10} />
                <Bar dataKey="spent" name={t('Spent')} fill={CHART.spent} radius={[0, 4, 4, 0]} barSize={10} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card>
          <CardHeader title={t('Department execution')} subtitle={t('Execution rate per department')} />
          <table className="w-full">
            <thead className="border-b border-slate-100 bg-slate-50/60">
              <tr><Th>{t('Department')}</Th><Th align="right">{t('Budget')}</Th><Th align="right">{t('Spent')}</Th><Th className="w-40">{t('Execution')}</Th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {s.by_agency.map((a) => (
                <tr key={a.code}>
                  <Td className="font-medium text-slate-900">{a.code}</Td>
                  <Td align="right" className="num text-slate-600">{short(a.budget)}</Td>
                  <Td align="right" className="num text-slate-600">{short(a.spent)}</Td>
                  <Td>
                    <div className="flex items-center gap-2">
                      <Progress value={a.utilization} tone={tone(a.utilization)} />
                      <span className="num w-12 text-right text-xs text-slate-500">{pct(a.utilization)}</span>
                    </div>
                  </Td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </div>

      <Card>
        <CardHeader
          title={t('Recent expenses')}
          subtitle={t('Latest recorded payments')}
          actions={<Link to="/expenses" className="inline-flex items-center gap-1 text-sm font-medium text-brand-700 hover:text-brand-800">{t('View ledger')} <ArrowRight className="h-4 w-4" /></Link>}
        />
        {recent.data?.results?.length ? (
          <div className="scroll-thin overflow-x-auto">
            <table className="w-full">
              <thead className="border-b border-slate-100 bg-slate-50/60">
                <tr><Th>{t('Transaction')}</Th><Th>{t('Date')}</Th><Th>{t('Department · RFW')}</Th><Th>{t('Code')}</Th><Th>{t('Description')}</Th><Th align="right">{t('Amount')}</Th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {recent.data.results.map((e) => (
                  <tr key={e.id} className="hover:bg-slate-50/60">
                    <Td className="font-mono text-xs font-medium text-slate-900">{e.txn_no}</Td>
                    <Td className="whitespace-nowrap text-slate-600">{dateLabel(e.date)}</Td>
                    <Td className="whitespace-nowrap text-slate-700">{e.agency_code} · {e.rfw_code}</Td>
                    <Td><Badge>{e.budget_code_code}</Badge></Td>
                    <Td className="max-w-[16rem] truncate text-slate-600" title={e.description || undefined}>{e.description || '—'}</Td>
                    <Td align="right" className="num whitespace-nowrap font-medium text-slate-900">{etb(e.amount)}</Td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState icon={ReceiptText} title={t('No expenses recorded')} message={t('Use “Record expense” to post the first payment.')} />
        )}
      </Card>
    </div>
  );
}
