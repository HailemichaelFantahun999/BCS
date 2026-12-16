import { useEffect, useMemo, useRef, useState } from 'react';
import clsx from 'clsx';
import {
  AlertTriangle, BookOpenCheck, CheckCircle2, FileSpreadsheet, FileText, Pencil, Plus, Trash2, Upload, X, XCircle,
} from 'lucide-react';
import api, { downloadFile, errorMessage } from '../lib/api';
import { etb, int, pct, ratio, tone } from '../lib/format';
import { useApp } from '../context/AppContext';
import { useAuth } from '../context/AuthContext';
import { useT } from '../i18n';
import {
  Alert, Badge, Button, Card, CardHeader, Checkbox, ConfirmDialog, Drawer, EmptyState, Field, Input, Progress,
  Select, Td, Textarea, Th, useToast,
} from '../components/ui';

export default function BudgetLines() {
  const { lines, scope, fiscalYear, refresh } = useApp();
  const { can } = useAuth();
  const { t, lang } = useT();
  const notify = useToast();
  const [editing, setEditing] = useState(null); // null | 'new' | line
  const [importing, setImporting] = useState(false);
  const [toDelete, setToDelete] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [downloading, setDownloading] = useState(null);
  const [selected, setSelected] = useState(() => new Set());
  const [bulkConfirm, setBulkConfirm] = useState(false);

  const visible = lines.filter((l) =>
    (!scope.agency || l.agency === Number(scope.agency)) && (!scope.rfw || l.rfw === Number(scope.rfw)));
  const editable = can.manage && !fiscalYear?.is_closed;

  // keep only selections that are still on screen (after filters, deletes, fiscal-year change)
  const visibleIds = visible.map((l) => l.id);
  const selectedVisible = visibleIds.filter((id) => selected.has(id));
  const allSelected = visibleIds.length > 0 && selectedVisible.length === visibleIds.length;
  const someSelected = selectedVisible.length > 0 && !allSelected;
  const selectAllRef = useRef(null);
  useEffect(() => {
    if (selectAllRef.current) selectAllRef.current.indeterminate = someSelected;
  }, [someSelected]);
  useEffect(() => { setSelected(new Set()); }, [fiscalYear?.id]);

  const toggleAll = () => setSelected(allSelected ? new Set() : new Set(visibleIds));
  const toggleOne = (id) => setSelected((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  const confirmBulkDelete = async () => {
    setDeleting(true);
    try {
      const { data } = await api.post('/budget-lines/bulk-delete/', { ids: selectedVisible });
      if (data.deleted) notify(t('{n} budget lines deleted', { n: data.deleted }));
      if (data.skipped.length) {
        const reasons = { 'has expenses': t('has expenses'), 'closed fiscal year': t('closed fiscal year') };
        const names = data.skipped.slice(0, 3).map((x) => `${x.line} (${reasons[x.reason] || x.reason})`).join(', ');
        const more = data.skipped.length > 3 ? ` ${t('and {n} more', { n: data.skipped.length - 3 })}` : '';
        notify(t('Not deleted: {lines}', { lines: names + more }), 'error');
      }
      setSelected(new Set(data.skipped.map((x) => x.id)));
      setBulkConfirm(false);
      refresh();
    } catch (err) {
      notify(errorMessage(err), 'error');
    } finally {
      setDeleting(false);
    }
  };

  const confirmDelete = async () => {
    setDeleting(true);
    try {
      await api.delete(`/budget-lines/${toDelete.id}/`);
      notify(t('Budget line deleted'));
      setToDelete(null);
      refresh();
    } catch (err) {
      notify(errorMessage(err), 'error');
    } finally {
      setDeleting(false);
    }
  };

  const statement = async (l) => {
    setDownloading(l.id);
    try {
      await downloadFile(`/reports/pdf/line/${l.id}/`, { lang }, `statement_${l.agency_code}_${l.rfw_code}.pdf`);
    } catch (err) {
      notify(errorMessage(err), 'error');
    } finally {
      setDownloading(null);
    }
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader
          title={t('Budget lines · {fy}', { fy: fiscalYear?.name || '' })}
          subtitle={t("Each line is a department's budget for one RFW, split by funding source and allocated to budget codes.")}
          actions={editable && (
            <>
              <Button variant="secondary" icon={Upload} onClick={() => setImporting(true)}>{t('Import Excel')}</Button>
              <Button icon={Plus} onClick={() => setEditing('new')}>{t('New budget line')}</Button>
            </>
          )}
        />
        {editable && selectedVisible.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-brand-100 bg-brand-50/60 px-4 py-2.5">
            <span className="text-sm font-medium text-brand-900">
              {t('{n} of {total} selected', { n: selectedVisible.length, total: visibleIds.length })}
            </span>
            <div className="flex gap-2">
              <Button variant="secondary" size="sm" onClick={() => setSelected(new Set())}>{t('Clear selection')}</Button>
              <Button variant="danger" size="sm" icon={Trash2} onClick={() => setBulkConfirm(true)}>{t('Delete selected')}</Button>
            </div>
          </div>
        )}
        {visible.length === 0 ? (
          <EmptyState icon={BookOpenCheck} title={t('No budget lines')} message={t('Create the first budget line for this fiscal year, or import them from Excel.')} />
        ) : (
          <div className="scroll-thin overflow-x-auto">
            <table className="w-full">
              <thead className="border-b border-slate-100 bg-slate-50/60">
                <tr>
                  {editable && (
                    <Th className="w-10">
                      <input
                        ref={selectAllRef}
                        type="checkbox"
                        aria-label={t('Select all')}
                        title={t('Select all')}
                        checked={allSelected}
                        onChange={toggleAll}
                        className="h-4 w-4 cursor-pointer rounded border-slate-300 text-brand-700 focus:ring-brand-600"
                      />
                    </Th>
                  )}
                  <Th>{t('Department')}</Th><Th>RFW</Th><Th>{t('Funding sources')}</Th>
                  <Th align="right">{t('Total budget')}</Th><Th align="right">{t('Allocated')}</Th><Th align="right">{t('Spent')}</Th>
                  <Th className="w-44">{t('Execution')}</Th><Th className="w-28" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visible.map((l) => {
                  const used = ratio(l.total_spent, l.total_funding);
                  const allocPct = ratio(l.total_allocated, l.total_funding);
                  return (
                    <tr key={l.id} className={clsx('group hover:bg-slate-50/60', selected.has(l.id) && 'bg-brand-50/40')}>
                      {editable && (
                        <Td className="w-10">
                          <input
                            type="checkbox"
                            aria-label={t('Select')}
                            checked={selected.has(l.id)}
                            onChange={() => toggleOne(l.id)}
                            className="h-4 w-4 cursor-pointer rounded border-slate-300 text-brand-700 focus:ring-brand-600"
                          />
                        </Td>
                      )}
                      <Td>
                        <div className="font-medium text-slate-900">{l.agency_code}</div>
                        {l.agency_name !== l.agency_code && <div className="text-xs text-slate-500">{l.agency_name}</div>}
                      </Td>
                      <Td>
                        <div className="font-mono text-xs text-brand-800">{l.rfw_code}</div>
                        {l.rfw_title && <div className="max-w-[14rem] truncate text-xs text-slate-500">{l.rfw_title}</div>}
                      </Td>
                      <Td><div className="flex flex-wrap gap-1">{l.fundings.map((f) => <Badge key={f.funding_source}>{f.code}</Badge>)}</div></Td>
                      <Td align="right" className="num font-medium text-slate-900">
                        {etb(l.total_funding)}
                        {l.required_budget != null && Number(l.required_budget) > 0 && (
                          <div className="text-[11px] font-normal text-slate-400">{t('Required {amount}', { amount: int(l.required_budget) })}</div>
                        )}
                        {l.funding_gap != null && Number(l.funding_gap) !== 0 && (
                          <div className="text-[11px] font-normal text-amber-600">{t('Gap {amount}', { amount: int(l.funding_gap) })}</div>
                        )}
                      </Td>
                      <Td align="right" className="num text-slate-600">
                        {int(l.total_allocated)}
                        <div className="text-[11px] text-slate-400">{t('{p} of budget', { p: pct(allocPct) })}</div>
                      </Td>
                      <Td align="right" className="num text-slate-600">
                        {int(l.total_spent)}
                      </Td>
                      <Td>
                        <div className="flex items-center gap-2">
                          <Progress value={used} tone={tone(used)} />
                          <span className="num w-12 text-right text-xs text-slate-500">{pct(used)}</span>
                        </div>
                      </Td>
                      <Td align="right">
                        <div className="flex justify-end gap-0.5 opacity-60 group-hover:opacity-100">
                          <Button variant="ghost" size="icon" title={t('PDF statement')} loading={downloading === l.id} onClick={() => statement(l)}>
                            {downloading !== l.id && <FileText className="h-3.5 w-3.5" />}
                          </Button>
                          {editable && (
                            <>
                              <Button variant="ghost" size="icon" title={t('Edit')} onClick={() => setEditing(l)}><Pencil className="h-3.5 w-3.5" /></Button>
                              <Button variant="danger-ghost" size="icon" title={t('Delete')} onClick={() => setToDelete(l)}><Trash2 className="h-3.5 w-3.5" /></Button>
                            </>
                          )}
                        </div>
                      </Td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <BudgetLineDrawer line={editing} onClose={() => setEditing(null)} />
      <ImportDrawer open={importing} onClose={() => setImporting(false)} />
      <ConfirmDialog
        open={!!toDelete}
        title={t('Delete budget line?')}
        message={t('{line} and all its allocations will be removed. Lines with expenses cannot be deleted.', { line: `${toDelete?.agency_code} · RFW ${toDelete?.rfw_code}` })}
        loading={deleting}
        onConfirm={confirmDelete}
        onCancel={() => setToDelete(null)}
      />
      <ConfirmDialog
        open={bulkConfirm}
        title={t('Delete {n} budget lines?', { n: selectedVisible.length })}
        message={t('The selected lines and all their allocations will be removed. Lines with expenses are skipped.')}
        confirmLabel={t('Delete selected')}
        loading={deleting}
        onConfirm={confirmBulkDelete}
        onCancel={() => setBulkConfirm(false)}
      />
    </div>
  );
}

/* ------------------------------------------------------------------ create / edit */
const PLAN_KEYS = ['target_annual', 'target_q4', 'target_sene', 'required_budget', 'funding_gap'];
const EMPTY_PLAN = { ...Object.fromEntries(PLAN_KEYS.map((k) => [k, ''])), partner_sources: '' };
function BudgetLineDrawer({ line, onClose }) {
  const { agencies, rfws, fundingSources, budgetCodes, fiscalYear, refresh } = useApp();
  const { t, nameOf } = useT();
  const notify = useToast();
  const open = !!line;
  const isNew = line === 'new';
  const [form, setForm] = useState({ agency: '', rfw: '', notes: '', ...EMPTY_PLAN });
  const [funding, setFunding] = useState({});
  const [allocs, setAllocs] = useState([]);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setError('');
    if (isNew) {
      setForm({ agency: '', rfw: '', notes: '', ...EMPTY_PLAN }); setFunding({}); setAllocs([{ budget_code: '', amount: '' }]);
    } else {
      setForm({
        agency: String(line.agency), rfw: String(line.rfw), notes: line.notes || '',
        ...Object.fromEntries(PLAN_KEYS.map((k) => [k, line[k] == null ? '' : String(Number(line[k]))])),
        partner_sources: line.partner_sources || '',
      });
      setFunding(Object.fromEntries(line.fundings.map((f) => [f.funding_source, String(f.amount)])));
      setAllocs(line.allocations.map((a) => ({ budget_code: String(a.budget_code), amount: String(a.amount) })));
    }
  }, [open, isNew, line]);

  const totalFunding = Object.values(funding).reduce((s, v) => s + (Number(v) || 0), 0);
  const totalAlloc = allocs.reduce((s, a) => s + (Number(a.amount) || 0), 0);
  const unallocated = totalFunding - totalAlloc;
  const usedCodes = useMemo(() => new Set(allocs.map((a) => Number(a.budget_code))), [allocs]);
  const committed = isNew ? {} : line?.committed_by_code || {};

  const setAlloc = (i, key, value) => setAllocs((rows) => rows.map((r, j) => (j === i ? { ...r, [key]: value } : r)));

  const submit = async (e) => {
    e.preventDefault();
    setSaving(true); setError('');
    const payload = {
      fiscal_year: fiscalYear.id,
      agency: Number(form.agency),
      rfw: Number(form.rfw),
      notes: form.notes,
      ...Object.fromEntries(PLAN_KEYS.map((k) => [k, form[k] === '' ? null : form[k]])),
      partner_sources: form.partner_sources,
      fundings: Object.entries(funding).filter(([, v]) => Number(v) > 0).map(([id, v]) => ({ funding_source: Number(id), amount: v })),
      allocations: allocs.filter((a) => a.budget_code && Number(a.amount) > 0).map((a) => ({ budget_code: Number(a.budget_code), amount: a.amount })),
    };
    try {
      if (isNew) await api.post('/budget-lines/', payload);
      else await api.put(`/budget-lines/${line.id}/`, payload);
      notify(isNew ? t('Budget line created') : t('Budget line updated'));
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
      open={open}
      onClose={onClose}
      width="max-w-2xl"
      title={isNew ? t('New budget line') : t('Edit {line}', { line: `${line?.agency_code} · RFW ${line?.rfw_code}` })}
      subtitle={fiscalYear?.name}
      footer={(
        <>
          <Button variant="secondary" onClick={onClose}>{t('Cancel')}</Button>
          <Button type="submit" form="line-form" loading={saving} disabled={unallocated < 0}>{isNew ? t('Create budget line') : t('Save changes')}</Button>
        </>
      )}
    >
      <form id="line-form" onSubmit={submit} className="space-y-6">
        {error && <Alert>{error}</Alert>}

        <section className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label={t('Department')} required>
            <Select required value={form.agency} onChange={(e) => setForm({ ...form, agency: e.target.value })}>
              <option value="">{t('Select department…')}</option>
              {agencies.filter((a) => a.is_active || String(a.id) === form.agency).map((a) => <option key={a.id} value={a.id}>{a.code} — {nameOf(a)}</option>)}
            </Select>
          </Field>
          <Field label={t('RFW code')} required>
            <Select required value={form.rfw} onChange={(e) => setForm({ ...form, rfw: e.target.value })}>
              <option value="">{t('Select RFW…')}</option>
              {rfws.filter((r) => r.is_active || String(r.id) === form.rfw).map((r) => <option key={r.id} value={r.id}>{r.code}{r.title ? ` — ${r.title}` : ''}</option>)}
            </Select>
          </Field>
        </section>

        <section>
          <h4 className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-500">{t('Funding by source')}</h4>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {fundingSources.filter((s) => s.is_active || funding[s.id]).map((s) => (
              <Field key={s.id} label={nameOf(s)}>
                <Input type="number" min="0" step="0.01" placeholder="0.00" className="num text-right"
                  value={funding[s.id] ?? ''} onChange={(e) => setFunding({ ...funding, [s.id]: e.target.value })} />
              </Field>
            ))}
          </div>
        </section>

        <section>
          <div className="mb-3 flex items-center justify-between">
            <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">{t('Allocation by budget code')}</h4>
            <Button type="button" variant="ghost" size="sm" icon={Plus} onClick={() => setAllocs([...allocs, { budget_code: '', amount: '' }])}>{t('Add code')}</Button>
          </div>
          <div className="space-y-2">
            {allocs.map((a, i) => {
              const used = Number(committed[a.budget_code] || 0);
              return (
                <div key={i} className="flex items-start gap-2">
                  <Select className="flex-1" value={a.budget_code} onChange={(e) => setAlloc(i, 'budget_code', e.target.value)}>
                    <option value="">{t('Select budget code…')}</option>
                    {budgetCodes.filter((c) => (c.is_active && !usedCodes.has(c.id)) || c.id === Number(a.budget_code)).map((c) => (
                      <option key={c.id} value={c.id}>{c.code} · {c.description}</option>
                    ))}
                  </Select>
                  <div className="w-44">
                    <Input type="number" min="0" step="0.01" placeholder="0.00" className="num text-right"
                      value={a.amount} onChange={(e) => setAlloc(i, 'amount', e.target.value)} />
                    {used > 0 && <div className="num mt-1 text-right text-[11px] text-slate-500">{t('{amount} spent', { amount: int(used) })}</div>}
                  </div>
                  <Button type="button" variant="ghost" size="icon" title={t('Remove')} onClick={() => setAllocs(allocs.filter((_, j) => j !== i))} disabled={used > 0}>
                    <X className="h-4 w-4" />
                  </Button>
                </div>
              );
            })}
          </div>
        </section>

        <section className="rounded-lg border border-slate-200 bg-slate-50 p-4">
          <dl className="grid grid-cols-3 gap-4 text-sm">
            <div><dt className="text-xs text-slate-500">{t('Total funding')}</dt><dd className="num mt-0.5 font-semibold text-slate-900">{etb(totalFunding)}</dd></div>
            <div><dt className="text-xs text-slate-500">{t('Allocated')}</dt><dd className="num mt-0.5 font-semibold text-slate-900">{etb(totalAlloc)}</dd></div>
            <div>
              <dt className="text-xs text-slate-500">{t('Unallocated')}</dt>
              <dd className={clsx('num mt-0.5 font-semibold', unallocated < 0 ? 'text-rose-600' : 'text-emerald-700')}>{etb(unallocated)}</dd>
            </div>
          </dl>
          <Progress className="mt-3" value={ratio(totalAlloc, totalFunding)} tone={unallocated < 0 ? 'danger' : 'brand'} />
          {unallocated < 0 && <p className="mt-2 text-xs text-rose-600">{t('Allocations exceed total funding.')}</p>}
        </section>

        <section>
          <h4 className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-500">{t('Annual plan')}</h4>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            {[['target_annual', t('Annual target')], ['target_q4', t('Q4 target')], ['target_sene', t('Sene target')]].map(([k, label]) => (
              <Field key={k} label={label}>
                <Input type="number" step="any" className="num text-right" value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} />
              </Field>
            ))}
            <Field label={t('Required budget (ETB)')}>
              <Input type="number" step="0.01" className="num text-right" value={form.required_budget} onChange={(e) => setForm({ ...form, required_budget: e.target.value })} />
            </Field>
            <Field label={t('Funding gap (ETB)')}>
              <Input type="number" step="0.01" className="num text-right" value={form.funding_gap} onChange={(e) => setForm({ ...form, funding_gap: e.target.value })} />
            </Field>
            <Field label={t('Partner source(s)')}>
              <Input value={form.partner_sources} onChange={(e) => setForm({ ...form, partner_sources: e.target.value })} />
            </Field>
          </div>
          {!isNew && line?.partner_breakdown?.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-2">
              {line.partner_breakdown.map((p) => (
                <span key={p.label} className="rounded-md bg-slate-100 px-2 py-1 text-xs text-slate-600">
                  {p.label}: <span className="num font-medium text-slate-800">{etb(p.amount)}</span>
                </span>
              ))}
            </div>
          )}
        </section>

        <Field label={t('Notes')}>
          <Textarea rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
        </Field>
      </form>
    </Drawer>
  );
}

