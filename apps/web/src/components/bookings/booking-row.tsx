'use client';

import Link from 'next/link';
import { TriangleAlert } from 'lucide-react';
import type { Booking } from '@r13/shared';
import { BookingStatusBadge, BookingTypeTag, BOOKING_TYPE_COLORS } from '@/components/ui/badge';
import { useI18n } from '@/providers/i18n-provider';
import { cn, formatDate, formatTime, fullName } from '@/lib/utils';

/** Compact booking line: date block, title, room, type and status. */
export function BookingRow({ booking, showRequester, className }: { booking: Booking; showRequester?: boolean; className?: string }) {
  const { t } = useI18n();
  const start = new Date(booking.startsAt);
  return (
    <Link
      href={`/bookings/${booking.id}`}
      className={cn('group flex items-center gap-3 px-4 py-3 transition-colors hover:bg-subtle/60', className)}
    >
      <div className="flex w-14 shrink-0 flex-col items-center rounded-md border border-line bg-surface py-1 text-center">
        <span className="text-[10px] font-medium uppercase text-muted">{formatDate(start, 'EEE')}</span>
        <span className="text-base font-semibold leading-tight text-ink tabular">{formatDate(start, 'd')}</span>
        <span className="text-[10px] text-muted">{formatDate(start, 'MMM')}</span>
      </div>
      <span className="h-9 w-[3px] shrink-0 rounded-full" style={{ background: BOOKING_TYPE_COLORS[booking.bookingType] }} aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-1.5 truncate text-sm font-medium text-ink group-hover:text-brand-700">
          {booking.flaggedTicketId && (
            <TriangleAlert
              className="size-3.5 shrink-0 text-warning-700"
              aria-label={t({ fr: 'Impactée par une maintenance', en: 'Affected by maintenance', ar: 'متأثرة بصيانة' })}
            />
          )}
          <span className="truncate">{booking.title}</span>
        </p>
        <p className="mt-0.5 truncate text-xs text-muted">
          <span className="tabular">
            {formatTime(booking.startsAt)}–{formatTime(booking.endsAt)}
          </span>
          {' · '}
          <span className="font-medium text-ink-2">{booking.room.code}</span> · {booking.room.buildingName}
          {showRequester && ` · ${fullName(booking.requester)}`}
        </p>
      </div>
      <div className="hidden shrink-0 flex-col items-end gap-1 sm:flex">
        <BookingStatusBadge status={booking.status} short />
        <BookingTypeTag type={booking.bookingType} />
      </div>
    </Link>
  );
}
