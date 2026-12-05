'use client';

import { useState } from 'react';
import { EXPENSE_KINDS, MAINTENANCE_CATEGORIES, type ExpenseKind, type MaintenanceCategory } from '@r13/shared';
import { useCreateExpense } from '@/features/contracts/api';
import { useBuildings } from '@/features/rooms/api';
import { useI18n } from '@/providers/i18n-provider';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/input';
import { useToast } from '@/components/ui/toast';
import { ApiError } from '@/lib/api-client';

/** Records an actual expense (contract fee, intervention, parts…) on a building, optionally tied to a contract. */
export function ExpenseDialog({
  open,
  onClose,
  contract,
}: {
  open: boolean;
  onClose: () => void;
  contract?: { id: string; reference: string; category: MaintenanceCategory; buildings: { id: string; name: string }[] };
}) {
  const { m, t } = useI18n();
  const allBuildings = useBuildings();
  const create = useCreateExpense();
  const toast = useToast();
  const buildings = contract ? contract.buildings : (allBuildings.data ?? []);
  const [f, setF] = useState({
    buildingId: '',
    category: contract?.category ?? 'other',
    kind: contract ? 'contract_fee' : 'intervention',
    amount: '',
    incurredOn: new Date().toISOString().slice(0, 10),
    description: '',
    invoiceReference: '',
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const buildingId = f.buildingId || buildings[0]?.id || '';

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={contract ? t({ fr: 'Dépense — {reference}', en: 'Expense — {reference}', ar: 'نفقة — {reference}' }, { reference: contract.reference }) : t({ fr: 'Enregistrer une dépense', en: 'Record an expense', ar: 'تسجيل نفقة' })}
      size="md"
    >
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          create.mutate(
            {
              buildingId,
              contractId: contract?.id ?? null,
              category: f.category as MaintenanceCategory,
              kind: f.kind as ExpenseKind,
              amount: Number(f.amount),
              incurredOn: f.incurredOn,
              description: f.description,
              invoiceReference: f.invoiceReference || null,
            },
            {
              onSuccess: () => {
                toast({ title: t({ fr: 'Dépense enregistrée', en: 'Expense recorded', ar: 'تم تسجيل النفقة' }), tone: 'success' });
                onClose();
              },
              onError: (err) => {
                if (err instanceof ApiError) setErrors(err.fieldErrors);
                toast({
                  title: t({ fr: 'Enregistrement impossible', en: 'Unable to save', ar: 'تعذّر الحفظ' }),
                  description: err.message,
                  tone: 'error',
                });
              },
            },
          );
        }}
      >
        <div className="grid grid-cols-2 gap-3">
          <Field label={t({ fr: 'Bâtiment', en: 'Building', ar: 'المبنى' })} error={errors.buildingId}>
            {(p) => (
              <Select {...p} value={buildingId} onChange={set('buildingId')}>
                {buildings.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label={t({ fr: 'Date', en: 'Date', ar: 'التاريخ' })} error={errors.incurredOn}>
            {(p) => <Input {...p} dir="ltr" type="date" value={f.incurredOn} onChange={set('incurredOn')} />}
          </Field>
          <Field label={t({ fr: 'Nature', en: 'Type', ar: 'الطبيعة' })}>
            {(p) => (
              <Select {...p} value={f.kind} onChange={set('kind')}>
                {EXPENSE_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {m.expenseKind[k]}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label={t({ fr: 'Catégorie', en: 'Category', ar: 'الفئة' })}>
            {(p) => (
              <Select {...p} value={f.category} onChange={set('category')}>
                {MAINTENANCE_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {m.category[c]}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label={t({ fr: 'Montant (DZD)', en: 'Amount (DZD)', ar: 'المبلغ (دج)' })} required error={errors.amount}>
            {(p) => <Input {...p} dir="ltr" type="number" min={0} step="0.01" value={f.amount} onChange={set('amount')} />}
          </Field>
          <Field label={t({ fr: 'N° de facture', en: 'Invoice no.', ar: 'رقم الفاتورة' })}>
            {(p) => <Input {...p} dir="ltr" value={f.invoiceReference} onChange={set('invoiceReference')} />}
          </Field>
        </div>
        <Field label={t({ fr: 'Libellé', en: 'Description', ar: 'البيان' })} required error={errors.description}>
          {(p) => (
            <Input
              {...p}
              value={f.description}
              onChange={set('description')}
              placeholder={t({ fr: 'Redevance trimestrielle T1', en: 'Q1 quarterly fee', ar: 'الرسم الفصلي للربع الأول' })}
            />
          )}
        </Field>
        <div className="flex justify-end">
          <Button type="submit" variant="primary" loading={create.isPending} disabled={!f.amount || f.description.trim().length < 3 || !buildingId}>
            {t({ fr: 'Enregistrer', en: 'Save', ar: 'حفظ' })}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
