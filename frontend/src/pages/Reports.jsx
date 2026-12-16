import { useState } from 'react';
import { Download, FileBarChart, FileSpreadsheet, FileText, ScrollText } from 'lucide-react';
import { downloadFile, errorMessage } from '../lib/api';
import { useApp } from '../context/AppContext';
import { useT } from '../i18n';
import { Button, Card, Field, Input, Select, useToast } from '../components/ui';

function ReportCard({ icon: Icon, accent, title, description, children, actions }) {
  return (
    <Card className="flex flex-col p-5">
      <div className="flex items-start gap-4">
        <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${accent}`}><Icon className="h-5 w-5" /></span>
        <div>
          <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
          <p className="mt-1 text-sm text-slate-500">{description}</p>
        </div>
      </div>
      {children && <div className="mt-4 space-y-3">{children}</div>}
      <div className="mt-auto flex flex-wrap justify-end gap-2 pt-5">{actions}</div>
    </Card>
  );
}

export default function Reports() {
  const { scopeParams, lines, fiscalYear, agencies, rfws, scope } = useApp();
  const { t, lang } = useT();
  const notify = useToast();
  const [reportLang, setReportLang] = useState(lang);
  const [busy, setBusy] = useState('');
  const [ledger, setLedger] = useState({ date_from: '', date_to: '' });
  const [lineId, setLineId] = useState('');

  const fy = fiscalYear?.name.split(' ')[0] || '';
  const scopeText = [
    fiscalYear?.name,
    scope.agency ? agencies.find((a) => a.id === Number(scope.agency))?.code : t('All departments'),
    scope.rfw ? `RFW ${rfws.find((r) => r.id === Number(scope.rfw))?.code}` : t('All RFW codes'),
  ].join(' · ');

  const run = async (key, url, params, name) => {
    setBusy(key);
    try {
      await downloadFile(url, params, name);
    } catch (err) {
      notify(errorMessage(err), 'error');
    } finally {
      setBusy('');
    }
  };

  const ledgerParams = Object.fromEntries(Object.entries({ ...scopeParams, ...ledger }).filter(([, v]) => v));

  return (
    <div className="space-y-6">
      <Card className="flex flex-wrap items-center justify-between gap-4 px-5 py-3">
        <div className="text-sm text-slate-600"><span className="font-medium text-slate-800">{t('Scope')}:</span> {scopeText}</div>
        <label className="flex items-center gap-2 text-sm text-slate-600">
          {t('Report language')}
          <Select className="w-auto" value={reportLang} onChange={(e) => setReportLang(e.target.value)}>
            <option value="en">English</option>
            <option value="am">አማርኛ</option>
          </Select>
        </label>
      </Card>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <ReportCard
          icon={FileBarChart}
          accent="bg-brand-50 text-brand-700"
          title={t('Budget execution report')}
          description={t('Headline figures and execution by funding source, department, category and budget code, with signature block.')}
          actions={(
            <Button icon={FileText} loading={busy === 'exec'}
              onClick={() => run('exec', '/reports/pdf/execution/', { ...scopeParams, lang: reportLang }, `budget_execution_${fy}.pdf`)}>
              {t('Download PDF')}
            </Button>
          )}
        />

        <ReportCard
          icon={ScrollText}
          accent="bg-violet-50 text-violet-700"
          title={t('Budget line statement')}
          description={t('Funding, allocations and expenses of one budget line.')}
          actions={(
            <Button icon={FileText} disabled={!lineId} loading={busy === 'line'}
              onClick={() => run('line', `/reports/pdf/line/${lineId}/`, { lang: reportLang }, `statement_${lineId}.pdf`)}>
              {t('Download PDF')}
            </Button>
          )}
        >
          <Field label={t('Budget line')}>
            <Select value={lineId} onChange={(e) => setLineId(e.target.value)}>
              <option value="">{t('Select a budget line…')}</option>
              {lines.map((l) => <option key={l.id} value={l.id}>{l.agency_code} · RFW {l.rfw_code}</option>)}
            </Select>
          </Field>
        </ReportCard>

        <ReportCard
          icon={FileText}
          accent="bg-amber-50 text-amber-700"
          title={t('Expense ledger report')}
          description={t('List of payments in the current scope with totals.')}
          actions={(
            <>
              <Button variant="secondary" icon={Download} loading={busy === 'csv'}
                onClick={() => run('csv', '/expenses/export/', ledgerParams, `expense_ledger_${fy}.csv`)}>CSV</Button>
              <Button icon={FileText} loading={busy === 'ledger'}
                onClick={() => run('ledger', '/expenses/export-pdf/', { ...ledgerParams, lang: reportLang }, `expense_ledger_${fy}.pdf`)}>
                {t('Download PDF')}
              </Button>
            </>
          )}
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label={t('From date')}>
              <Input type="date" value={ledger.date_from} onChange={(e) => setLedger({ ...ledger, date_from: e.target.value })} />
            </Field>
            <Field label={t('To date')}>
              <Input type="date" value={ledger.date_to} onChange={(e) => setLedger({ ...ledger, date_to: e.target.value })} />
            </Field>
          </div>
        </ReportCard>

        <ReportCard
          icon={FileSpreadsheet}
          accent="bg-emerald-50 text-emerald-700"
          title={t('Budget matrix workbook')}
          description={t('Excel workbook with funding and allocations per line, spending per code, and the code list. Can be edited and re-imported from Budget lines.')}
          actions={(
            <>
              <Button variant="secondary" icon={FileSpreadsheet} loading={busy === 'tpl'}
                onClick={() => run('tpl', '/budget-lines/export-xlsx/', { fiscal_year: scopeParams.fiscal_year, template: 1 }, `budget_template_${fy}.xlsx`)}>
                {t('Blank template')}
              </Button>
              <Button icon={FileSpreadsheet} loading={busy === 'xlsx'}
                onClick={() => run('xlsx', '/budget-lines/export-xlsx/', scopeParams, `budget_matrix_${fy}.xlsx`)}>
                {t('Download Excel')}
              </Button>
            </>
          )}
        />
      </div>
    </div>
  );
}
