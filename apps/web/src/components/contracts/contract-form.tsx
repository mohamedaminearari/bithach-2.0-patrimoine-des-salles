'use client';

import { useState } from 'react';
import { CONTRACT_FREQUENCIES, CONTRACT_STATUSES, MAINTENANCE_CATEGORIES, type ContractCreateInput, type MaintenanceContract } from '@r13/shared';
import { useBuildings } from '@/features/rooms/api';
import { Button } from '@/components/ui/button';
import { Field, Input, Select, Textarea } from '@/components/ui/input';
import { ApiError } from '@/lib/api-client';
import { m } from '@/lib/i18n';
import { cn } from '@/lib/utils';

const STATUS_LABEL = { draft: 'Brouillon', active: 'Actif', suspended: 'Suspendu', terminated: 'Résilié' } as const;

/** Create / edit form for a maintenance contract (the reference cannot change after creation). */
export function ContractForm({
  initial,
  submitLabel,
  onSubmit,
}: {
  initial?: MaintenanceContract;
  submitLabel: string;
  onSubmit: (input: ContractCreateInput) => Promise<unknown>;
}) {
  const buildings = useBuildings();
  const today = new Date().toISOString().slice(0, 10);
  const [f, setF] = useState({
    reference: initial?.reference ?? '',
    title: initial?.title ?? '',
    providerName: initial?.providerName ?? '',
    providerContact: initial?.providerContact ?? '',
    description: initial?.description ?? '',
    category: initial?.category ?? 'hvac',
    coveredAssets: initial?.coveredAssets ?? '',
    startsOn: initial?.startsOn ?? today,
    endsOn: initial?.endsOn ?? `${Number(today.slice(0, 4)) + 1}${today.slice(4)}`,
    frequency: initial?.frequency ?? 'quarterly',
    annualAmount: initial ? String(initial.annualAmount) : '',
    status: initial?.status ?? 'active',
    buildingIds: initial?.buildings.map((b) => b.id) ?? ([] as string[]),
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));

  return (
    <form
      className="space-y-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setPending(true);
        setErrors({});
        try {
          await onSubmit({
            reference: f.reference,
            title: f.title,
            providerName: f.providerName,
            providerContact: f.providerContact || null,
            description: f.description || null,
            category: f.category,
            coveredAssets: f.coveredAssets || null,
            startsOn: f.startsOn,
            endsOn: f.endsOn,
            frequency: f.frequency,
            annualAmount: Number(f.annualAmount) || 0,
            status: f.status,
            buildingIds: f.buildingIds,
          });
        } catch (err) {
          if (err instanceof ApiError) setErrors(err.fieldErrors);
        } finally {
          setPending(false);
        }
      }}
    >
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Référence" required error={errors.reference}>
          {(p) => <Input {...p} value={f.reference} onChange={set('reference')} disabled={!!initial} placeholder="CTR-CLIM-2027" />}
        </Field>
        <Field label="Intitulé" required error={errors.title} className="sm:col-span-2">
          {(p) => <Input {...p} value={f.title} onChange={set('title')} placeholder="Entretien des climatiseurs" />}
        </Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Prestataire" required error={errors.providerName}>{(p) => <Input {...p} value={f.providerName} onChange={set('providerName')} />}</Field>
        <Field label="Contact du prestataire">{(p) => <Input {...p} value={f.providerContact} onChange={set('providerContact')} placeholder="Téléphone, e-mail" />}</Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Catégorie">
          {(p) => (
            <Select {...p} value={f.category} onChange={set('category')}>
              {MAINTENANCE_CATEGORIES.map((c) => <option key={c} value={c}>{m.category[c]}</option>)}
            </Select>
          )}
        </Field>
        <Field label="Fréquence des visites">
          {(p) => (
            <Select {...p} value={f.frequency} onChange={set('frequency')}>
              {CONTRACT_FREQUENCIES.map((c) => <option key={c} value={c}>{m.contractFrequency[c]}</option>)}
            </Select>
          )}
        </Field>
        <Field label="Statut">
          {(p) => (
            <Select {...p} value={f.status} onChange={set('status')}>
              {CONTRACT_STATUSES.map((c) => <option key={c} value={c}>{STATUS_LABEL[c]}</option>)}
            </Select>
          )}
        </Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Début" error={errors.startsOn}>{(p) => <Input {...p} type="date" value={f.startsOn} onChange={set('startsOn')} />}</Field>
        <Field label="Fin" error={errors.endsOn}>{(p) => <Input {...p} type="date" value={f.endsOn} min={f.startsOn} onChange={set('endsOn')} />}</Field>
        <Field label="Montant annuel (DZD)" error={errors.annualAmount}>{(p) => <Input {...p} type="number" min={0} value={f.annualAmount} onChange={set('annualAmount')} />}</Field>
      </div>
      <div className="flex flex-col gap-1.5">
        <span className="text-[13px] font-medium text-ink-2">
          Bâtiments couverts <span className="text-danger-600">*</span>
        </span>
        <div className="flex flex-wrap gap-2">
          {buildings.data?.map((b) => {
            const active = f.buildingIds.includes(b.id);
            return (
              <button
                key={b.id}
                type="button"
                aria-pressed={active}
                onClick={() => setF((x) => ({ ...x, buildingIds: active ? x.buildingIds.filter((i) => i !== b.id) : [...x.buildingIds, b.id] }))}
                className={cn(
                  'h-8 rounded-md border px-2.5 text-[13px] transition-colors',
                  active ? 'border-brand-500 bg-brand-50 text-brand-700' : 'border-line-strong bg-surface text-ink-2 hover:bg-subtle',
                )}
              >
                {b.name}
              </button>
            );
          })}
        </div>
        {errors.buildingIds && <p className="text-xs text-danger-600">{errors.buildingIds}</p>}
      </div>
      <Field label="Équipements / ouvrages couverts">{(p) => <Input {...p} value={f.coveredAssets} onChange={set('coveredAssets')} placeholder="Climatiseurs muraux, centrales de traitement d’air" />}</Field>
      <Field label="Description / clauses">{(p) => <Textarea {...p} rows={3} value={f.description} onChange={set('description')} />}</Field>
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-muted">Les visites sont générées automatiquement à partir des dates et de la fréquence (contrat actif uniquement).</p>
        <Button type="submit" variant="primary" loading={pending} disabled={!f.buildingIds.length}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}
