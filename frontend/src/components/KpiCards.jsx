import { Activity, Landmark, PiggyBank, Receipt } from 'lucide-react';
import { etb, int, pct } from '../lib/format';
import { useT } from '../i18n';
import { Card, Progress } from './ui';

function Kpi({ icon: Icon, label, value, footer, accent }) {
  return (
    <Card className="p-5">
      <div className="flex items-start justify-between">
        <p className="text-xs font-medium text-slate-500">{label}</p>
        <span className={`flex h-8 w-8 items-center justify-center rounded-lg ${accent}`}><Icon className="h-4 w-4" /></span>
      </div>
      <p className="num mt-2 text-xl font-semibold tracking-tight text-slate-900 2xl:text-2xl">{value}</p>
      <div className="mt-3 text-xs text-slate-500">{footer}</div>
    </Card>
  );
}

export default function KpiCards({ totals }) {
  const { t } = useT();
  if (!totals) return null;
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <Kpi icon={Landmark} label={t('Approved budget')} value={etb(totals.budget)} accent="bg-brand-50 text-brand-700"
        footer={t('{n} budget lines · {amount} unallocated', { n: int(totals.line_count), amount: etb(totals.unallocated) })} />
      <Kpi icon={Receipt} label={t('Expenditure to date')} value={etb(totals.spent)} accent="bg-sky-50 text-sky-700"
        footer={t('{n} payments recorded', { n: int(totals.expense_count) })} />
      <Kpi icon={PiggyBank} label={t('Amount left')} value={etb(totals.remaining)} accent="bg-emerald-50 text-emerald-700"
        footer={t('Budget less expenditure')} />
      <Kpi icon={Activity} label={t('Execution rate')} value={pct(totals.utilization)} accent="bg-violet-50 text-violet-700"
        footer={<Progress value={totals.utilization} tone="brand" />} />
    </div>
  );
}
