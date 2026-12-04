'use client';

import Link from 'next/link';
import { TriangleAlert, Wrench } from 'lucide-react';
import type { CalendarEvent } from '@r13/shared';
import { BookingStatusBadge, BookingTypeTag } from '@/components/ui/badge';
import { ButtonLink } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { DescriptionList } from '@/components/ui/panel';
import { formatDuration, formatSlot } from '@/lib/utils';

export function EventDialog({
  event,
  onClose,
  canOpenBooking = () => true,
}: {
  event: CalendarEvent | null;
  onClose: () => void;
  canOpenBooking?: (e: CalendarEvent) => boolean;
}) {
  if (!event) return <Dialog open={false} onClose={onClose} title="">{null}</Dialog>;
  const maintenance = event.kind === 'maintenance';
  return (
    <Dialog
      open
      onClose={onClose}
      title={
        <span className="flex items-center gap-2">
          {maintenance && <Wrench className="size-4 text-orange-600" />}
          {event.title}
        </span>
      }
      description={formatSlot(event.startsAt, event.endsAt)}
      footer={
        maintenance ? (
          event.ticketId ? (
            <ButtonLink href={`/maintenance/${event.ticketId}`} variant="primary" size="sm">
              Voir le ticket {event.ticketNumber}
            </ButtonLink>
          ) : undefined
        ) : canOpenBooking(event) ? (
          <ButtonLink href={`/bookings/${event.id}`} variant="primary" size="sm">
            Ouvrir la réservation
          </ButtonLink>
        ) : undefined
      }
    >
      <DescriptionList
        items={[
          { label: 'Salle', value: <Link href={`/rooms/${event.roomId}`} className="font-medium text-brand-700 hover:underline">{event.roomCode}</Link> },
          { label: 'Durée', value: formatDuration(event.startsAt, event.endsAt) },
          ...(maintenance
            ? [{ label: 'Nature', value: 'Indisponibilité pour maintenance' }]
            : [
                { label: 'Type', value: event.bookingType ? <BookingTypeTag type={event.bookingType} /> : '—' },
                { label: 'Statut', value: event.status ? <BookingStatusBadge status={event.status} /> : '—' },
                { label: 'Organisateur', value: event.organizerName ?? (event.isMine ? 'Vous' : 'Non communiqué') },
                ...(event.isEdt ? [{ label: 'Origine', value: 'Emploi du temps (R2)' }] : []),
                ...(event.used !== null && event.used !== undefined && new Date(event.endsAt) < new Date()
                  ? [{ label: 'Utilisation (RG-11)', value: event.used ? 'Utilisée' : 'Non utilisée' }]
                  : []),
              ]),
        ]}
      />
      {event.flagged && (
        <p className="mt-4 flex items-center gap-2 rounded-md bg-orange-50 px-3 py-2 text-[13px] text-orange-600">
          <TriangleAlert className="size-4" /> Cette réservation chevauche une intervention de maintenance planifiée.
        </p>
      )}
      {!maintenance && !event.isMine && (
        <p className="mt-4 text-xs text-muted">Les détails complets sont visibles par le demandeur et les gestionnaires de la salle.</p>
      )}
    </Dialog>
  );
}

export function CalendarLegend() {
  const items: { label: string; className: string; style?: React.CSSProperties }[] = [
    { label: 'Cours', className: '', style: { background: 'var(--color-type-class)' } },
    { label: 'Examen', className: '', style: { background: 'var(--color-type-exam)' } },
    { label: 'Événement', className: '', style: { background: 'var(--color-type-event)' } },
    { label: 'Soutenance', className: '', style: { background: 'var(--color-type-defense)' } },
    { label: 'Réunion', className: '', style: { background: 'var(--color-type-meeting)' } },
    { label: 'Rattrapage', className: '', style: { background: 'var(--color-type-makeup)' } },
    { label: 'Utilisation libre', className: '', style: { background: 'var(--color-type-free)' } },
  ];
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11.5px] text-ink-2">
      {items.map((i) => (
        <span key={i.label} className="inline-flex items-center gap-1.5">
          <span className="size-2.5 rounded-[3px]" style={i.style} />
          {i.label}
        </span>
      ))}
      <span className="inline-flex items-center gap-1.5">
        <span className="hatch size-2.5 rounded-[3px] border border-orange-600/40" />
        Maintenance
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className="size-2.5 rounded-[3px] border border-dashed border-ink-2/50" />
        En attente
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className="size-2.5 rounded-[3px] border-[1.5px] border-dashed border-violet-600" />
        En arbitrage
      </span>
    </div>
  );
}
