import { useEffect, useMemo, useState } from 'react';
import clsx from 'clsx';
import { Building2, CalendarRange, Coins, Hash, Pencil, Plus, Search, Target, Trash2 } from 'lucide-react';
import api, { errorMessage, fieldErrors } from '../lib/api';
import { dateLabel } from '../lib/format';
import { useApp } from '../context/AppContext';
import { useAuth } from '../context/AuthContext';
import { useT } from '../i18n';
import {
  Alert, Badge, Button, Card, Checkbox, ConfirmDialog, Drawer, EmptyState, Field, Input, Textarea, Td, Th, useToast,
} from '../components/ui';

function Active({ v }) {
  const { t } = useT();
  return v ? <Badge tone="success">{t('Active')}</Badge> : <Badge>{t('Inactive')}</Badge>;
}
const active = (v) => <Active v={v} />;

function FyStatus({ r }) {
  const { t } = useT();
  return (
    <div className="flex gap-1">
      {r.is_active && <Badge tone="brand">{t('Default')}</Badge>}
      {r.is_closed ? <Badge tone="warning">{t('Closed')}</Badge> : <Badge tone="success">{t('Open')}</Badge>}
    </div>
  );
}

const ENTITIES = [
  {
    key: 'fiscalYears', endpoint: '/fiscal-years/', label: 'Fiscal years', singular: 'fiscal year', icon: CalendarRange,
    fields: [
      { name: 'name', label: 'Name', required: true },
      { name: 'start_date', label: 'Start date', type: 'date', required: true },
      { name: 'end_date', label: 'End date', type: 'date', required: true },
      { name: 'is_active', label: 'Default year for all users', type: 'checkbox' },
      { name: 'is_closed', label: 'Closed (read-only)', type: 'checkbox' },
    ],
    columns: [
      { label: 'Name', render: (r) => <span className="font-medium text-slate-900">{r.name}</span> },
      { label: 'Period', render: (r) => `${dateLabel(r.start_date)} – ${dateLabel(r.end_date)}` },
      { label: 'Status', render: (r) => <FyStatus r={r} /> },
    ],
    defaults: { is_active: false, is_closed: false },
  },
  {
    key: 'agencies', endpoint: '/agencies/', label: 'Departments', singular: 'department', icon: Building2,
    fields: [
      { name: 'code', label: 'Code', required: true },
      { name: 'name', label: 'Name (English)', required: true },
      { name: 'name_am', label: 'Name (Amharic)' },
      { name: 'is_active', label: 'Active', type: 'checkbox' },
    ],
    columns: [
      { label: 'Code', render: (r) => <span className="font-medium text-slate-900">{r.code}</span> },
      { label: 'Name', render: (r) => r.name },
      { label: 'Amharic', render: (r) => r.name_am || '—' },
      { label: 'Status', render: (r) => active(r.is_active) },
    ],
    defaults: { is_active: true },
  },
  {
    key: 'rfws', endpoint: '/rfws/', label: 'RFW codes', singular: 'RFW code', icon: Target,
    fields: [
      { name: 'code', label: 'Code', required: true },
      { name: 'title', label: 'Title' },
      { name: 'description', label: 'Description', type: 'textarea' },
      { name: 'is_active', label: 'Active', type: 'checkbox' },
    ],
    columns: [
      { label: 'Code', render: (r) => <span className="font-mono text-sm text-brand-800">{r.code}</span> },
      { label: 'Title', render: (r) => r.title || '—' },
      { label: 'Status', render: (r) => active(r.is_active) },
    ],
    defaults: { is_active: true },
  },
  {
    key: 'budgetCodes', endpoint: '/budget-codes/', label: 'Budget codes', singular: 'budget code', icon: Hash,
    fields: [
      { name: 'code', label: 'Code', required: true },
      { name: 'category', label: 'Category', required: true },
      { name: 'description', label: 'Description', required: true },
      { name: 'is_active', label: 'Active', type: 'checkbox' },
    ],
    columns: [
      { label: 'Code', render: (r) => <Badge tone="brand" className="font-mono">{r.code}</Badge> },
      { label: 'Description', render: (r) => <span className="text-slate-800">{r.description}</span> },
      { label: 'Category', render: (r) => r.category },
      { label: 'Status', render: (r) => active(r.is_active) },
    ],
    defaults: { is_active: true },
  },
  {
    key: 'fundingSources', endpoint: '/funding-sources/', label: 'Funding sources', singular: 'funding source', icon: Coins,
    fields: [
      { name: 'code', label: 'Code', required: true },
      { name: 'name', label: 'Name (English)', required: true },
      { name: 'name_am', label: 'Name (Amharic)' },
      { name: 'sort_order', label: 'Display order', type: 'number' },
      { name: 'is_active', label: 'Active', type: 'checkbox' },
    ],
    columns: [
      { label: 'Code', render: (r) => <span className="font-medium text-slate-900">{r.code}</span> },
      { label: 'Name', render: (r) => r.name },
      { label: 'Amharic', render: (r) => r.name_am || '—' },
      { label: 'Order', render: (r) => r.sort_order },
      { label: 'Status', render: (r) => active(r.is_active) },
    ],
    defaults: { is_active: true, sort_order: 0 },
  },
];

