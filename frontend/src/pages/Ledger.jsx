import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, FileText, Pencil, ReceiptText, Search, Trash2 } from 'lucide-react';
import api, { downloadFile, errorMessage } from '../lib/api';
import useFetch from '../lib/useFetch';
import { dateLabel, etb, int } from '../lib/format';
import { useApp } from '../context/AppContext';
import { useAuth } from '../context/AuthContext';
import { useT } from '../i18n';
import {
  Alert, Badge, Button, Card, ConfirmDialog, EmptyState, Input, Select, Spinner, Td, Th, useToast,
} from '../components/ui';

const PAGE_SIZE = 25;

export default function Ledger() {
  const { scopeParams, version, refresh, budgetCodes, fundingSources, openExpense, fiscalYear } = useApp();
  const { can } = useAuth();
  const { t, lang, nameOf } = useT();
  const notify = useToast();

  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const [filters, setFilters] = useState({ budget_code: '', funding_source: '', date_from: '', date_to: '' });
  const [ordering, setOrdering] = useState('-date');
  const [page, setPage] = useState(1);
  const [toDelete, setToDelete] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [exporting, setExporting] = useState('');

  useEffect(() => { const id = setTimeout(() => setDebounced(search), 300); return () => clearTimeout(id); }, [search]);
  useEffect(() => { setPage(1); }, [debounced, filters, scopeParams, ordering]);

  const params = Object.fromEntries(Object.entries({
    ...scopeParams, ...filters, search: debounced, ordering,
  }).filter(([, v]) => v !== '' && v != null));

  const { data, loading, error } = useFetch('/expenses/', { ...params, page, page_size: PAGE_SIZE }, [version]);
  const pages = data ? Math.max(1, Math.ceil(data.count / PAGE_SIZE)) : 1;
  const pageTotal = data?.results?.reduce((s, e) => s + Number(e.amount), 0) || 0;
  const closed = fiscalYear?.is_closed;

  const setFilter = (key) => (e) => setFilters((f) => ({ ...f, [key]: e.target.value }));
  const sortBy = (field) => setOrdering((o) => (o === field ? `-${field}` : field));
  const sortMark = (field) => (ordering === field ? ' ↑' : ordering === `-${field}` ? ' ↓' : '');
  const stamp = new Date().toISOString().slice(0, 10);

  const exportFile = async (kind) => {
    setExporting(kind);
    try {
      if (kind === 'csv') await downloadFile('/expenses/export/', params, `expense_ledger_${stamp}.csv`);
      else await downloadFile('/expenses/export-pdf/', { ...params, lang }, `expense_ledger_${stamp}.pdf`);
    } catch (err) {
      notify(errorMessage(err), 'error');
    } finally {
      setExporting('');
    }
  };

  const confirmDelete = async () => {
    setDeleting(true);
    try {
      await api.delete(`/expenses/${toDelete.id}/`);
      notify(t('Expense {no} deleted', { no: toDelete.txn_no }));
      setToDelete(null);
      refresh();
    } catch (err) {
      notify(errorMessage(err), 'error');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-4">
      <Card className="p-4">
        <div className="flex flex-wrap items-end gap-3">
          <div className="relative min-w-[16rem] flex-1">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <Input className="pl-9" placeholder={t('Search transaction, code, description…')} value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <Select className="w-auto max-w-[14rem]" value={filters.budget_code} onChange={setFilter('budget_code')}>
            <option value="">{t('All budget codes')}</option>
            {budgetCodes.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.description}</option>)}
          </Select>
          <Select className="w-auto" value={filters.funding_source} onChange={setFilter('funding_source')}>
            <option value="">{t('All sources')}</option>
            {fundingSources.map((s) => <option key={s.id} value={s.id}>{nameOf(s)}</option>)}
          </Select>
          <div className="flex items-center gap-1.5">
            <Input type="date" className="w-auto" value={filters.date_from} onChange={setFilter('date_from')} aria-label={t('From date')} />
            <span className="text-xs text-slate-400">{t('to')}</span>
            <Input type="date" className="w-auto" value={filters.date_to} onChange={setFilter('date_to')} aria-label={t('To date')} />
          </div>
          <div className="flex gap-2">
            <Button variant="secondary" icon={Download} loading={exporting === 'csv'} onClick={() => exportFile('csv')}>CSV</Button>
            <Button variant="secondary" icon={FileText} loading={exporting === 'pdf'} onClick={() => exportFile('pdf')}>PDF</Button>
          </div>
        </div>
      </Card>

      {error && <Alert>{error}</Alert>}

      <Card className="overflow-hidden">
        {loading && !data ? <Spinner /> : !data?.results?.length ? (
          <EmptyState icon={ReceiptText} title={t('No expenses found')} message={t('Adjust the filters or record a new expense.')} />
        ) : (
          <>
            <div className="scroll-thin overflow-x-auto">
              <table className="w-full">
                <thead className="border-b border-slate-200 bg-slate-50">
                  <tr>
                    <Th className="cursor-pointer select-none" onClick={() => sortBy('txn_no')}>{t('Transaction')}{sortMark('txn_no')}</Th>
                    <Th className="cursor-pointer select-none" onClick={() => sortBy('date')}>{t('Date')}{sortMark('date')}</Th>
                    <Th>{t('Department · RFW')}</Th>
                    <Th>{t('Budget code')}</Th>
                    <Th>{t('Source')}</Th>
                    <Th>{t('Description')}</Th>
                    <Th align="right" className="cursor-pointer select-none" onClick={() => sortBy('amount')}>{t('Amount')}{sortMark('amount')}</Th>
                    {can.record && <Th className="w-20" />}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.results.map((e) => {
                    const editable = can.record && !closed;
                    return (
                      <tr key={e.id} className="group hover:bg-slate-50/70">
                        <Td className="whitespace-nowrap font-mono text-xs font-medium text-slate-900">{e.txn_no}</Td>
                        <Td className="whitespace-nowrap text-slate-600">{dateLabel(e.date)}</Td>
                        <Td className="whitespace-nowrap">
                          <span className="font-medium text-slate-800">{e.agency_code}</span>
                          <span className="ml-1.5 font-mono text-xs text-slate-500">{e.rfw_code}</span>
                        </Td>
                        <Td>
                          <div className="flex items-center gap-2">
                            <Badge tone="brand" className="font-mono"><span title={e.budget_code_description}>{e.budget_code_code}</span></Badge>
                            <span className="hidden max-w-[12rem] truncate text-xs text-slate-500 2xl:inline" title={e.budget_code_description}>{e.budget_code_description}</span>
                          </div>
                        </Td>
                        <Td className="whitespace-nowrap text-xs font-medium text-slate-600" title={lang === 'am' && e.funding_source_name_am ? e.funding_source_name_am : e.funding_source_name}>{e.funding_source_code}</Td>
                        <Td className="max-w-[18rem]">
                          <div className="truncate text-slate-700" title={e.description || undefined}>{e.description || '—'}</div>
                        </Td>
                        <Td align="right" className="num whitespace-nowrap font-medium text-slate-900">{etb(e.amount)}</Td>
                        {can.record && (
                          <Td align="right">
                            {editable && (
                              <div className="flex justify-end gap-0.5 opacity-60 transition-opacity group-hover:opacity-100">
                                <Button variant="ghost" size="icon" title={t('Edit')} onClick={() => openExpense(e)}><Pencil className="h-3.5 w-3.5" /></Button>
                                <Button variant="danger-ghost" size="icon" title={t('Delete')} onClick={() => setToDelete(e)}><Trash2 className="h-3.5 w-3.5" /></Button>
                              </div>
                            )}
                          </Td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-4 py-3 text-sm">
              <span className="text-slate-500">
                {t('{n} transactions · page total', { n: int(data.count) })} <span className="num font-medium text-slate-800">{etb(pageTotal)}</span>
              </span>
              <div className="flex items-center gap-2">
                <span className="text-slate-500">{t('Page {p} of {n}', { p: page, n: pages })}</span>
                <Button variant="secondary" size="icon" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}><ChevronLeft className="h-4 w-4" /></Button>
                <Button variant="secondary" size="icon" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}><ChevronRight className="h-4 w-4" /></Button>
              </div>
            </div>
          </>
        )}
      </Card>

      <ConfirmDialog
        open={!!toDelete}
        title={t('Delete {no}?', { no: toDelete?.txn_no })}
        message={t('This removes the {amount} payment and returns the amount to the budget.', { amount: etb(toDelete?.amount) })}
        loading={deleting}
        onConfirm={confirmDelete}
        onCancel={() => setToDelete(null)}
      />
    </div>
  );
}
