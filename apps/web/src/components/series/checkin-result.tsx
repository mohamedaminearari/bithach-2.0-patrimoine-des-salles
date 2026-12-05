'use client';

import { CircleAlert, CircleCheck, Clock, UserCheck } from 'lucide-react';
import type { CheckinVerification } from '@r13/shared';
import { useI18n } from '@/providers/i18n-provider';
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
  const { t } = useI18n();
  const done = v.reason === 'ALREADY_CHECKED_IN' && v.checkin;
  const tone = v.valid ? 'success' : done ? 'success' : v.reason === 'TOO_EARLY' || v.reason === 'NO_CURRENT_OCCURRENCE' ? 'warning' : 'danger';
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
            {v.valid
              ? t({ fr: 'Réservation valide', en: 'Valid booking', ar: 'حجز صالح' })
              : done
                ? t({ fr: 'Présence déjà enregistrée', en: 'Attendance already recorded', ar: 'تم تسجيل الحضور مسبقًا' })
                : t({ fr: 'Enregistrement impossible', en: 'Check-in not possible', ar: 'تعذّر تسجيل الحضور' })}
          </p>
          <p className="text-sm opacity-90">
            {v.valid
              ? v.canCheckIn
                ? t({ fr: 'Vous pouvez enregistrer la présence.', en: 'You can record attendance.', ar: 'يمكنك تسجيل الحضور.' })
                : t({
                    fr: 'Seuls le demandeur et les gestionnaires de la salle peuvent enregistrer la présence.',
                    en: 'Only the requester and the room managers can record attendance.',
                    ar: 'لا يمكن تسجيل الحضور إلا لمقدّم الطلب ومسؤولي القاعة.',
                  })
              : done
                ? (
                    <>
                      <span dir="ltr">{formatDateTime(v.checkin!.checkedInAt)}</span>
                      {' · '}
                      {v.checkin!.method === 'qr'
                        ? t({ fr: 'QR code', en: 'QR code', ar: 'رمز الاستجابة السريعة' })
                        : t({ fr: 'saisie manuelle', en: 'manual entry', ar: 'إدخال يدوي' })}
                      {v.checkin!.checkedInBy
                        ? ` · ${t(
                            { fr: 'par {name}', en: 'by {name}', ar: 'بواسطة {name}' },
                            { name: `${v.checkin!.checkedInBy.firstName} ${v.checkin!.checkedInBy.lastName}` },
                          )}`
                        : ''}
                    </>
                  )
                : v.message}
          </p>
        </div>
      </div>

      {v.booking && (
        <div className="rounded-lg border border-line bg-surface p-4">
          {v.series && (
            <p className="text-[11px] font-medium uppercase tracking-wide text-muted">
              {t({ fr: 'Série · {title}', en: 'Series · {title}', ar: 'السلسلة · {title}' }, { title: v.series.title })}
            </p>
          )}
          <p className="mt-0.5 text-base font-semibold text-ink">{v.booking.title}</p>
          <p className="mt-0.5 text-sm text-ink-2">
            {formatDate(v.booking.startsAt, 'EEEE d MMMM')}{' · '}
            <span dir="ltr">
              {formatTime(v.booking.startsAt)}–{formatTime(v.booking.endsAt)}
            </span>
          </p>
          <p className="mt-2 flex flex-wrap items-center gap-2 text-sm text-ink-2">
            <BookingTypeTag type={v.booking.bookingType} />
            <span>
              {v.booking.room.code} — {v.booking.room.name} · {v.booking.room.buildingName.split(' — ')[0]}
            </span>
          </p>
          {v.window && !v.valid && v.reason === 'TOO_EARLY' && (
            <p className="mt-2 text-xs text-muted">
              {t({ fr: 'Ouverture de l’enregistrement :', en: 'Check-in opens:', ar: 'يفتح تسجيل الحضور:' })}{' '}
              <span dir="ltr">{formatDateTime(v.window.opensAt)}</span>
            </p>
          )}
        </div>
      )}

      {v.valid && v.canCheckIn && (
        <Button variant="primary" className="w-full" icon={<UserCheck className="size-4" />} loading={checkingIn} onClick={onCheckIn}>
          {t({ fr: 'Enregistrer la présence', en: 'Record attendance', ar: 'تسجيل الحضور' })}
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
