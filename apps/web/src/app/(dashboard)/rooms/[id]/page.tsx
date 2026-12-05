'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useParams } from 'next/navigation';
import { Boxes, CalendarPlus, MapPin, PenLine, Wrench } from 'lucide-react';
import { useRoom, useRoomHistory, useUpdateRoom, useUpdateRoomEquipment } from '@/features/rooms/api';
import { OccupancyCalendar } from '@/components/calendar/occupancy-calendar';
import { EQUIPMENT_ICONS } from '@/components/rooms/equipment';
import { RoomForm } from '@/components/rooms/room-form';
import { ExportButton } from '@/components/v2/workflow';
import { useInventory } from '@/features/v2/api';
import { can } from '@/features/auth/permissions';
import { useCurrentUser } from '@/providers/auth-provider';
import { useI18n } from '@/providers/i18n-provider';
import { Badge, MaintenanceStatusBadge, RoomStatusBadge, UrgencyBadge } from '@/components/ui/badge';
import { Button, ButtonLink } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { PageHeader } from '@/components/ui/page-header';
import { DescriptionList, Panel } from '@/components/ui/panel';
import { LoadingBlock } from '@/components/ui/spinner';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { useToast } from '@/components/ui/toast';
import { EQUIPMENT_CODES } from '@r13/shared';
import { cn, floorLabel, formatDate, formatMoney } from '@/lib/utils';

