import { useCallback, useEffect, useMemo, useState } from 'react';
import clsx from 'clsx';
import { Building2, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import api, { errorMessage, fieldErrors } from '../lib/api';
import { useT } from '../i18n';
import {
  Alert, Badge, Button, Card, Checkbox, ConfirmDialog, Drawer, EmptyState, Field, Input, Spinner, Td, Th, useToast,
} from '../components/ui';

function ActiveBadge({ active }) {
  const { t } = useT();
  return active ? <Badge tone="success">{t('Active')}</Badge> : <Badge>{t('Inactive')}</Badge>;
}

const EMPTY_FORM = { code: '', name: '', name_am: '', is_active: true };

function DepartmentDrawer({ open, department, onClose, onSaved }) {
  const { t } = useT();
  const notify = useToast();
  const isNew = !department;
  const [form, setForm] = useState(EMPTY_FORM);
  const [errors, setErrors] = useState({});
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setForm(department ? { code: department.code || '', name: department.name || '', name_am: department.name_am || '', is_active: department.is_active ?? true } : EMPTY_FORM);
    setErrors({});
    setError('');
  }, [open, department]);

  const setField = (key) => (e) => {
    const val = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
    setForm((prev) => ({ ...prev, [key]: val }));
  };

  const save = async (e) => {
    e?.preventDefault();
    setSaving(true);
    setErrors({});
    setError('');
    try {
      if (isNew) {
        await api.post('/agencies/', form);
        notify(t('Department created'));
      } else {
        await api.patch(`/agencies/${department.id}/`, form);
        notify(t('Department updated'));
      }
      onSaved();
      onClose();
    } catch (err) {
      const fe = fieldErrors(err);
      setErrors(fe);
      if (!Object.keys(fe).some((k) => k in EMPTY_FORM)) setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title={isNew ? t('New department') : t('Edit department')}
      subtitle={isNew ? t('Add a department to the system.') : department?.code}
      footer={(
        <>
          <Button variant="secondary" onClick={onClose}>{t('Cancel')}</Button>
          <Button loading={saving} onClick={save}>{isNew ? t('Create department') : t('Save changes')}</Button>
        </>
      )}
    >
      <form onSubmit={save} className="space-y-4">
        {error && <Alert>{error}</Alert>}
        <Field label={t('Code')} required error={errors.code}>
          <Input
            value={form.code}
            onChange={setField('code')}
            placeholder="e.g. CNCDRD"
            invalid={!!errors.code}
            autoFocus={isNew}
          />
        </Field>
        <Field label={t('Name (English)')} required error={errors.name}>
          <Input
            value={form.name}
            onChange={setField('name')}
            placeholder="e.g. Centre for Novel and Complex Disease Research"
            invalid={!!errors.name}
          />
        </Field>
        <Field label={t('Name (Amharic)')} error={errors.name_am}>
          <Input
            value={form.name_am}
            onChange={setField('name_am')}
            placeholder="e.g. ፈፃሚ አካል ስም"
            invalid={!!errors.name_am}
          />
        </Field>
        <Checkbox
          label={t('Active')}
          checked={form.is_active}
          onChange={setField('is_active')}
        />
      </form>
    </Drawer>
  );
}

export default function Departments() {
  const { t } = useT();
  const notify = useToast();
  const [departments, setDepartments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState(null);
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [toDelete, setToDelete] = useState(null);
  const [deleting, setDeleting] = useState(false);

  const loadDepartments = useCallback(async () => {
    try {
      const { data } = await api.get('/agencies/');
      setDepartments(data);
    } catch (err) {
      notify(errorMessage(err), 'error');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    loadDepartments();
  }, [loadDepartments]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return departments;
    return departments.filter(
      (d) =>
        d.code?.toLowerCase().includes(q) ||
        d.name?.toLowerCase().includes(q) ||
        d.name_am?.toLowerCase().includes(q),
    );
  }, [departments, search]);

  const openNew = () => {
    setEditing(null);
    setIsDrawerOpen(true);
  };

  const openEdit = (dept) => {
    setEditing(dept);
    setIsDrawerOpen(true);
  };

  const confirmDelete = async () => {
    if (!toDelete) return;
    setDeleting(true);
    try {
      await api.delete(`/agencies/${toDelete.id}/`);
      notify(t('Deleted'));
      setToDelete(null);
      await loadDepartments();
    } catch (err) {
      notify(errorMessage(err), 'error');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900">{t('Departments')}</h1>
          <p className="mt-0.5 text-sm text-slate-500">{t('Manage organizational departments and agencies.')}</p>
        </div>
        <Button icon={Plus} onClick={openNew}>{t('New department')}</Button>
      </div>

      <Card className="overflow-hidden">
        <div className="flex items-center justify-between gap-4 border-b border-slate-100 p-4">
          <div className="relative w-full max-w-sm">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <Input
              className="pl-9"
              placeholder={t('Search departments…')}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div className="text-xs text-slate-500">
            {filtered.length} {filtered.length === 1 ? t('department') : t('departments')}
          </div>
        </div>

        {loading ? (
          <div className="py-12"><Spinner /></div>
        ) : filtered.length === 0 ? (
          <EmptyState
            icon={Building2}
            title={t('No departments found')}
            description={search ? t('Try adjusting your search terms.') : t('Create your first department to get started.')}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50/75 text-xs font-semibold text-slate-600">
                <tr>
                  <Th>{t('Code')}</Th>
                  <Th>{t('Name')}</Th>
                  <Th>{t('Amharic')}</Th>
                  <Th>{t('Status')}</Th>
                  <Th className="w-20" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((dept) => (
                  <tr key={dept.id} className="group transition-colors hover:bg-slate-50/75">
                    <Td className="font-semibold text-slate-900">{dept.code}</Td>
                    <Td className="text-slate-800">{dept.name}</Td>
                    <Td className="text-slate-500">{dept.name_am || '—'}</Td>
                    <Td><ActiveBadge active={dept.is_active} /></Td>
                    <Td align="right">
                      <div className="flex justify-end gap-1 opacity-70 group-hover:opacity-100">
                        <Button
                          variant="ghost"
                          size="icon"
                          title={t('Edit')}
                          onClick={() => openEdit(dept)}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          variant="danger-ghost"
                          size="icon"
                          title={t('Delete')}
                          onClick={() => setToDelete(dept)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </Td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <DepartmentDrawer
        open={isDrawerOpen}
        department={editing}
        onClose={() => setIsDrawerOpen(false)}
        onSaved={loadDepartments}
      />

      <ConfirmDialog
        open={!!toDelete}
        title={t('Delete department?')}
        message={t("Records already used by budget lines or expenses can't be deleted. Mark them inactive instead.")}
        loading={deleting}
        onConfirm={confirmDelete}
        onCancel={() => setToDelete(null)}
      />
    </div>
  );
}

