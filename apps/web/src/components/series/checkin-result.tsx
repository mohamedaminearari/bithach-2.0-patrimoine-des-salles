'use client';

import { CircleAlert, CircleCheck, Clock, UserCheck } from 'lucide-react';
import type { CheckinVerification } from '@r13/shared';
import { BookingTypeTag } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn, formatDate, formatDateTime, formatTime } from '@/lib/utils';

/** Scan result card: what the QR code refers to, and the check-in action when allowed. */
export function CheckinResult({
  verification: v,
  onCheckIn,
  checkingIn,
}: {
  verification: CheckinVerification;
  onCheckIn: () => void;
  checkingIn: boolean;
}) {
  const done = v.reason === 'ALREADY_CHECKED_IN' && v.checkin;
  const tone = v.valid ? 'brand' : done ? 'success' : v.reason === 'TOO_EARLY' || v.reason === 'NO_CURRENT_OCCURRENCE' ? 'warning' : 'danger';
  const Icon = v.valid ? UserCheck : done ? CircleCheck : tone === 'warning' ? Clock : CircleAlert;
  const styles = {
    brand: 'border-brand-200 bg-brand-50 text-brand-700',
    success: 'border-success-600/25 bg-success-50 text-success-700',
    warning: 'border-warning-600/25 bg-warning-50 text-warning-700',
    danger: 'border-danger-600/25 bg-danger-50 text-danger-700',
  }[tone];

  return (
    <div className="space-y-4">
      <div className={cn('flex items-start gap-3 rounded-lg border px-4 py-3', styles)} role="status">
        <Icon className="mt-0.5 size-5 shrink-0" />
        <div>
          <p className="font-semibold">
            {v.valid ? 'Réservation valide' : done ? 'Présence déjà enregistrée' : 'Enregistrement impossible'}
          </p>
          <p className="text-sm opacity-90">
            {v.valid
              ? v.canCheckIn
                ? 'Vous pouvez enregistrer la présence.'
                : 'Seuls le demandeur et les gestionnaires de la salle peuvent enregistrer la présence.'
              : done
                ? `${formatDateTime(v.checkin!.checkedInAt)} · ${v.checkin!.method === 'qr' ? 'QR code' : 'saisie manuelle'}${v.checkin!.checkedInBy ? ` par ${v.checkin!.checkedInBy.firstName} ${v.checkin!.checkedInBy.lastName}` : ''}`
                : v.message}
          </p>
        </div>
      </div>

      {v.booking && (
        <div className="rounded-lg border border-line bg-surface p-4">
          {v.series && <p className="text-[11px] font-medium uppercase tracking-wide text-muted">Série · {v.series.title}</p>}
          <p className="mt-0.5 text-base font-semibold text-ink">{v.booking.title}</p>
          <p className="mt-0.5 text-sm text-ink-2">
            {formatDate(v.booking.startsAt, 'EEEE d MMMM')} · {formatTime(v.booking.startsAt)}–{formatTime(v.booking.endsAt)}
          </p>
          <p className="mt-2 flex flex-wrap items-center gap-2 text-sm text-ink-2">
            <BookingTypeTag type={v.booking.bookingType} />
            <span>
              {v.booking.room.code} — {v.booking.room.name} · {v.booking.room.buildingName.split(' — ')[0]}
            </span>
          </p>
          {v.window && !v.valid && v.reason === 'TOO_EARLY' && (
            <p className="mt-2 text-xs text-muted">Ouverture de l’enregistrement : {formatDateTime(v.window.opensAt)}</p>
          )}
        </div>
      )}

      {v.valid && v.canCheckIn && (
        <Button variant="primary" className="w-full" icon={<UserCheck className="size-4" />} loading={checkingIn} onClick={onCheckIn}>
          Enregistrer la présence
        </Button>
      )}
    </div>
  );
}

/** Extracts the token from a scanned/pasted value (full check-in URL or raw token). */
export function extractToken(value: string): string | null {
  const trimmed = value.trim();
  const match = trimmed.match(/\/check-in\/([^/?#\s]+)/);
  const raw = match ? decodeURIComponent(match[1]) : trimmed;
  return /^[0-9a-f-]{36}\.[A-Za-z0-9_-]{20,}$/.test(raw) ? raw : null;
}
