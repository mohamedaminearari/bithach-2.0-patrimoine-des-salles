'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useParams } from 'next/navigation';
import { CalendarPlus, MapPin, PenLine, Wrench } from 'lucide-react';
import { useRoom, useRoomHistory, useUpdateRoom, useUpdateRoomEquipment } from '@/features/rooms/api';
import { OccupancyCalendar } from '@/components/calendar/occupancy-calendar';
import { EQUIPMENT_ICONS } from '@/components/rooms/equipment';
import { RoomForm } from '@/components/rooms/room-form';
import { MaintenanceStatusBadge, RoomStatusBadge, UrgencyBadge } from '@/components/ui/badge';
import { Button, ButtonLink } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { PageHeader } from '@/components/ui/page-header';
import { DescriptionList, Panel } from '@/components/ui/panel';
import { LoadingBlock } from '@/components/ui/spinner';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { useToast } from '@/components/ui/toast';
import { EQUIPMENT_CODES } from '@r13/shared';
import { m } from '@/lib/i18n';
import { cn, floorLabel, formatDate } from '@/lib/utils';

export default function RoomDetailsPage() {
  const { id } = useParams<{ id: string }>();
  const room = useRoom(id);
  const history = useRoomHistory(id, !!room.data?.canManage);
  const update = useUpdateRoom(id);
  const updateEquipment = useUpdateRoomEquipment(id);
  const toast = useToast();
  const [editing, setEditing] = useState(false);

  if (room.isLoading) return <LoadingBlock />;
  if (room.error || !room.data) return <ErrorState error={room.error} onRetry={() => room.refetch()} />;
  const r = room.data;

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
            <span className="text-xs text-muted">
              {m.roomType[r.type]} · {r.buildingName} · {floorLabel(r.floor)}
            </span>
          </>
        }
        actions={
          <>
            <ButtonLink href={`/maintenance/new?roomId=${r.id}`} icon={<Wrench className="size-4" />}>
              Signaler une panne
            </ButtonLink>
            {r.canManage && (
              <Button icon={<PenLine className="size-4" />} onClick={() => setEditing(true)}>
                Modifier
              </Button>
            )}
            {r.status === 'available' && (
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
                { label: 'Surface', value: r.areaM2 ? `${r.areaM2} m²` : '—' },
                { label: 'Gestion', value: r.departmentName ?? 'Mutualisée (faculté)' },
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

          {r.canManage && (
            <Panel title="Historique de maintenance" flush>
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
