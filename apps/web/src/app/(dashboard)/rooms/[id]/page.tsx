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
import { Badge, MaintenanceStatusBadge, RoomStatusBadge, UrgencyBadge } from '@/components/ui/badge';
import { Button, ButtonLink } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { PageHeader } from '@/components/ui/page-header';
import { DescriptionList, Panel } from '@/components/ui/panel';
import { LoadingBlock } from '@/components/ui/spinner';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { useToast } from '@/components/ui/toast';
import { EQUIPMENT_CODES } from '@r13/shared';
import { m } from '@/lib/i18n';
import { cn, floorLabel, formatDate, formatMoney } from '@/lib/utils';

export default function RoomDetailsPage() {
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
  const totalCost = (history.data ?? []).reduce((sum, t) => sum + (t.finalCost ?? 0), 0);
  const assignment = r.currentAssignment;

  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: 'Annuaire des salles', href: '/rooms' }, { label: r.code }]}
        title={
          <span className="flex flex-wrap items-center gap-2">
            {r.code} <span className="font-normal text-muted">· {r.name}</span>
          </span>
        }
        meta={
          <>
            <RoomStatusBadge status={r.status} />
            <Badge tone={r.owner.kind === 'rectorate' ? 'violet' : 'brand'}>
              {r.owner.kind === 'rectorate' ? 'Salle centrale (rectorat)' : `Faculté ${r.owner.facultyCode ?? ''}`}
            </Badge>
            <span className="text-xs text-muted">
              {m.roomType[r.type]} · {r.buildingName} · {floorLabel(r.floor)}
            </span>
          </>
        }
        actions={
          <>
            <ExportButton path={`/exports/rooms/${r.id}/fact-sheet`} label="Fiche (PDF)" />
            <ExportButton path={`/exports/rooms/${r.id}/weekly-plan`} label="Planning hebdo (PDF)" />
            <ButtonLink href={`/maintenance/new?roomId=${r.id}`} icon={<Wrench className="size-4" />}>
              Signaler une panne
            </ButtonLink>
            {r.canManage && (
              <Button icon={<PenLine className="size-4" />} onClick={() => setEditing(true)}>
                Modifier
              </Button>
            )}
            {can.book(user) && r.status === 'available' && (
              <ButtonLink href={`/bookings/new?roomId=${r.id}`} variant="primary" icon={<CalendarPlus className="size-4" />}>
                Réserver
              </ButtonLink>
            )}
          </>
        }
      />

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-6 xl:order-2 xl:col-start-2">
          <Panel title="Caractéristiques">
            <DescriptionList
              className="sm:grid-cols-2 xl:grid-cols-1"
              items={[
                { label: 'Capacité', value: <span className="tabular">{r.capacity} places <span className="text-muted">(max. {r.maxCapacity})</span></span> },
                {
                  label: 'Capacité en examen (RG-07)',
                  value: (
                    <span className="tabular">
                      {r.examCapacity} places <span className="text-muted">{r.examCapacityOverride !== null ? '(valeur fixée)' : '(ratio par défaut)'}</span>
                    </span>
                  ),
                },
                { label: 'Propriétaire (RG-01)', value: r.owner.kind === 'rectorate' ? 'Rectorat — salle centrale' : r.owner.facultyName ?? '—' },
                { label: 'Surface', value: r.areaM2 ? `${r.areaM2} m²` : '—' },
                {
                  label: 'Attribution du semestre (RG-03)',
                  value: !assignment ? (
                    <span className="text-muted">{r.owner.kind === 'rectorate' ? 'Gérée par le rectorat' : 'Aucune attribution publiée aujourd’hui'}</span>
                  ) : assignment.mode === 'department' ? (
                    `${assignment.departmentName} · ${assignment.semesterCode}`
                  ) : assignment.mode === 'faculty' ? (
                    `Gardée par la faculté · ${assignment.semesterCode}`
                  ) : (
                    <>
                      Amphi partagé · {assignment.semesterCode}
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
                  label: 'Bâtiment',
                  value: (
                    <>
                      {`${r.buildingName} — ${floorLabel(r.floor)}`}
                      <Link
                        href={`/campus?building=${r.buildingId}&room=${r.id}`}
                        className="mt-1 flex w-fit items-center gap-1 text-xs font-medium text-brand-600 hover:text-brand-700"
                      >
                        <MapPin className="size-3.5" aria-hidden /> Localiser sur le plan du campus
                      </Link>
                    </>
                  ),
                },
              ]}
            />
            {r.description && <p className="mt-4 border-t border-line pt-3 text-sm text-ink-2">{r.description}</p>}
          </Panel>

          <Panel title="Équipements">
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
                        className="text-xs font-medium text-brand-600 hover:underline"
                        onClick={() =>
                          updateEquipment.mutate([...r.equipment.map((e) => ({ code: e.code, quantity: e.quantity })), { code, quantity: 1 }], {
                            onSuccess: () => {
                              toast({ title: `${m.equipment[code]} ajouté`, tone: 'success' });
                              void room.refetch();
                            },
                          })
                        }
                      >
                        Ajouter
                      </button>
                    ) : (
                      <span className="text-xs">Absent</span>
                    )}
                  </li>
                );
              })}
            </ul>
          </Panel>

          <Panel
            title="Inventaire du mobilier"
            description="Numéros d'inventaire communs avec R7 MGx (RG-15)."
            actions={
              <Link href="/inventory" className="flex items-center gap-1 text-xs font-medium text-brand-600 hover:text-brand-700">
                <Boxes className="size-3.5" aria-hidden /> Tout l’inventaire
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
              <EmptyState title="Aucun bien inventorié dans ce local" />
            )}
          </Panel>

          {(
            <Panel title="Historique de maintenance" description={`Coût cumulé des interventions clôturées : ${formatMoney(totalCost)}`} flush>
              {history.isLoading ? (
                <LoadingBlock />
              ) : history.data?.length ? (
                <ul className="divide-y divide-line">
                  {history.data.map((t) => (
                    <li key={t.id}>
                      <Link href={`/maintenance/${t.id}`} className="block px-4 py-2.5 hover:bg-subtle/60">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-[13px] font-medium text-ink">{t.title}</span>
                          <MaintenanceStatusBadge status={t.status} />
                        </div>
                        <div className="mt-1 flex items-center gap-2 text-[11px] text-muted">
                          {t.ticketNumber} · {formatDate(t.createdAt, 'd MMM yyyy')} <UrgencyBadge urgency={t.urgency} />
                        </div>
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyState title="Aucune intervention enregistrée" />
              )}
            </Panel>
          )}
        </div>

        <div className="min-w-0 xl:order-1 xl:col-start-1 xl:row-start-1">
          <h2 className="mb-2 text-sm font-semibold text-ink">Occupation de la salle</h2>
          <OccupancyCalendar fixedRoomId={r.id} compactToolbar />
        </div>
      </div>

      <Dialog open={editing} onClose={() => setEditing(false)} title={`Modifier ${r.code}`} size="lg">
        <RoomForm
          initial={r}
          submitLabel={m.common.save}
          onCancel={() => setEditing(false)}
          onSubmit={async (values) => {
            const { equipment, ...fields } = values;
            await update.mutateAsync(fields);
            await updateEquipment.mutateAsync(equipment);
            toast({ title: 'Salle mise à jour', tone: 'success' });
            setEditing(false);
          }}
        />
      </Dialog>
    </>
  );
}