export default function RoomDetailsPage() {
  const { m, t } = useI18n();
  const { id } = useParams<{ id: string }>();
  const user = useCurrentUser();
  const room = useRoom(id);
  // MA-07: the maintenance history and the cumulative cost are part of the room sheet (read by all).
  const history = useRoomHistory(id, !!room.data);
  const inventory = useInventory({ roomId: id, pageSize: 100 });
  const update = useUpdateRoom(id);
  const updateEquipment = useUpdateRoomEquipment(id);
  const toast = useToast();
  const [editing, setEditing] = useState(false);

  if (room.isLoading) return <LoadingBlock />;
  if (room.error || !room.data) return <ErrorState error={room.error} onRetry={() => room.refetch()} />;
  const r = room.data;
  const totalCost = (history.data ?? []).reduce((sum, item) => sum + (item.finalCost ?? 0), 0);
  const assignment = r.currentAssignment;

  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: m.nav.rooms, href: '/rooms' }, { label: r.code }]}
        title={
          <span className="flex flex-wrap items-center gap-2">
            {r.code} <span className="font-normal text-muted">· {r.name}</span>
          </span>
        }
        meta={
          <>
            <RoomStatusBadge status={r.status} />
            <Badge tone={r.owner.kind === 'rectorate' ? 'brand' : 'neutral'}>
              {r.owner.kind === 'rectorate'
                ? t({ fr: 'Salle centrale (rectorat)', en: 'Central room (rectorate)', ar: 'قاعة مركزية (الرئاسة)' })
                : t({ fr: 'Faculté {code}', en: 'Faculty {code}', ar: 'كلية {code}' }, { code: r.owner.facultyCode ?? '' })}
            </Badge>
            <span className="text-xs text-muted">
              {m.roomType[r.type]} · {r.buildingName} · {floorLabel(r.floor)}
            </span>
          </>
        }
        actions={
          <>
            <ExportButton path={`/exports/rooms/${r.id}/fact-sheet`} label={t({ fr: 'Fiche (PDF)', en: 'Fact sheet (PDF)', ar: 'بطاقة القاعة (PDF)' })} />
            <ExportButton path={`/exports/rooms/${r.id}/weekly-plan`} label={t({ fr: 'Planning hebdo (PDF)', en: 'Weekly plan (PDF)', ar: 'المخطط الأسبوعي (PDF)' })} />
            <ButtonLink href={`/maintenance/new?roomId=${r.id}`} icon={<Wrench className="size-4" />}>
              {m.nav.reportFault}
            </ButtonLink>
            {r.canManage && (
              <Button icon={<PenLine className="size-4" />} onClick={() => setEditing(true)}>
                {m.common.edit}
              </Button>
            )}
            {can.book(user) && r.status === 'available' && (
              <ButtonLink href={`/bookings/new?roomId=${r.id}`} variant="primary" icon={<CalendarPlus className="size-4" />}>
                {t({ fr: 'Réserver', en: 'Book', ar: 'احجز' })}
              </ButtonLink>
            )}
          </>
        }
      />

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-6 xl:order-2 xl:col-start-2">
          <Panel title={t({ fr: 'Caractéristiques', en: 'Characteristics', ar: 'الخصائص' })}>
            <DescriptionList
              className="sm:grid-cols-2 xl:grid-cols-1"
              items={[
                {
                  label: t({ fr: 'Capacité', en: 'Capacity', ar: 'السعة' }),
                  value: (
                    <span className="tabular">
                      {r.capacity} {m.common.seats}{' '}
                      <span className="text-muted">
                        {t({ fr: '(max. {value})', en: '(max. {value})', ar: '(الحد الأقصى {value})' }, { value: r.maxCapacity })}
                      </span>
                    </span>
                  ),
                },
                {
                  label: t({ fr: 'Capacité en examen (RG-07)', en: 'Exam capacity (RG-07)', ar: 'السعة في الامتحان (RG-07)' }),
                  value: (
                    <span className="tabular">
                      {r.examCapacity} {m.common.seats}{' '}
                      <span className="text-muted">
                        {r.examCapacityOverride !== null
                          ? t({ fr: '(valeur fixée)', en: '(fixed value)', ar: '(قيمة محددة)' })
                          : t({ fr: '(ratio par défaut)', en: '(default ratio)', ar: '(النسبة الافتراضية)' })}
                      </span>
                    </span>
                  ),
                },
                {
                  label: t({ fr: 'Propriétaire (RG-01)', en: 'Owner (RG-01)', ar: 'المالك (RG-01)' }),
                  value:
                    r.owner.kind === 'rectorate'
                      ? t({ fr: 'Rectorat — salle centrale', en: 'Rectorate — central room', ar: 'الرئاسة — قاعة مركزية' })
                      : r.owner.facultyName ?? '—',
                },
                { label: t({ fr: 'Surface', en: 'Area', ar: 'المساحة' }), value: r.areaM2 ? `${r.areaM2} m²` : '—' },
                {
                  label: t({ fr: 'Attribution du semestre (RG-03)', en: 'Semester allocation (RG-03)', ar: 'تخصيص السداسي (RG-03)' }),
                  value: !assignment ? (
                    <span className="text-muted">
                      {r.owner.kind === 'rectorate'
                        ? t({ fr: 'Gérée par le rectorat', en: 'Managed by the rectorate', ar: 'تُسيَّر من قبل الرئاسة' })
                        : t({ fr: 'Aucune attribution publiée aujourd’hui', en: 'No allocation published today', ar: 'لا يوجد تخصيص منشور اليوم' })}
                    </span>
                  ) : assignment.mode === 'department' ? (
                    `${assignment.departmentName} · ${assignment.semesterCode}`
                  ) : assignment.mode === 'faculty' ? (
                    t(
                      { fr: 'Gardée par la faculté · {semester}', en: 'Kept by the faculty · {semester}', ar: 'محفوظة للكلية · {semester}' },
                      { semester: assignment.semesterCode },
                    )
                  ) : (
                    <>
                      {t({ fr: 'Amphi partagé · {semester}', en: 'Shared lecture hall · {semester}', ar: 'مدرج مشترك · {semester}' }, { semester: assignment.semesterCode })}
                      <ul className="mt-1 space-y-0.5 text-xs text-ink-2">
                        {assignment.slots.map((sl, i) => (
                          <li key={i}>
                            {m.weekdays[sl.weekday]} {sl.start}–{sl.end} · {sl.departmentName}
                          </li>
                        ))}
                      </ul>
                    </>
                  ),
                },
                {
                  label: t({ fr: 'Bâtiment', en: 'Building', ar: 'المبنى' }),
                  value: (
                    <>
                      {`${r.buildingName} — ${floorLabel(r.floor)}`}
                      <Link
                        href={`/campus?building=${r.buildingId}&room=${r.id}`}
                        className="mt-1 flex w-fit items-center gap-1 text-xs font-medium text-brand-700 hover:text-brand-800 dark:text-brand-300 dark:hover:text-brand-200"
                      >
                        <MapPin className="size-3.5" aria-hidden /> {t({ fr: 'Localiser sur le plan du campus', en: 'Locate on the campus map', ar: 'تحديد الموقع على خريطة الحرم' })}
                      </Link>
                    </>
                  ),
                },
              ]}
            />
            {r.description && <p className="mt-4 border-t border-line pt-3 text-sm text-ink-2">{r.description}</p>}
          </Panel>

          <Panel title={t({ fr: 'Équipements', en: 'Equipment', ar: 'العتاد' })}>
            <ul className="space-y-2">
              {EQUIPMENT_CODES.map((code) => {
                const Icon = EQUIPMENT_ICONS[code];
                const item = r.equipment.find((e) => e.code === code);
                return (
                  <li key={code} className={cn('flex items-center justify-between gap-2 text-sm', !item && 'text-faint')}>
                    <span className="flex items-center gap-2">
                      <Icon className="size-4" />
                      {m.equipment[code]}
                    </span>
                    {item ? (
                      <span className="text-xs text-muted tabular">×{item.quantity}</span>
                    ) : r.canManage ? (
                      <button
                        className="text-xs font-medium text-brand-700 hover:underline dark:text-brand-300"
                        onClick={() =>
                          updateEquipment.mutate([...r.equipment.map((e) => ({ code: e.code, quantity: e.quantity })), { code, quantity: 1 }], {
                            onSuccess: () => {
                              toast({
                                title: t({ fr: '{equipment} ajouté', en: '{equipment} added', ar: 'تمت إضافة {equipment}' }, { equipment: m.equipment[code] }),
                                tone: 'success',
                              });
                              void room.refetch();
                            },
                          })
                        }
                      >
                        {t({ fr: 'Ajouter', en: 'Add', ar: 'إضافة' })}
                      </button>
                    ) : (
                      <span className="text-xs">{t({ fr: 'Absent', en: 'Not available', ar: 'غير متوفر' })}</span>
                    )}
                  </li>
                );
              })}
            </ul>
          </Panel>

          <Panel
            title={m.nav.inventory}
            description={t({
              fr: "Numéros d'inventaire communs avec R7 MGx (RG-15).",
              en: 'Inventory numbers shared with R7 MGx (RG-15).',
              ar: 'أرقام الجرد المشتركة مع R7 MGx (RG-15).',
            })}
            actions={
              <Link href="/inventory" className="flex items-center gap-1 text-xs font-medium text-brand-700 hover:text-brand-800 dark:text-brand-300 dark:hover:text-brand-200">
                <Boxes className="size-3.5" aria-hidden /> {t({ fr: 'Tout l’inventaire', en: 'All inventory', ar: 'كل الجرد' })}
              </Link>
            }
            flush
          >
            {inventory.isLoading ? (
              <LoadingBlock />
            ) : inventory.data?.data.length ? (
              <ul className="max-h-72 divide-y divide-line overflow-y-auto">
                {inventory.data.data.map((a) => (
                  <li key={a.id} className="flex items-center justify-between gap-2 px-4 py-2 text-[13px]">
                    <span className="min-w-0">
                      <span className="block truncate text-ink">{a.designation}</span>
                      <span className="font-mono text-[11px] text-muted">{a.inventoryNumber}</span>
                    </span>
                    <span className="text-xs text-muted">{m.assetCondition[a.condition]}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState title={t({ fr: 'Aucun bien inventorié dans ce local', en: 'No assets inventoried in this room', ar: 'لا توجد أصول مجرودة في هذه القاعة' })} />
            )}
          </Panel>

          {(
            <Panel
              title={t({ fr: 'Historique de maintenance', en: 'Maintenance history', ar: 'سجل الصيانة' })}
              description={t(
                { fr: 'Coût cumulé des interventions clôturées : {amount}', en: 'Total cost of closed interventions: {amount}', ar: 'التكلفة التراكمية للتدخلات المغلقة: {amount}' },
                { amount: formatMoney(totalCost) },
              )}
              flush
            >
              {history.isLoading ? (
                <LoadingBlock />
              ) : history.data?.length ? (
                <ul className="divide-y divide-line">
                  {history.data.map((item) => (
                    <li key={item.id}>
                      <Link href={`/maintenance/${item.id}`} className="block px-4 py-2.5 hover:bg-subtle/60">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-[13px] font-medium text-ink">{item.title}</span>
                          <MaintenanceStatusBadge status={item.status} />
                        </div>
                        <div className="mt-1 flex items-center gap-2 text-[11px] text-muted">
                          {item.ticketNumber} · {formatDate(item.createdAt, 'd MMM yyyy')} <UrgencyBadge urgency={item.urgency} />
                        </div>
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyState title={t({ fr: 'Aucune intervention enregistrée', en: 'No interventions recorded', ar: 'لا توجد تدخلات مسجلة' })} />
              )}
            </Panel>
          )}
        </div>

        <div className="min-w-0 xl:order-1 xl:col-start-1 xl:row-start-1">
          <h2 className="mb-2 text-sm font-semibold text-ink">{t({ fr: 'Occupation de la salle', en: 'Room occupancy', ar: 'إشغال القاعة' })}</h2>
          <OccupancyCalendar fixedRoomId={r.id} compactToolbar />
        </div>
      </div>

      <Dialog open={editing} onClose={() => setEditing(false)} title={t({ fr: 'Modifier {code}', en: 'Edit {code}', ar: 'تعديل {code}' }, { code: r.code })} size="lg">
        <RoomForm
          initial={r}
          submitLabel={m.common.save}
          onCancel={() => setEditing(false)}
          onSubmit={async (values) => {
            const { equipment, ...fields } = values;
            await update.mutateAsync(fields);
            await updateEquipment.mutateAsync(equipment);
            toast({ title: t({ fr: 'Salle mise à jour', en: 'Room updated', ar: 'تم تحديث القاعة' }), tone: 'success' });
            setEditing(false);
          }}
        />
      </Dialog>
    </>
  );
}
