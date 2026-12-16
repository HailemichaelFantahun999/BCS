import { useEffect, useMemo, useState } from 'react';
import clsx from 'clsx';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import api, { errorMessage, fieldErrors } from '../lib/api';
import { etb, ratio, tone } from '../lib/format';
import { useApp } from '../context/AppContext';
import { useT } from '../i18n';
import { Alert, Button, Drawer, Field, Input, Progress, Select, Textarea, useToast } from './ui';

const today = () => new Date().toISOString().slice(0, 10);

const emptyForm = (preset, lines) => {
  const line = preset?.budget_line ? lines.find((l) => l.id === Number(preset.budget_line)) : null;
  return {
    agency: line?.agency ?? '',
    budget_line: preset?.budget_line ?? '',
    budget_code: preset?.budget_code ?? '',
    funding_source: preset?.funding_source ?? '',
    date: today(),
    amount: '',
    description: '',
  };
};

/**
 * Record or correct an expense. The officer picks department (agency) → RFW → budget code →
 * funding source; the amount left on each is shown live and the form will not submit an amount
 * above what is left. The server applies the same limits.
 */
export default function ExpenseDrawer({ open, expense, preset, onClose }) {
  const { lines, agencies, budgetCodes, fundingSources, fiscalYear, refresh } = useApp();
  const { t, nameOf } = useT();
  const notify = useToast();
  const [form, setForm] = useState(() => emptyForm(null, []));
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setErrors({}); setFormError('');
    if (expense) {
      const line = lines.find((l) => l.id === expense.budget_line);
      setForm({
        agency: line?.agency ?? '',
        budget_line: expense.budget_line, budget_code: expense.budget_code, funding_source: expense.funding_source,
        date: expense.date, amount: String(expense.amount), description: expense.description || '',
      });
    } else {
      setForm(emptyForm(preset, lines));
    }
    // Only reset when the drawer opens or the target changes, not when lines refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, expense, preset]);

  const codeMap = useMemo(() => Object.fromEntries(budgetCodes.map((c) => [c.id, c])), [budgetCodes]);
  const sourceMap = useMemo(() => Object.fromEntries(fundingSources.map((s) => [s.id, s])), [fundingSources]);

  // Departments that have at least one budget line this year, and the RFWs of the chosen one.
  const agencyOptions = useMemo(() => {
    const ids = new Set(lines.map((l) => l.agency));
    return agencies.filter((a) => ids.has(a.id));
  }, [lines, agencies]);
  const rfwLines = useMemo(
    () => lines.filter((l) => l.agency === Number(form.agency)).sort((a, b) => a.rfw_code.localeCompare(b.rfw_code)),
    [lines, form.agency],
  );
  const line = lines.find((l) => l.id === Number(form.budget_line));

  // When correcting an expense, its current amount is already counted as spent; give it back.
  const ownAmount = (key, id) =>
    expense && expense.budget_line === line?.id && expense[key] === id ? Number(expense.amount) : 0;
  const ownOnLine = expense && expense.budget_line === line?.id ? Number(expense.amount) : 0;

  const codeOptions = (line?.allocations || []).map((a) => {
    const used = Number(line.committed_by_code[a.budget_code] || 0) - ownAmount('budget_code', a.budget_code);
    return { ...a, used, remaining: Number(a.amount) - used };
  });
  const sourceOptions = (line?.fundings || []).filter((f) => Number(f.amount) > 0).map((f) => {
    const used = Number(line.committed_by_source[f.funding_source] || 0) - ownAmount('funding_source', f.funding_source);
    return { ...f, used, remaining: Number(f.amount) - used };
  });

  const selectedCode = codeOptions.find((c) => c.budget_code === Number(form.budget_code));
  const selectedSource = sourceOptions.find((s) => s.funding_source === Number(form.funding_source));
  const amountNum = Number(form.amount) || 0;

  // The most this payment can be: the tighter of the code allocation and the funding source.
  const limit = selectedCode && selectedSource ? Math.min(selectedCode.remaining, selectedSource.remaining) : null;
  const overBy = limit !== null && amountNum > limit ? amountNum - limit : 0;

  const set = (key) => (e) => {
    const value = e.target.value;
    setForm((f) => {
      const next = { ...f, [key]: value };
      if (key === 'agency') { next.budget_line = ''; next.budget_code = ''; next.funding_source = ''; }
      if (key === 'budget_line') { next.budget_code = ''; next.funding_source = ''; }
      return next;
    });
    setErrors((er) => ({ ...er, [key]: undefined }));
  };

  const submit = async (e) => {
    e.preventDefault();
    if (overBy > 0) return;
    setSaving(true); setFormError(''); setErrors({});
    const { agency: _agency, ...rest } = form;
    const payload = {
      ...rest,
      budget_line: Number(form.budget_line), budget_code: Number(form.budget_code),
      funding_source: Number(form.funding_source),
    };
    try {
      const { data } = expense ? await api.put(`/expenses/${expense.id}/`, payload) : await api.post('/expenses/', payload);
      notify(expense ? t('Expense {no} updated', { no: data.txn_no }) : t('Expense {no} recorded', { no: data.txn_no }));
      refresh();
      onClose();
    } catch (err) {
      const fe = fieldErrors(err);
      setErrors(fe);
      if (fe.non_field_errors || fe.detail || !Object.keys(fe).length) setFormError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const closed = fiscalYear?.is_closed;
  const lineLeft = line ? Number(line.total_funding) - Number(line.total_spent) + ownOnLine : 0;

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title={expense ? t('Edit expense {no}', { no: expense.txn_no }) : t('Record expense')}
      subtitle={fiscalYear ? t('Fiscal year {name}', { name: fiscalYear.name }) : undefined}
      footer={(
        <>
          <Button variant="secondary" onClick={onClose}>{t('Cancel')}</Button>
          <Button type="submit" form="expense-form" loading={saving} disabled={closed || overBy > 0}>
            {expense ? t('Save changes') : t('Record expense')}
          </Button>
        </>
      )}
    >
      <form id="expense-form" onSubmit={submit} className="space-y-5">
        {closed && <Alert tone="warning">{t('This fiscal year is closed. Expenses can no longer be recorded.')}</Alert>}
        {formError && <Alert>{formError}</Alert>}

        <section className="space-y-4">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">{t('Budget')}</h4>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label={t('Department')} required>
              <Select value={form.agency} onChange={set('agency')} required>
                <option value="">{t('Select department…')}</option>
                {agencyOptions.map((a) => (
                  <option key={a.id} value={a.id}>{a.code}{nameOf(a) && nameOf(a) !== a.code ? ` — ${nameOf(a)}` : ''}</option>
                ))}
              </Select>
            </Field>
            <Field label="RFW" required error={errors.budget_line}>
              <Select value={form.budget_line} onChange={set('budget_line')} required disabled={!form.agency} invalid={!!errors.budget_line}>
                <option value="">{form.agency ? t('Select RFW…') : t('Choose a department first')}</option>
                {rfwLines.map((l) => (
                  <option key={l.id} value={l.id}>{l.rfw_code}{l.rfw_title ? ` — ${l.rfw_title}` : ''}</option>
                ))}
              </Select>
            </Field>
          </div>

          {line && (
            <div className="flex items-center justify-between rounded-lg bg-brand-50 px-3 py-2 text-xs ring-1 ring-inset ring-brand-100">
              <span className="text-brand-900">{t('Left in {agency} · RFW {rfw}', { agency: line.agency_code, rfw: line.rfw_code })}</span>
              <span className="num font-semibold text-brand-900">{etb(lineLeft)}</span>
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label={t('Budget code')} required error={errors.budget_code}>
              <Select value={form.budget_code} onChange={set('budget_code')} required disabled={!line} invalid={!!errors.budget_code}>
                <option value="">{line ? (codeOptions.length ? t('Select code…') : t('No codes allocated on this RFW')) : t('Choose an RFW first')}</option>
                {codeOptions.map((c) => (
                  <option key={c.budget_code} value={c.budget_code} disabled={c.remaining <= 0}>
                    {c.code} · {codeMap[c.budget_code]?.description} — {c.remaining > 0 ? t('{amount} left', { amount: etb(c.remaining) }) : t('fully used')}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('Funding source')} required error={errors.funding_source}>
              <Select value={form.funding_source} onChange={set('funding_source')} required disabled={!line} invalid={!!errors.funding_source}>
                <option value="">{line ? t('Select source…') : t('Choose an RFW first')}</option>
                {sourceOptions.map((s) => (
                  <option key={s.funding_source} value={s.funding_source} disabled={s.remaining <= 0}>
                    {nameOf(sourceMap[s.funding_source]) || s.code} — {s.remaining > 0 ? t('{amount} left', { amount: etb(s.remaining) }) : t('fully used')}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          {(selectedCode || selectedSource) && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {selectedCode && <Availability label={`${t('Code')} ${selectedCode.code}`} total={selectedCode.amount} used={selectedCode.used} payment={amountNum} />}
              {selectedSource && <Availability label={nameOf(sourceMap[selectedSource.funding_source])} total={selectedSource.amount} used={selectedSource.used} payment={amountNum} />}
            </div>
          )}
        </section>

        <section className="space-y-4 border-t border-slate-100 pt-5">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">{t('Payment')}</h4>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label={t('Date')} required error={errors.date}>
              <Input type="date" value={form.date} onChange={set('date')} required min={fiscalYear?.start_date} max={fiscalYear?.end_date} invalid={!!errors.date} />
            </Field>
            <Field
              label={t('Amount (ETB)')}
              required
              error={errors.amount}
              hint={limit !== null && !overBy ? t('Up to {amount}', { amount: etb(limit) }) : undefined}
            >
              <Input
                type="number" min="0.01" step="0.01" max={limit !== null ? Math.max(limit, 0).toFixed(2) : undefined}
                inputMode="decimal" placeholder="0.00" value={form.amount} onChange={set('amount')} required
                invalid={!!errors.amount || overBy > 0} className="num text-right"
              />
            </Field>
          </div>

          {limit !== null && amountNum > 0 && (
            overBy > 0 ? (
              <div className="flex items-start gap-2.5 rounded-lg bg-rose-50 px-3 py-2.5 text-sm text-rose-800 ring-1 ring-inset ring-rose-200">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  {t('This is {over} over the budget limit. The most you can record on this code and source is {limit}.', { over: etb(overBy), limit: etb(Math.max(limit, 0)) })}
                </span>
              </div>
            ) : (
              <div className="flex items-start gap-2.5 rounded-lg bg-emerald-50 px-3 py-2.5 text-sm text-emerald-800 ring-1 ring-inset ring-emerald-200">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{t('Within budget. {amount} will be left after this payment.', { amount: etb(limit - amountNum) })}</span>
              </div>
            )
          )}

          <Field label={t('Description')} error={errors.description}>
            <Textarea rows={3} value={form.description} onChange={set('description')} placeholder={t('Purpose of the payment')} />
          </Field>
        </section>
      </form>
    </Drawer>
  );
}

export function Availability({ label, total, used, payment }) {
  const { t } = useT();
  const remaining = Number(total) - used;
  const after = remaining - payment;
  const pctUsed = ratio(used + payment, total);
  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
      <div className="flex items-center justify-between text-xs">
        <span className="font-medium text-slate-700">{label}</span>
        <span className="num text-slate-500">{t('{p}% used', { p: pctUsed.toFixed(0) })}</span>
      </div>
      <Progress value={pctUsed} tone={tone(pctUsed)} className="mt-2" />
      <dl className="mt-2 space-y-0.5 text-xs">
        <div className="flex justify-between"><dt className="text-slate-500">{t('Budget')}</dt><dd className="num text-slate-700">{etb(total)}</dd></div>
        <div className="flex justify-between"><dt className="text-slate-500">{t('Amount left')}</dt><dd className="num font-semibold text-slate-900">{etb(remaining)}</dd></div>
        {payment > 0 && (
          <div className="flex justify-between">
            <dt className="text-slate-500">{t('After this payment')}</dt>
            <dd className={clsx('num font-medium', after < 0 ? 'text-rose-600' : 'text-slate-800')}>{etb(after)}</dd>
          </div>
        )}
      </dl>
    </div>
  );
}
