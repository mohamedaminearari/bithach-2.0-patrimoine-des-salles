'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Building2, ChevronRight, ClipboardCheck, Landmark, MapPinned, Plus, School } from 'lucide-react';
import type { PropertyTreeBuilding } from '@r13/shared';
import { Segmented } from '@/components/ui/misc';
import { can } from '@/features/auth/permissions';
import { useCreateCampus, usePropertyTree } from '@/features/property/api';
import { useCurrentUser } from '@/providers/auth-provider';
import { useI18n } from '@/providers/i18n-provider';
import { ConditionBadge } from '@/components/property/property-ui';
import { Badge } from '@/components/ui/badge';
import { Button, ButtonLink } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Textarea } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { LoadingBlock } from '@/components/ui/spinner';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { useToast } from '@/components/ui/toast';
import { ApiError } from '@/lib/api-client';
import { floorLabel } from '@/lib/utils';

function BuildingNode({ b }: { b: PropertyTreeBuilding }) {
  const { t } = useI18n();
  return (
    <li>
      <Link href={`/property/buildings/${b.id}`} className="group flex flex-col gap-2 rounded-lg border border-line bg-surface p-3 transition-colors hover:border-line-strong hover:bg-subtle/40 sm:flex-row sm:items-center">
        <span dir="ltr" className="flex size-9 shrink-0 items-center justify-center rounded-md bg-brand-600 text-sm font-bold text-white dark:bg-brand-500 dark:text-brand-950">{b.code}</span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-ink">
            {b.name}
            <span className="ms-2 align-middle">
              <Badge tone={b.owner.kind === 'rectorate' ? 'brand' : 'neutral'}>
                {b.owner.kind === 'rectorate' ? t({ fr: 'Rectorat', en: 'Rectorate', ar: 'رئاسة الجامعة' }) : b.owner.code}
              </Badge>
            </span>
          </p>
          <p className="text-xs text-muted">
            {t({ fr: '{rooms} salle(s) · {capacity} places', en: '{rooms} room(s) · {capacity} seats', ar: '{rooms} قاعة · {capacity} مقعدًا' }, { rooms: b.roomCount, capacity: b.totalCapacity })}
            {b.maintenanceRoomCount > 0 && t({ fr: ' · {count} en maintenance', en: ' · {count} under maintenance', ar: ' · {count} قيد الصيانة' }, { count: b.maintenanceRoomCount })}
          </p>
          <ul className="mt-1.5 flex flex-wrap gap-1" aria-label={t({ fr: 'Niveaux', en: 'Floors', ar: 'الطوابق' })}>
            {b.floors.map((f) => (
              <li key={f.level} className="rounded bg-subtle px-1.5 py-0.5 text-[11px] text-ink-2">
                {f.label ?? floorLabel(f.level)} <span className="text-faint tabular">· {f.roomCount}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="flex items-center gap-2">
          {b.latestAssessment ? (
            <span className="flex items-center gap-1.5 text-xs text-muted">
              {t({ fr: 'État {year}', en: 'Condition {year}', ar: 'حالة {year}' }, { year: b.latestAssessment.year })} <ConditionBadge rating={b.latestAssessment.overallRating} />
            </span>
          ) : (
            <span className="text-xs text-faint">{t({ fr: 'Aucun état des lieux', en: 'No condition assessment', ar: 'لا يوجد تقييم للحالة' })}</span>
          )}
          <ChevronRight className="size-4 text-faint group-hover:text-muted rtl:rotate-180" />
        </div>
      </Link>
    </li>
  );
}

function CampusDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { m, t } = useI18n();
  const create = useCreateCampus();
  const toast = useToast();
  const [form, setForm] = useState({ code: '', name: '', city: 'Annaba', address: '', description: '', latitude: '', longitude: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));
  return (
    <Dialog open={open} onClose={onClose} title={t({ fr: 'Nouveau campus', en: 'New campus', ar: 'حرم جامعي جديد' })} size="md">
      <form
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await create.mutateAsync({
              code: form.code,
              name: form.name,
              city: form.city || null,
              address: form.address || null,
              description: form.description || null,
              latitude: form.latitude ? Number(form.latitude) : null,
              longitude: form.longitude ? Number(form.longitude) : null,
            });
            toast({ title: t({ fr: 'Campus créé', en: 'Campus created', ar: 'تم إنشاء الحرم الجامعي' }), tone: 'success' });
            onClose();
          } catch (err) {
            if (err instanceof ApiError) setErrors(err.fieldErrors);
            toast({ title: t({ fr: 'Création impossible', en: 'Unable to create', ar: 'تعذّر الإنشاء' }), description: err instanceof Error ? err.message : undefined, tone: 'error' });
          }
        }}
      >
        <div className="grid grid-cols-3 gap-3">
          <Field label={t({ fr: 'Code', en: 'Code', ar: 'الرمز' })} required error={errors.code}>{(p) => <Input {...p} dir="ltr" value={form.code} onChange={set('code')} placeholder="SIDI-AMAR" />}</Field>
          <Field label={t({ fr: 'Nom', en: 'Name', ar: 'الاسم' })} required error={errors.name} className="col-span-2">{(p) => <Input {...p} value={form.name} onChange={set('name')} placeholder="Campus de Sidi Amar" />}</Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t({ fr: 'Ville', en: 'City', ar: 'المدينة' })}>{(p) => <Input {...p} value={form.city} onChange={set('city')} />}</Field>
          <Field label={t({ fr: 'Adresse', en: 'Address', ar: 'العنوان' })}>{(p) => <Input {...p} value={form.address} onChange={set('address')} />}</Field>
          <Field label={t({ fr: 'Latitude', en: 'Latitude', ar: 'خط العرض' })} hint={t({ fr: 'Optionnel (WGS 84)', en: 'Optional (WGS 84)', ar: 'اختياري (WGS 84)' })} error={errors.latitude}>{(p) => <Input {...p} dir="ltr" type="number" step="0.000001" value={form.latitude} onChange={set('latitude')} />}</Field>
          <Field label={t({ fr: 'Longitude', en: 'Longitude', ar: 'خط الطول' })} error={errors.longitude}>{(p) => <Input {...p} dir="ltr" type="number" step="0.000001" value={form.longitude} onChange={set('longitude')} />}</Field>
        </div>
        <Field label={t({ fr: 'Description', en: 'Description', ar: 'الوصف' })}>{(p) => <Textarea {...p} rows={2} value={form.description} onChange={set('description')} />}</Field>
        <div className="flex justify-end">
          <Button type="submit" variant="primary" loading={create.isPending} disabled={!form.code || form.name.length < 2}>
            {m.common.create}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

