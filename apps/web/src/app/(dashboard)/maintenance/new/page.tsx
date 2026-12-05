'use client';

import Link from 'next/link';
import { Suspense, useEffect, useMemo, useState, type FormEvent } from 'react';
import { useSearchParams } from 'next/navigation';
import { Camera, CircleCheck, X } from 'lucide-react';
import {
  ALLOWED_ATTACHMENT_MIME_TYPES,
  EQUIPMENT_CODES,
  MAINTENANCE_CATEGORIES,
  MAINTENANCE_URGENCIES,
  MAX_ATTACHMENTS_PER_UPLOAD,
  maintenanceTicketCreateSchema,
  type MaintenanceTicket,
  type MaintenanceUrgency,
} from '@r13/shared';
import { useReportFault } from '@/features/maintenance/api';
import { useBuildings, useRoom, useRooms } from '@/features/rooms/api';
import { useInventory } from '@/features/v2/api';
import { useI18n } from '@/providers/i18n-provider';
import { Button, ButtonLink } from '@/components/ui/button';
import { Field, Input, Select, Textarea } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { LoadingBlock } from '@/components/ui/spinner';
import { Alert, errorMessage } from '@/components/ui/states';
import { ApiError } from '@/lib/api-client';
import { localizeIssues } from '@/lib/i18n/validation';
import { cn, formatBytes } from '@/lib/utils';

const MAX_BYTES = 5 * 1024 * 1024;
/** RG-12 urgency scale: urgent 24 h, important 72 h, normal 7 days. */
const urgencyStyle: Record<MaintenanceUrgency, string> = {
  normal: 'peer-checked:border-brand-500 peer-checked:bg-brand-50 peer-checked:text-brand-700',
  important: 'peer-checked:border-warning-600 peer-checked:bg-warning-50 peer-checked:text-warning-700',
  urgent: 'peer-checked:border-danger-600 peer-checked:bg-danger-50 peer-checked:text-danger-700',
};

