import { useMemo, useState } from 'react';
import clsx from 'clsx';
import {
  Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import { useApp } from '../context/AppContext';
import { useT } from '../i18n';
import useFetch from '../lib/useFetch';
import { etb, int, pct, short, tone } from '../lib/format';
import KpiCards from '../components/KpiCards';
import { Alert, Badge, Card, CardHeader, EmptyState, Progress, Select, Spinner, Td, Th } from '../components/ui';
import { CHART, MoneyTooltip } from './Dashboard';

const PIE = ['#1e2d89', '#2546ea', '#6089fa', '#93b2fd', '#0f766e', '#14b8a6', '#d97706', '#f59e0b', '#64748b', '#94a3b8'];

export default function Analytics() {
  const { scopeParams, scope, version } = useApp();
  const { t, nameOf } = useT();
  const { data, loading, error } = useFetch(scope.fiscalYear ? '/reports/summary/' : null, scopeParams, [version]);
  const [sort, setSort] = useState('utilization');
  const [category, setCategory] = useState('');

  const codes = useMemo(() => {
    if (!data) return [];
    return data.by_code
      .filter((c) => !category || c.category === category)
      .sort((a, b) => (sort === 'code' ? a.code.localeCompare(b.code) : Number(b[sort]) - Number(a[sort])));
  }, [data, sort, category]);

  if (loading && !data) return <Spinner />;
  if (error) return <Alert>{error}</Alert>;
  if (!data) return null;

  const spentByCategory = data.by_category.filter((c) => Number(c.spent) > 0);

  return (
    <div className="space-y-6">
      <KpiCards totals={data.totals} />

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-5">
        <Card className="xl:col-span-3">
          <CardHeader title={t('Budget vs. expenditure by funding source')} />
          <div className="h-72 px-2 py-4">
            <ResponsiveContainer>
              <BarChart data={data.by_source.map((s) => ({ ...s, label: nameOf(s) }))} margin={{ left: 8, right: 16 }} barGap={4}>
                <CartesianGrid stroke={CHART.grid} vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 12, fill: CHART.axis }} axisLine={false} tickLine={false} />
                <YAxis tickFormatter={short} tick={{ fontSize: 12, fill: CHART.axis }} axisLine={false} tickLine={false} width={48} />
                <Tooltip content={<MoneyTooltip />} cursor={{ fill: '#f8fafc' }} />
                <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="budget" name={t('Budget')} fill={CHART.budget} radius={[4, 4, 0, 0]} maxBarSize={36} />
                <Bar dataKey="spent" name={t('Spent')} fill={CHART.spent} radius={[4, 4, 0, 0]} maxBarSize={36} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card className="xl:col-span-2">
          <CardHeader title={t('Expenditure mix by category')} />
          {spentByCategory.length ? (
            <div className="flex h-72 items-center gap-4 px-4 py-4">
              <div className="h-full flex-1">
                <ResponsiveContainer>
                  <PieChart>
                    <Pie data={spentByCategory} dataKey="spent" nameKey="category" innerRadius="58%" outerRadius="90%" paddingAngle={2} stroke="none">
                      {spentByCategory.map((c, i) => <Cell key={c.category} fill={PIE[i % PIE.length]} />)}
                    </Pie>
                    <Tooltip content={<MoneyTooltip />} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <ul className="w-44 space-y-2 text-xs">
                {spentByCategory.map((c, i) => (
                  <li key={c.category} className="flex items-center gap-2">
                    <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: PIE[i % PIE.length] }} />
                    <span className="truncate text-slate-600">{c.category}</span>
                    <span className="num ml-auto font-medium text-slate-900">{short(c.spent)}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : <EmptyState title={t('No expenditure yet')} />}
        </Card>
      </div>

      <Card>
        <CardHeader
          title={t('Budget code utilisation')}
          subtitle={t('Allocated, spent and remaining per expenditure code')}
          actions={(
            <>
              <Select className="w-auto" value={category} onChange={(e) => setCategory(e.target.value)}>
                <option value="">{t('All categories')}</option>
                {data.by_category.map((c) => <option key={c.category} value={c.category}>{c.category}</option>)}
              </Select>
              <Select className="w-auto" value={sort} onChange={(e) => setSort(e.target.value)}>
                <option value="utilization">{t('Sort: execution %')}</option>
                <option value="allocated">{t('Sort: allocated')}</option>
                <option value="spent">{t('Sort: spent')}</option>
                <option value="remaining">{t('Sort: remaining')}</option>
                <option value="code">{t('Sort: code')}</option>
              </Select>
            </>
          )}
        />
        <div className="scroll-thin overflow-x-auto">
          <table className="w-full">
            <thead className="border-b border-slate-100 bg-slate-50/60">
              <tr><Th>{t('Code')}</Th><Th>{t('Description')}</Th><Th>{t('Category')}</Th><Th align="right">{t('Allocated')}</Th><Th align="right">{t('Spent')}</Th><Th align="right">{t('Remaining')}</Th><Th className="w-48">{t('Execution')}</Th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {codes.map((c) => (
                <tr key={c.code} className="hover:bg-slate-50/60">
                  <Td><Badge tone="brand" className="font-mono">{c.code}</Badge></Td>
                  <Td className="text-slate-800">{c.description}</Td>
                  <Td className="text-slate-500">{c.category}</Td>
                  <Td align="right" className="num text-slate-700">{int(c.allocated)}</Td>
                  <Td align="right" className="num text-slate-700">{int(c.spent)}</Td>
                  <Td align="right" className={clsx('num font-medium', Number(c.remaining) < 0 ? 'text-rose-600' : 'text-slate-900')}>{int(c.remaining)}</Td>
                  <Td>
                    <div className="flex items-center gap-2">
                      <Progress value={c.utilization} tone={tone(c.utilization)} />
                      <span className="num w-12 text-right text-xs text-slate-500">{pct(c.utilization)}</span>
                    </div>
                  </Td>
                </tr>
              ))}
              {!codes.length && <tr><td colSpan={7}><EmptyState title={t('No allocations in scope')} /></td></tr>}
            </tbody>
            {codes.length > 0 && (
              <tfoot className="border-t border-slate-200 bg-slate-50 font-semibold">
                <tr>
                  <Td colSpan={3}>{t('Total')}</Td>
                  <Td align="right" className="num">{etb(codes.reduce((s, c) => s + Number(c.allocated), 0))}</Td>
                  <Td align="right" className="num">{etb(codes.reduce((s, c) => s + Number(c.spent), 0))}</Td>
                  <Td align="right" className="num">{etb(codes.reduce((s, c) => s + Number(c.remaining), 0))}</Td>
                  <Td />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </Card>
    </div>
  );
}