export default function PropertyRegistryPage() {
  const { m, t } = useI18n();
  const user = useCurrentUser();
  const tree = usePropertyTree();
  const [campusDialog, setCampusDialog] = useState(false);
  const [view, setView] = useState<'owner' | 'campus'>('owner');

  return (
    <>
      <PageHeader
        title={m.nav.property}
        description={t({
          fr: 'Registre hiérarchique : université, faculté ou rectorat (RG-01), bâtiments, niveaux et salles — ou par campus. Les salles affichées sont celles de l’annuaire (aucune duplication).',
          en: 'Hierarchical register: university, faculty or rectorate (RG-01), buildings, floors and rooms — or by campus. The rooms shown are those of the directory (no duplication).',
          ar: 'سجل هرمي: الجامعة أو الكلية أو رئاسة الجامعة (RG-01)، المباني والطوابق والقاعات — أو حسب الحرم الجامعي. القاعات المعروضة هي نفسها الواردة في الدليل (دون تكرار).',
        })}
        actions={
          <>
            {can.viewAssessments(user) && (
              <ButtonLink href="/property/assessments" icon={<ClipboardCheck className="size-4" />}>
                {t({ fr: 'États des lieux', en: 'Condition assessments', ar: 'تقييمات الحالة' })}
              </ButtonLink>
            )}
            <ButtonLink href="/campus" icon={<MapPinned className="size-4" />}>
              {m.nav.campusMap}
            </ButtonLink>
            {tree.data?.canManageCampuses && (
              <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setCampusDialog(true)}>
                {t({ fr: 'Nouveau campus', en: 'New campus', ar: 'حرم جامعي جديد' })}
              </Button>
            )}
          </>
        }
      />

      {tree.error ? (
        <Panel>
          <ErrorState error={tree.error} onRetry={() => tree.refetch()} />
        </Panel>
      ) : tree.isLoading || !tree.data ? (
        <LoadingBlock />
      ) : (
        <div className="space-y-6">
          <Segmented
            value={view}
            onChange={setView}
            ariaLabel={t({ fr: 'Organisation du registre', en: 'Register organisation', ar: 'تنظيم السجل' })}
            options={[
              { value: 'owner', label: t({ fr: 'Par propriétaire', en: 'By owner', ar: 'حسب المالك' }) },
              { value: 'campus', label: t({ fr: 'Par campus', en: 'By campus', ar: 'حسب الحرم الجامعي' }) },
            ]}
          />
          {view === 'owner' && (
            <section aria-label={t({ fr: 'Université', en: 'University', ar: 'الجامعة' })}>
              <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold text-ink">
                <School className="size-4 text-brand-600 dark:text-brand-300" /> {tree.data.universities[0]?.name ?? t({ fr: 'Université', en: 'University', ar: 'الجامعة' })}
              </h2>
              <div className="space-y-4 border-s-2 border-line ps-4">
                {tree.data.owners.map((o) => (
                  <Panel
                    key={o.facultyId ?? 'rectorate'}
                    title={
                      <span className="flex items-center gap-2">
                        <Landmark className="size-4 text-muted" /> {o.name} {o.code && <Badge>{o.code}</Badge>}
                      </span>
                    }
                    actions={<span className="text-xs text-muted">{t({ fr: '{buildings} bâtiment(s) · {rooms} salle(s)', en: '{buildings} building(s) · {rooms} room(s)', ar: '{buildings} مبنى · {rooms} قاعة' }, { buildings: o.buildings.length, rooms: o.buildings.reduce((n, b) => n + b.roomCount, 0) })}</span>}
                  >
                    {o.buildings.length ? (
                      <ul className="space-y-2">{o.buildings.map((b) => <BuildingNode key={b.id} b={b} />)}</ul>
                    ) : (
                      <p className="text-sm text-muted">{t({ fr: 'Aucun bâtiment enregistré pour cette entité.', en: 'No building registered for this entity.', ar: 'لا يوجد مبنى مسجل لهذه الجهة.' })}</p>
                    )}
                  </Panel>
                ))}
              </div>
            </section>
          )}
          {view === 'campus' && tree.data.universities.map((u) => (
            <section key={u.name} aria-label={u.name}>
              <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold text-ink">
                <School className="size-4 text-brand-600 dark:text-brand-300" /> {u.name}
              </h2>
              <div className="space-y-4 border-s-2 border-line ps-4">
                {u.campuses.map((c) => (
                  <Panel
                    key={c.id}
                    title={
                      <span className="flex items-center gap-2">
                        <Landmark className="size-4 text-muted" /> {c.name} <Badge>{c.code}</Badge>
                      </span>
                    }
                    description={[c.city, c.address].filter(Boolean).join(' · ') || undefined}
                    actions={<span className="text-xs text-muted">{t({ fr: '{buildings} bâtiment(s) · {rooms} salle(s)', en: '{buildings} building(s) · {rooms} room(s)', ar: '{buildings} مبنى · {rooms} قاعة' }, { buildings: c.buildingCount, rooms: c.roomCount })}</span>}
                  >
                    {c.description && <p className="mb-3 text-[13px] text-ink-2">{c.description}</p>}
                    {c.buildings.length ? (
                      <ul className="space-y-2">{c.buildings.map((b) => <BuildingNode key={b.id} b={b} />)}</ul>
                    ) : (
                      <p className="text-sm text-muted">{t({ fr: 'Aucun bâtiment rattaché à ce campus.', en: 'No building attached to this campus.', ar: 'لا يوجد مبنى مرتبط بهذا الحرم الجامعي.' })}</p>
                    )}
                  </Panel>
                ))}
              </div>
            </section>
          ))}

          {view === 'campus' && tree.data.unassigned.length > 0 && (
            <Panel
              title={
                <span className="flex items-center gap-2">
                  <Building2 className="size-4 text-muted" /> {t({ fr: 'Bâtiments non rattachés à un campus', en: 'Buildings not attached to a campus', ar: 'مبانٍ غير مرتبطة بحرم جامعي' })}
                </span>
              }
              description={t({ fr: 'Rattachez-les depuis leur fiche (gestionnaires du bâtiment).', en: 'Attach them from their record (building managers).', ar: 'اربطها من بطاقتها (مسؤولو المباني).' })}
            >
              <ul className="space-y-2">{tree.data.unassigned.map((b) => <BuildingNode key={b.id} b={b} />)}</ul>
            </Panel>
          )}

          {!tree.data.universities.length && !tree.data.unassigned.length && <EmptyState title={t({ fr: 'Aucun bâtiment enregistré', en: 'No building registered', ar: 'لا يوجد مبنى مسجل' })} />}
        </div>
      )}
      {tree.data?.canManageCampuses && <CampusDialog open={campusDialog} onClose={() => setCampusDialog(false)} />}
    </>
  );
}