export default function MasterData() {
  const app = useApp();
  const { can } = useAuth();
  const { t } = useT();
  const notify = useToast();
  const [tab, setTab] = useState(ENTITIES[0].key);
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState(null);
  const [toDelete, setToDelete] = useState(null);
  const [deleting, setDeleting] = useState(false);

  const entity = ENTITIES.find((e) => e.key === tab);
  const rows = app[tab] || [];
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? rows.filter((r) => JSON.stringify(r).toLowerCase().includes(q)) : rows;
  }, [rows, query]);

  const confirmDelete = async () => {
    setDeleting(true);
    try {
      await api.delete(`${entity.endpoint}${toDelete.id}/`);
      notify(t('Deleted'));
      setToDelete(null);
      await app.reloadReference();
    } catch (err) {
      notify(errorMessage(err), 'error');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="border-b border-slate-200">
        <nav className="-mb-px flex gap-6 overflow-x-auto">
          {ENTITIES.map((e) => (
            <button
              key={e.key}
              onClick={() => { setTab(e.key); setQuery(''); }}
              className={clsx('flex items-center gap-2 whitespace-nowrap border-b-2 px-1 pb-3 text-sm font-medium transition-colors',
                tab === e.key ? 'border-brand-700 text-brand-800' : 'border-transparent text-slate-500 hover:border-slate-300 hover:text-slate-700')}
            >
              <e.icon className="h-4 w-4" /> {t(e.label)}
              <span className={clsx('rounded-full px-1.5 py-0.5 text-[10px]', tab === e.key ? 'bg-brand-50 text-brand-800' : 'bg-slate-100 text-slate-500')}>{(app[e.key] || []).length}</span>
            </button>
          ))}
        </nav>
      </div>

      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-3">
          <div className="relative w-full max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <Input className="pl-9" placeholder={t('Search…')} value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
          {can.manage && <Button icon={Plus} onClick={() => setEditing('new')}>{t('Add')}</Button>}
        </div>
        {filtered.length === 0 ? (
          <EmptyState icon={entity.icon} title={t('No records')} />
        ) : (
          <div className="scroll-thin overflow-x-auto">
            <table className="w-full">
              <thead className="bg-slate-50/60"><tr>{entity.columns.map((c) => <Th key={c.label}>{t(c.label)}</Th>)}{can.manage && <Th className="w-20" />}</tr></thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((r) => (
                  <tr key={r.id} className="group hover:bg-slate-50/60">
                    {entity.columns.map((c) => <Td key={c.label} className="text-slate-600">{c.render(r)}</Td>)}
                    {can.manage && (
                      <Td align="right">
                        <div className="flex justify-end gap-0.5 opacity-60 group-hover:opacity-100">
                          <Button variant="ghost" size="icon" title={t('Edit')} onClick={() => setEditing(r)}><Pencil className="h-3.5 w-3.5" /></Button>
                          <Button variant="danger-ghost" size="icon" title={t('Delete')} onClick={() => setToDelete(r)}><Trash2 className="h-3.5 w-3.5" /></Button>
                        </div>
                      </Td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <EntityDrawer entity={entity} record={editing} onClose={() => setEditing(null)} onSaved={app.reloadReference} />
      <ConfirmDialog
        open={!!toDelete}
        title={t('Delete this record?')}
        message={t("Records already used by budget lines or expenses can't be deleted. Mark them inactive instead.")}
        loading={deleting}
        onConfirm={confirmDelete}
        onCancel={() => setToDelete(null)}
      />
    </div>
  );
}

function EntityDrawer({ entity, record, onClose, onSaved }) {
  const { t } = useT();
  const notify = useToast();
  const isNew = record === 'new';
  const [form, setForm] = useState({});
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!record) return;
    setErrors({}); setFormError('');
    const blank = Object.fromEntries(entity.fields.map((f) => [f.name, f.type === 'checkbox' ? false : '']));
    setForm(isNew ? { ...blank, ...entity.defaults } : { ...blank, ...record });
  }, [record, entity, isNew]);

  const submit = async (e) => {
    e.preventDefault();
    setSaving(true); setErrors({}); setFormError('');
    try {
      if (isNew) await api.post(entity.endpoint, form);
      else await api.put(`${entity.endpoint}${record.id}/`, form);
      notify(t('Saved'));
      await onSaved();
      onClose();
    } catch (err) {
      const fe = fieldErrors(err);
      setErrors(fe);
      if (fe.non_field_errors || fe.detail || !entity.fields.some((f) => fe[f.name])) setFormError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Drawer
      open={!!record}
      onClose={onClose}
      width="max-w-md"
      title={`${isNew ? t('Add') : t('Edit')} — ${t(entity.label)}`}
      footer={(
        <>
          <Button variant="secondary" onClick={onClose}>{t('Cancel')}</Button>
          <Button type="submit" form="entity-form" loading={saving}>{t('Save')}</Button>
        </>
      )}
    >
      <form id="entity-form" onSubmit={submit} className="space-y-4">
        {formError && <Alert>{formError}</Alert>}
        {entity.fields.map((f) => {
          const value = form[f.name];
          const set = (v) => setForm((s) => ({ ...s, [f.name]: v }));
          if (f.type === 'checkbox') {
            return <Checkbox key={f.name} label={t(f.label)} checked={!!value} onChange={(e) => set(e.target.checked)} />;
          }
          return (
            <Field key={f.name} label={t(f.label)} required={f.required} error={errors[f.name]}>
              {f.type === 'textarea'
                ? <Textarea rows={3} value={value ?? ''} onChange={(e) => set(e.target.value)} />
                : <Input type={f.type || 'text'} required={f.required} placeholder={f.placeholder} value={value ?? ''} onChange={(e) => set(e.target.value)} invalid={!!errors[f.name]} />}
            </Field>
          );
        })}
      </form>
    </Drawer>
  );
}
