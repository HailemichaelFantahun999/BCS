import { useEffect, useMemo, useState } from 'react';
import clsx from 'clsx';
import { FileSpreadsheet, Grid3x3, Plus } from 'lucide-react';
import api, { downloadFile, errorMessage } from '../lib/api';
import useFetch from '../lib/useFetch';
import { amount, etb, int, pct, ratio, tone } from '../lib/format';
import { useApp } from '../context/AppContext';
import { useAuth } from '../context/AuthContext';
import { useT } from '../i18n';
import {
  Alert, Button, Card, Checkbox, Drawer, EmptyState, Field, Input, Progress, Spinner, useToast,
} from '../components/ui';

const toneText = { success: 'text-emerald-600', warning: 'text-amber-600', danger: 'text-rose-600' };

export default function Matrix() {
  const { scopeParams, scope, version, fiscalYear } = useApp();
  const { t, nameOf } = useT();
  const notify = useToast();
  const { data, loading, error } = useFetch(scope.fiscalYear ? '/reports/matrix/' : null, scopeParams, [version]);
  const [allocatedOnly, setAllocatedOnly] = useState(true);
  const [cell, setCell] = useState(null);
  const [exporting, setExporting] = useState(false);

  const { codes, groups } = useMemo(() => {
    if (!data) return { codes: [], groups: [] };
    const used = new Set(data.rows.flatMap((r) => Object.keys(r.allocations)));
    const list = data.budget_codes.filter((c) => !allocatedOnly || used.has(c.code));
    const grouped = [];
    for (const c of list) {
      const last = grouped[grouped.length - 1];
      if (last && last.category === c.category) last.span += 1;
      else grouped.push({ category: c.category, span: 1 });
    }
    return { codes: list, groups: grouped };
  }, [data, allocatedOnly]);

  const exportXlsx = async () => {
    setExporting(true);
    try {
      await downloadFile('/budget-lines/export-xlsx/', scopeParams, `budget_matrix_${fiscalYear?.name.split(' ')[0] || ''}.xlsx`);
    } catch (err) {
      notify(errorMessage(err), 'error');
    } finally {
      setExporting(false);
    }
  };

  if (loading && !data) return <Spinner />;
  if (error) return <Alert>{error}</Alert>;
  if (!data) return null;

  const sources = data.funding_sources;
  const totals = data.rows.reduce((acc, r) => {
    sources.forEach((s) => { acc[s.code] = (acc[s.code] || 0) + Number(r.funding[s.code] || 0); });
    acc.total = (acc.total || 0) + Number(r.total);
    codes.forEach((c) => {
      const a = r.allocations[c.code];
      if (a) {
        acc[`a_${c.code}`] = (acc[`a_${c.code}`] || 0) + Number(a.allocated);
        acc[`s_${c.code}`] = (acc[`s_${c.code}`] || 0) + Number(a.spent);
      }
    });
    return acc;
  }, {});

  const stickyA = 'sticky left-0 z-10 w-28 min-w-28';
  const stickyB = 'sticky left-28 z-10 w-24 min-w-24 shadow-[inset_-1px_0_0_#e2e8f0]';

  return (
    <div className="space-y-4">
      <Card className="flex flex-wrap items-center justify-between gap-4 px-5 py-3">
        <div className="flex flex-wrap items-center gap-6 text-sm">
          <Checkbox label={t('Show allocated codes only')} checked={allocatedOnly} onChange={(e) => setAllocatedOnly(e.target.checked)} />
          <span className="text-slate-500">{t('{l} lines · {c} budget codes', { l: data.rows.length, c: codes.length })}</span>
        </div>
        <div className="flex flex-wrap items-center gap-4 text-xs text-slate-500">
          <span className="font-medium text-slate-600">{t('Execution')}</span>
          <Legend className="bg-emerald-500" label="< 70%" />
          <Legend className="bg-amber-500" label="70–90%" />
          <Legend className="bg-rose-500" label="> 90%" />
          <Button variant="secondary" size="sm" icon={FileSpreadsheet} loading={exporting} onClick={exportXlsx}>{t('Export Excel')}</Button>
        </div>
      </Card>

      <Card className="overflow-hidden">
        {data.rows.length === 0 ? (
          <EmptyState icon={Grid3x3} title={t('No budget lines in scope')} message={t('Create budget lines or change the department / RFW filter.')} />
        ) : (
          <div className="scroll-thin max-h-[calc(100vh-15rem)] overflow-auto">
            <table className="w-max min-w-full border-separate border-spacing-0 text-sm">
              <thead className="sticky top-0 z-20">
                <tr className="bg-slate-100 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  <th colSpan={2} className="sticky left-0 z-10 bg-slate-100 px-4 py-2 text-left shadow-[inset_-1px_0_0_#e2e8f0]">{t('Budget line')}</th>
                  <th colSpan={sources.length + 1} className="border-l border-slate-200 px-4 py-2 text-center">{t('Funding (ETB)')}</th>
                  {groups.map((g) => (
                    <th key={g.category} colSpan={g.span} className="whitespace-nowrap border-l border-slate-200 px-4 py-2 text-center">{g.category}</th>
                  ))}
                </tr>
                <tr className="bg-slate-50 text-xs text-slate-600">
                  <th className={clsx(stickyA, 'border-b border-slate-200 bg-slate-50 px-4 py-2.5 text-left font-medium')}>{t('Department')}</th>
                  <th className={clsx(stickyB, 'border-b border-slate-200 bg-slate-50 px-4 py-2.5 text-left font-medium')}>RFW</th>
                  {sources.map((s, i) => (
                    <th key={s.code} className={clsx('whitespace-nowrap border-b border-slate-200 px-4 py-2.5 text-right font-medium', i === 0 && 'border-l')}>{nameOf(s)}</th>
                  ))}
                  <th className="border-b border-slate-200 bg-brand-50 px-4 py-2.5 text-right font-semibold text-brand-900">{t('Total')}</th>
                  {codes.map((c) => (
                    <th key={c.code} title={c.description} className="min-w-28 border-b border-l border-slate-200 border-l-slate-100 px-3 py-2.5 text-right font-medium">
                      <div className="font-mono text-slate-800">{c.code}</div>
                      <div className="max-w-28 truncate text-[10px] font-normal text-slate-400">{c.description}</div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.rows.map((r) => (
                  <tr key={r.id} className="group">
                    <td className={clsx(stickyA, 'border-b border-slate-100 bg-white px-4 py-3 font-semibold text-slate-900 group-hover:bg-slate-50')} title={nameOf(r.agency)}>{r.agency.code}</td>
                    <td className={clsx(stickyB, 'border-b border-slate-100 bg-white px-4 py-3 font-mono text-xs text-brand-800 group-hover:bg-slate-50')} title={r.rfw.title}>{r.rfw.code}</td>
                    {sources.map((s, i) => (
                      <td key={s.code} className={clsx('num border-b border-slate-100 px-4 py-3 text-right text-slate-600 group-hover:bg-slate-50', i === 0 && 'border-l border-l-slate-200')}>
                        {Number(r.funding[s.code]) ? int(r.funding[s.code]) : <span className="text-slate-300">—</span>}
                      </td>
                    ))}
                    <td className="num border-b border-slate-100 bg-brand-50/50 px-4 py-3 text-right font-semibold text-slate-900">
                      {int(r.total)}
                      <div className="text-[10px] font-normal text-slate-500">{t('{p} executed', { p: pct(r.utilization) })}</div>
                    </td>
                    {codes.map((c) => {
                      const a = r.allocations[c.code];
                      const used = a ? ratio(a.spent, a.allocated) : 0;
                      return (
                        <td key={c.code} className="border-b border-l border-slate-100 border-l-slate-100 p-0 group-hover:bg-slate-50">
                          <button
                            onClick={() => setCell({ row: r, code: c, alloc: a })}
                            className="block h-full w-full px-3 py-2.5 text-right transition-colors hover:bg-brand-50 focus:bg-brand-50 focus:outline-none"
                          >
                            {a ? (
                              <>
                                <div className="num font-medium text-slate-900">{int(a.allocated)}</div>
                                <div className="mt-1.5 flex h-1 w-full overflow-hidden rounded-full bg-slate-100">
                                  <div className={clsx('h-full', { success: 'bg-emerald-500', warning: 'bg-amber-500', danger: 'bg-rose-500' }[tone(used)])} style={{ width: `${Math.min(100, used)}%` }} />
                                </div>
                                <div className={clsx('num mt-1 text-[10px]', Number(a.spent) ? toneText[tone(used)] : 'text-slate-400')}>
                                  {Number(a.spent) ? t('{amount} spent', { amount: int(a.spent) }) : t('unspent')}
                                </div>
                              </>
                            ) : <span className="text-slate-300">—</span>}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
              <tfoot className="sticky bottom-0 z-20">
                <tr className="bg-slate-100 font-semibold text-slate-900">
                  <td className={clsx(stickyA, 'bg-slate-100 px-4 py-3')}>{t('Total')}</td>
                  <td className={clsx(stickyB, 'bg-slate-100 px-4 py-3')} />
                  {sources.map((s, i) => (
                    <td key={s.code} className={clsx('num px-4 py-3 text-right', i === 0 && 'border-l border-slate-200')}>{int(totals[s.code])}</td>
                  ))}
                  <td className="num bg-brand-100/60 px-4 py-3 text-right">{int(totals.total)}</td>
                  {codes.map((c) => (
                    <td key={c.code} className="num border-l border-slate-200 px-3 py-3 text-right">
                      {totals[`a_${c.code}`] ? int(totals[`a_${c.code}`]) : '—'}
                      {totals[`s_${c.code}`] ? <div className="text-[10px] font-normal text-slate-500">{t('{amount} spent', { amount: int(totals[`s_${c.code}`]) })}</div> : null}
                    </td>
                  ))}
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </Card>

      <AllocationDrawer cell={cell} closed={data.fiscal_year.is_closed} onClose={() => setCell(null)} />
    </div>
  );
}

function Legend({ className, label }) {
  return <span className="flex items-center gap-1.5"><span className={clsx('h-2 w-2 rounded-full', className)} />{label}</span>;
}

function AllocationDrawer({ cell, closed, onClose }) {
  const { can } = useAuth();
  const { refresh, openExpense } = useApp();
  const { t } = useT();
  const notify = useToast();
  const [value, setValue] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (cell) { setValue(cell.alloc ? String(cell.alloc.allocated) : ''); setError(''); }
  }, [cell]);

  if (!cell) return null;
  const { row, code, alloc } = cell;
  const allocated = Number(alloc?.allocated || 0);
  const spent = Number(alloc?.spent || 0);
  const used = ratio(spent, allocated);
  const unallocated = Number(row.total) - Number(row.allocated);
  const editable = can.manage && !closed;

  const save = async (e) => {
    e.preventDefault();
    setSaving(true); setError('');
    try {
      await api.post(`/budget-lines/${row.id}/set-allocation/`, { budget_code: code.id, amount: value || 0 });
      notify(t('Allocation for {code} updated', { code: code.code }));
      refresh();
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Drawer
      open
      onClose={onClose}
      title={`${code.code} · ${code.description}`}
      subtitle={`${row.agency.code} · RFW ${row.rfw.code} — ${code.category}`}
      width="max-w-md"
      footer={(
        <>
          {can.record && alloc && !closed && (
            <Button variant="secondary" icon={Plus} onClick={() => { onClose(); openExpense(null, { budget_line: row.id, budget_code: code.id }); }}>
              {t('Record expense')}
            </Button>
          )}
          {editable && <Button type="submit" form="alloc-form" loading={saving}>{t('Save')}</Button>}
        </>
      )}
    >
      <div className="space-y-6">
        <div className="grid grid-cols-2 gap-3">
          <Stat label={t('Allocated')} value={etb(allocated)} />
          <Stat label={t('Spent')} value={etb(spent)} />
          <Stat label={t('Amount left')} value={etb(allocated - spent)} strong />
          <Stat label={t('Execution')} value={pct(used)} />
        </div>
        <div>
          <div className="mb-1.5 flex justify-between text-xs text-slate-500"><span>{t('Execution')}</span><span className="num">{pct(used)}</span></div>
          <Progress value={used} tone={tone(used)} />
        </div>

        {editable ? (
          <form id="alloc-form" onSubmit={save} className="space-y-4 border-t border-slate-100 pt-5">
            {error && <Alert>{error}</Alert>}
            <Field label={t('Allocation (ETB)')} hint={t('Unallocated on this line: {amount}. Set to 0 to remove the allocation.', { amount: etb(unallocated) })}>
              <Input type="number" min="0" step="0.01" value={value} onChange={(e) => setValue(e.target.value)} className="num text-right" autoFocus />
            </Field>
            <p className="text-xs text-slate-500">
              {t('Allocation can’t go below the amount spent ({spent}), and total allocations can’t exceed the line’s funding ({total}).', { spent: amount(spent), total: amount(row.total) })}
            </p>
          </form>
        ) : (
          <Alert tone="info">{closed ? t('This fiscal year is closed.') : t('Only budget managers can change allocations.')}</Alert>
        )}
      </div>
    </Drawer>
  );
}

function Stat({ label, value, strong }) {
  return (
    <div className="rounded-lg border border-slate-200 p-3">
      <div className="text-[11px] text-slate-500">{label}</div>
      <div className={clsx('num mt-1 text-sm', strong ? 'font-semibold text-slate-900' : 'font-medium text-slate-700')}>{value}</div>
    </div>
  );
}