/* ------------------------------------------------------------------ Excel import */
function ImportDrawer({ open, onClose }) {
  const { fiscalYear, refresh, reloadReference } = useApp();
  const { t } = useT();
  const notify = useToast();
  const inputRef = useRef(null);
  const [file, setFile] = useState(null);
  const [layout, setLayout] = useState('annual_plan');
  const [createMissing, setCreateMissing] = useState(true);
  const [skipEmpty, setSkipEmpty] = useState(false);
  const [issuesOnly, setIssuesOnly] = useState(false);
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (open) { setFile(null); setResult(null); setError(''); setLayout('annual_plan'); setCreateMissing(true); setSkipEmpty(false); setIssuesOnly(false); }
  }, [open]);

  const chooseLayout = (value) => {
    setLayout(value); setResult(null);
    setCreateMissing(value === 'annual_plan');
  };
  const shownRows = (result?.rows || []).filter((r) => !issuesOnly || r.errors.length || r.warnings?.length);

  const send = async (dryRun) => {
    if (!file) return;
    setBusy(dryRun ? 'check' : 'import'); setError('');
    const body = new FormData();
    body.append('file', file);
    body.append('fiscal_year', fiscalYear.id);
    body.append('dry_run', dryRun ? '1' : '0');
    body.append('create_missing', createMissing ? '1' : '0');
    body.append('layout', layout);
    body.append('skip_empty', skipEmpty ? '1' : '0');
    try {
      const { data } = await api.post('/budget-lines/import-xlsx/', body);
      setResult(data);
      if (data.committed) {
        notify(t('Imported {c} new and {u} updated budget lines', { c: data.summary.create, u: data.summary.update }));
        await reloadReference();
        refresh();
        onClose();
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy('');
    }
  };

  const template = async (withData) => {
    try {
      await downloadFile('/budget-lines/export-xlsx/', { fiscal_year: fiscalYear.id, ...(withData ? {} : { template: 1 }) },
        `budget_${withData ? 'matrix' : 'template'}.xlsx`);
    } catch (err) {
      notify(errorMessage(err), 'error');
    }
  };

  return (
    <Drawer
      open={open}
      onClose={onClose}
      width="max-w-3xl"
      title={t('Import budget from Excel')}
      subtitle={fiscalYear?.name}
      footer={(
        <>
          <Button variant="secondary" onClick={onClose}>{t('Cancel')}</Button>
          <Button variant="secondary" disabled={!file} loading={busy === 'check'} onClick={() => send(true)}>{t('Validate')}</Button>
          <Button disabled={!file || !result?.ok} loading={busy === 'import'} onClick={() => send(false)}>
            {result?.ok ? t('Import {n} lines', { n: result.summary.rows }) : t('Import')}
          </Button>
        </>
      )}
    >
      <div className="space-y-5">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {[
            ['annual_plan', t('Annual plan workbook'), t('Your plan file as it is. Columns A–U are ignored; columns V → end are read.')],
            ['template', t('System template'), t('One row per department + RFW, headers in row 1 (download below).')],
          ].map(([value, title, desc]) => (
            <button
              key={value}
              type="button"
              onClick={() => chooseLayout(value)}
              className={clsx('rounded-lg border p-3 text-left transition-colors',
                layout === value ? 'border-brand-600 bg-brand-50 ring-1 ring-brand-600' : 'border-slate-200 hover:border-slate-300')}
            >
              <div className="text-sm font-medium text-slate-900">{title}</div>
              <div className="mt-0.5 text-xs text-slate-500">{desc}</div>
            </button>
          ))}
        </div>

        <ol className="space-y-3 text-sm text-slate-600">
          <li className="flex gap-3">
            <Step n={1} />
            {layout === 'annual_plan' ? (
              <div>
                {t('Use the annual plan workbook directly. From column V onward the import reads:')}
                <ul className="mt-1.5 grid grid-cols-1 gap-x-6 gap-y-0.5 text-xs text-slate-500 sm:grid-cols-2">
                  <li>V–X · {t('Sene, Q4 and annual targets')}</li>
                  <li>Y–Z · {t('Department and RFW')}</li>
                  <li>AA · {t('Required budget')}</li>
                  <li>AB–AD · {t('Funding per source')}</li>
                  <li>AE · {t('Total (cross-check only)')}</li>
                  <li>AF–AG · {t('Funding gap and partner sources')}</li>
                  <li>AH–AU · {t('Partner amounts (Source 1–14)')}</li>
                  <li>AV → · {t('Budget-code allocations')}</li>
                </ul>
              </div>
            ) : (
              <div>
                {t('Download the template (or the current matrix), fill one row per department + RFW with funding and code allocations.')}
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button size="sm" variant="secondary" icon={FileSpreadsheet} onClick={() => template(false)}>{t('Blank template')}</Button>
                  <Button size="sm" variant="secondary" icon={FileSpreadsheet} onClick={() => template(true)}>{t('Current matrix')}</Button>
                </div>
              </div>
            )}
          </li>
          <li className="flex gap-3">
            <Step n={2} />
            <div className="flex-1">
              {t('Upload the workbook and validate it. Nothing is saved until you click Import.')}
              <button
                type="button"
                onClick={() => inputRef.current?.click()}
                className="mt-2 flex w-full flex-col items-center justify-center rounded-lg border-2 border-dashed border-slate-300 px-4 py-6 text-center transition-colors hover:border-brand-400 hover:bg-brand-50/40"
              >
                <Upload className="h-5 w-5 text-slate-400" />
                <span className="mt-2 text-sm font-medium text-slate-700">{file ? file.name : t('Choose .xlsx file')}</span>
                <span className="text-xs text-slate-400">{t('Max 10 MB')}</span>
              </button>
              <input ref={inputRef} type="file" accept=".xlsx" className="hidden"
                onChange={(e) => { setFile(e.target.files?.[0] || null); setResult(null); e.target.value = ''; }} />
              <div className="mt-3 flex flex-col gap-2">
                <Checkbox label={t('Create missing departments / RFW codes')} checked={createMissing} onChange={(e) => { setCreateMissing(e.target.checked); setResult(null); }} />
                <Checkbox label={t('Skip activities that have no budget (targets only)')} checked={skipEmpty} onChange={(e) => { setSkipEmpty(e.target.checked); setResult(null); }} />
              </div>
            </div>
          </li>
        </ol>

        {error && <Alert>{error}</Alert>}
        {result && !result.ok && result.error && <Alert>{result.error}</Alert>}
        {result?.ok && <Alert tone="info">{t('Validation passed: {c} lines will be created and {u} updated.', { c: result.summary.create, u: result.summary.update })}</Alert>}
        {result?.ignored_columns?.length > 0 && (
          <Alert tone="warning">{t('Ignored columns: {cols}', { cols: result.ignored_columns.join(', ') })}</Alert>
        )}

        {result?.mapping && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Mini label={t('Rows read')} value={int(result.summary.rows)} />
            <Mini label={t('Total budget')} value={etb(result.summary.budget)} />
            <Mini label={t('Allocated to codes')} value={etb(result.summary.allocated)} />
            <Mini label={t('Warnings / skipped')} value={`${result.summary.warnings} / ${result.summary.skipped_empty}`} />
          </div>
        )}
        {result?.summary?.by_source && Object.keys(result.summary.by_source).length > 0 && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg bg-slate-50 p-2.5 text-xs">
            <span className="font-semibold text-slate-600">{t('Funding by source')}:</span>
            {Object.entries(result.summary.by_source).map(([code, amt]) => (
              <Badge key={code} tone="brand">{code}: {etb(amt)}</Badge>
            ))}
          </div>
        )}
        {result?.mapping && (
          <p className="text-xs text-slate-500">
            {t('Sheet “{sheet}”, headers in row {row}. Department {a}, RFW {r}, funding {f}, {n} budget-code columns.', {
              sheet: result.mapping.sheet, row: result.mapping.header_row, a: result.mapping.agency, r: result.mapping.rfw,
              f: Object.entries(result.mapping.funding).map(([k, v]) => `${k} ${v}`).join(', '), n: result.mapping.codes,
            })}
          </p>
        )}

        {result?.rows?.length > 0 && (
          <>
            <Checkbox label={t('Show only rows with errors or warnings')} checked={issuesOnly} onChange={(e) => setIssuesOnly(e.target.checked)} />
            <div className="overflow-hidden rounded-lg border border-slate-200">
              <table className="w-full">
                <thead className="bg-slate-50">
                  <tr><Th>{t('Row')}</Th><Th>{t('Department')}</Th><Th>RFW</Th><Th align="right">{t('Total')}</Th><Th align="right">{t('Allocated')}</Th><Th>{t('Result')}</Th></tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {shownRows.map((r) => (
                    <tr key={r.row} className={r.errors.length ? 'bg-rose-50/40' : r.warnings?.length ? 'bg-amber-50/50' : ''}>
                      <Td className="num text-slate-500">{r.row}</Td>
                      <Td className="font-medium">{r.agency}</Td>
                      <Td className="font-mono text-xs">{r.rfw}</Td>
                      <Td align="right" className="num">{int(r.total)}</Td>
                      <Td align="right" className="num">{int(r.allocated)}</Td>
                      <Td>
                        {r.errors.length ? (
                          <div className="flex gap-1.5 text-xs text-rose-700"><XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />{r.errors.join(' ')}</div>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 text-xs text-emerald-700">
                            <CheckCircle2 className="h-3.5 w-3.5" />{r.action === 'create' ? t('New line') : t('Update')}
                          </span>
                        )}
                        {r.warnings?.map((w) => (
                          <div key={w} className="mt-1 flex gap-1.5 text-xs text-amber-800"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />{w}</div>
                        ))}
                      </Td>
                    </tr>
                  ))}
                  {!shownRows.length && <tr><td colSpan={6} className="px-4 py-6 text-center text-sm text-slate-500">{t('No issues found.')}</td></tr>}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </Drawer>
  );
}

function Mini({ label, value }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
      <div className="text-[11px] text-slate-500">{label}</div>
      <div className="num mt-0.5 truncate text-sm font-semibold text-slate-900" title={value}>{value}</div>
    </div>
  );
}

function Step({ n }) {
  return <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-100 text-xs font-semibold text-brand-800">{n}</span>;
}