function ReportForm() {
  const { m, t } = useI18n();
  const params = useSearchParams();
  const report = useReportFault();
  const buildings = useBuildings();
  const presetRoom = useRoom(params.get('roomId') ?? undefined);
  const [buildingId, setBuildingId] = useState('');
  const [roomId, setRoomId] = useState(params.get('roomId') ?? '');
  const [category, setCategory] = useState<(typeof MAINTENANCE_CATEGORIES)[number]>('hvac');
  const [urgency, setUrgency] = useState<MaintenanceUrgency>('normal');
  const [equipmentCode, setEquipmentCode] = useState('');
  const [inventoryAssetId, setInventoryAssetId] = useState('');
  const assets = useInventory({ roomId: roomId || undefined, pageSize: 100 });
  useEffect(() => setInventoryAssetId(''), [roomId]);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [created, setCreated] = useState<MaintenanceTicket | null>(null);

  useEffect(() => {
    if (presetRoom.data && !buildingId) setBuildingId(presetRoom.data.buildingId);
  }, [presetRoom.data, buildingId]);
  const rooms = useRooms({ buildingId: buildingId || undefined, pageSize: 100, sort: 'code' }, !!buildingId);
  const previews = useMemo(() => files.map((f) => ({ file: f, url: URL.createObjectURL(f) })), [files]);
  useEffect(() => () => previews.forEach((p) => URL.revokeObjectURL(p.url)), [previews]);

  function addFiles(list: FileList | null) {
    if (!list) return;
    const incoming = Array.from(list);
    const rejected = incoming.filter((f) => !(ALLOWED_ATTACHMENT_MIME_TYPES as readonly string[]).includes(f.type) || f.size > MAX_BYTES);
    if (rejected.length) {
      setFormError(
        t({
          fr: 'Fichier(s) ignoré(s) : formats acceptés JPEG, PNG, WebP, HEIC ou PDF, 5 Mo maximum.',
          en: 'File(s) skipped: accepted formats are JPEG, PNG, WebP, HEIC or PDF, 5 MB maximum.',
          ar: 'تم تجاهل بعض الملفات: الصيغ المقبولة هي JPEG أو PNG أو WebP أو HEIC أو PDF، بحد أقصى 5 م.ب.',
        }),
      );
    }
    setFiles((cur) => [...cur, ...incoming.filter((f) => !rejected.includes(f))].slice(0, MAX_ATTACHMENTS_PER_UPLOAD));
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    const parsed = maintenanceTicketCreateSchema.safeParse({
      roomId,
      title,
      description,
      urgency,
      category,
      equipmentCode: equipmentCode || undefined,
      inventoryAssetId: inventoryAssetId || undefined,
    });
    if (!parsed.success) {
      setErrors(localizeIssues(parsed.error.issues, t));
      return;
    }
    setErrors({});
    const form = new FormData();
    Object.entries(parsed.data).forEach(([k, v]) => v !== undefined && form.set(k, String(v)));
    files.forEach((f) => form.append('photos', f, f.name));
    try {
      setCreated(await report.mutateAsync(form));
      window.scrollTo({ top: 0 });
    } catch (err) {
      if (err instanceof ApiError) setErrors(err.fieldErrors);
      setFormError(errorMessage(err, m));
    }
  }

  if (created) {
    return (
      <Panel className="mx-auto max-w-lg">
        <div className="flex flex-col items-center py-6 text-center">
          <span className="flex size-12 items-center justify-center rounded-full bg-success-50 text-success-600">
            <CircleCheck className="size-6" />
          </span>
          <h2 className="mt-4 text-lg font-semibold">{t({ fr: 'Signalement enregistré', en: 'Report recorded', ar: 'تم تسجيل البلاغ' })}</h2>
          <p className="mt-1 text-sm text-muted">
            {t({ fr: 'Ticket', en: 'Ticket', ar: 'التذكرة' })}{' '}
            <span className="font-semibold text-ink">{created.ticketNumber}</span> — {created.room.code}.{' '}
            {t({
              fr: 'Les agents de maintenance ont été notifiés ; vous suivrez chaque étape ici.',
              en: 'Maintenance staff have been notified; you can follow every step here.',
              ar: 'تم إشعار فريق الصيانة، ويمكنك متابعة كل مرحلة هنا.',
            })}
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-2">
            <Button
              onClick={() => {
                setCreated(null);
                setTitle('');
                setDescription('');
                setFiles([]);
              }}
            >
              {t({ fr: 'Nouveau signalement', en: 'New report', ar: 'بلاغ جديد' })}
            </Button>
            <ButtonLink href={`/maintenance/${created.id}`} variant="primary">
              {t({ fr: 'Suivre le ticket', en: 'Track the ticket', ar: 'متابعة التذكرة' })}
            </ButtonLink>
          </div>
        </div>
      </Panel>
    );
  }

  return (
    <form onSubmit={submit} className="mx-auto max-w-2xl space-y-5" noValidate>
      {formError && <Alert tone="danger">{formError}</Alert>}
      <Panel title={t({ fr: 'Où ?', en: 'Where?', ar: 'أين؟' })}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t({ fr: 'Bâtiment', en: 'Building', ar: 'المبنى' })} required>
            {(p) => (
              <Select
                {...p}
                value={buildingId}
                onChange={(e) => {
                  setBuildingId(e.target.value);
                  setRoomId('');
                }}
              >
                <option value="">{t({ fr: 'Choisir…', en: 'Choose…', ar: 'اختر…' })}</option>
                {buildings.data?.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label={t({ fr: 'Salle', en: 'Room', ar: 'القاعة' })} required error={errors.roomId}>
            {(p) => (
              <Select {...p} value={roomId} onChange={(e) => setRoomId(e.target.value)} disabled={!buildingId}>
                <option value="">{t({ fr: 'Choisir…', en: 'Choose…', ar: 'اختر…' })}</option>
                {rooms.data?.data.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.code} — {r.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </div>
      </Panel>

      <Panel title={t({ fr: 'Quoi ?', en: 'What?', ar: 'ماذا؟' })}>
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t({ fr: 'Catégorie', en: 'Category', ar: 'الفئة' })} required>
              {(p) => (
                <Select {...p} value={category} onChange={(e) => setCategory(e.target.value as typeof category)}>
                  {MAINTENANCE_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {m.category[c]}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label={t({ fr: 'Équipement concerné', en: 'Affected equipment', ar: 'التجهيز المعني' })}>
              {(p) => (
                <Select {...p} value={equipmentCode} onChange={(e) => setEquipmentCode(e.target.value)}>
                  <option value="">{t({ fr: 'Aucun en particulier', en: 'None in particular', ar: 'لا شيء على وجه الخصوص' })}</option>
                  {EQUIPMENT_CODES.map((c) => (
                    <option key={c} value={c}>
                      {m.equipment[c]}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field
              label={t({ fr: 'Bien inventorié (facultatif)', en: 'Inventoried asset (optional)', ar: 'أصل مدرج في الجرد (اختياري)' })}
              hint={t({
                fr: "Numéro d'inventaire commun avec R7 MGx.",
                en: 'Inventory number shared with R7 MGx.',
                ar: 'رقم الجرد المشترك مع R7 MGx.',
              })}
              className="sm:col-span-2"
            >
              {(p) => (
                <Select {...p} value={inventoryAssetId} onChange={(e) => setInventoryAssetId(e.target.value)} disabled={!roomId}>
                  <option value="">
                    {roomId
                      ? t({ fr: 'Aucun bien en particulier', en: 'No particular asset', ar: 'لا يوجد أصل محدد' })
                      : t({ fr: 'Choisissez d’abord la salle', en: 'Choose the room first', ar: 'اختر القاعة أولًا' })}
                  </option>
                  {roomId &&
                    assets.data?.data.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.inventoryNumber} — {a.designation}
                      </option>
                    ))}
                </Select>
              )}
            </Field>
          </div>
          <fieldset>
            <legend className="mb-1.5 text-[13px] font-medium text-ink-2">{t({ fr: 'Urgence', en: 'Urgency', ar: 'الاستعجال' })}</legend>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {MAINTENANCE_URGENCIES.map((u) => (
                <label key={u} className="relative">
                  <input type="radio" name="urgency" value={u} checked={urgency === u} onChange={() => setUrgency(u)} className="peer sr-only" />
                  <span
                    className={cn(
                      'flex h-10 cursor-pointer items-center justify-center rounded-md border border-line-strong bg-surface text-sm font-medium text-ink-2 transition-colors peer-focus-visible:ring-3 peer-focus-visible:ring-brand-100 dark:peer-focus-visible:ring-brand-500/30',
                      urgencyStyle[u],
                    )}
                  >
                    {m.urgency[u]}
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          <Field label={t({ fr: 'Titre', en: 'Title', ar: 'العنوان' })} required error={errors.title}>
            {(p) => (
              <Input
                {...p}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={t({ fr: 'ex. Climatisation en panne', en: 'e.g. Air conditioning out of order', ar: 'مثال: عطل في التكييف' })}
                maxLength={160}
              />
            )}
          </Field>
          <Field
            label={t({ fr: 'Description', en: 'Description', ar: 'الوصف' })}
            required
            error={errors.description}
            hint={t({
              fr: 'Ce que vous constatez, depuis quand, impact sur les cours.',
              en: 'What you observe, since when, and the impact on classes.',
              ar: 'ما تلاحظه، ومنذ متى، والأثر على الدروس.',
            })}
          >
            {(p) => <Textarea {...p} rows={4} value={description} onChange={(e) => setDescription(e.target.value)} />}
          </Field>
        </div>
      </Panel>

      <Panel
        title={t({ fr: 'Photos', en: 'Photos', ar: 'الصور' })}
        description={t(
          {
            fr: 'Jusqu’à {count} fichiers (JPEG, PNG, WebP, HEIC, PDF — 5 Mo max.)',
            en: 'Up to {count} files (JPEG, PNG, WebP, HEIC, PDF — 5 MB max.)',
            ar: 'حتى {count} ملفات (JPEG أو PNG أو WebP أو HEIC أو PDF — بحد أقصى 5 م.ب)',
          },
          { count: MAX_ATTACHMENTS_PER_UPLOAD },
        )}
      >
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
          {previews.map((p, i) => (
            <div key={p.url} className="relative aspect-square overflow-hidden rounded-md border border-line bg-subtle">
              {p.file.type.startsWith('image/') ? (
                // eslint-disable-next-line @next/next/no-img-element -- local object URL preview
                <img src={p.url} alt={p.file.name} className="size-full object-cover" />
              ) : (
                <span className="flex size-full items-center justify-center p-1 text-center text-[10px] text-muted">{p.file.name}</span>
              )}
              <button
                type="button"
                onClick={() => setFiles((cur) => cur.filter((_, j) => j !== i))}
                className="absolute end-1 top-1 rounded-full bg-black/60 p-0.5 text-white"
                aria-label={t({ fr: 'Retirer {name}', en: 'Remove {name}', ar: 'إزالة {name}' }, { name: p.file.name })}
              >
                <X className="size-3" />
              </button>
              <span className="absolute inset-x-0 bottom-0 bg-black/50 px-1 text-[9px] text-white">{formatBytes(p.file.size)}</span>
            </div>
          ))}
          {files.length < MAX_ATTACHMENTS_PER_UPLOAD && (
            <label className="flex aspect-square cursor-pointer flex-col items-center justify-center gap-1 rounded-md border border-dashed border-line-strong text-xs text-muted hover:border-brand-500 hover:text-brand-700">
              <Camera className="size-5" />
              {t({ fr: 'Ajouter', en: 'Add', ar: 'إضافة' })}
              <input
                type="file"
                accept={ALLOWED_ATTACHMENT_MIME_TYPES.join(',')}
                capture="environment"
                multiple
                className="sr-only"
                onChange={(e) => {
                  addFiles(e.target.files);
                  e.target.value = '';
                }}
              />
            </label>
          )}
        </div>
      </Panel>

      <div className="sticky bottom-0 -mx-4 border-t border-line bg-canvas/95 px-4 py-3 backdrop-blur sm:static sm:mx-0 sm:border-0 sm:bg-transparent sm:p-0">
        <Button type="submit" variant="primary" className="w-full sm:w-auto" loading={report.isPending}>
          {t({ fr: 'Envoyer le signalement', en: 'Send the report', ar: 'إرسال البلاغ' })}
        </Button>
      </div>
    </form>
  );
}

export default function ReportFaultPage() {
  const { t } = useI18n();
  return (
    <>
      <PageHeader
        title={t({ fr: 'Signaler une panne', en: 'Report a fault', ar: 'الإبلاغ عن عطل' })}
        breadcrumbs={[
          { label: t({ fr: 'Maintenance', en: 'Maintenance', ar: 'الصيانة' }), href: '/maintenance' },
          { label: t({ fr: 'Nouveau signalement', en: 'New report', ar: 'بلاغ جديد' }) },
        ]}
        description={
          <>
            {t({
              fr: 'Le service technique est notifié immédiatement.',
              en: 'The technical service is notified immediately.',
              ar: 'يتم إشعار المصلحة التقنية فورًا.',
            })}{' '}
            <Link href="/maintenance" className="text-brand-700 hover:underline dark:text-brand-300">
              {t({ fr: 'Voir mes signalements', en: 'View my reports', ar: 'عرض بلاغاتي' })}
            </Link>
          </>
        }
      />
      <Suspense fallback={<LoadingBlock />}>
        <ReportForm />
      </Suspense>
    </>
  );
}
