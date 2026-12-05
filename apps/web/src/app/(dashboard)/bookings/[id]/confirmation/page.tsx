'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { CircleCheck, Printer, RefreshCw, ShieldCheck, UserCheck } from 'lucide-react';
import { CHECKIN_OPENS_BEFORE_MINUTES } from '@r13/shared';
import { useBookingConfirmation, useConfirmationActions } from '@/features/series/api';
import { checkInUrl, QrCode } from '@/components/series/qr-code';
import { BookingStatusBadge, BookingTypeTag } from '@/components/ui/badge';
import { Button, ButtonLink } from '@/components/ui/button';
import { PageHeader } from '@/components/ui/page-header';
import { DescriptionList, Panel } from '@/components/ui/panel';
import { LoadingBlock } from '@/components/ui/spinner';
import { Alert, ErrorState } from '@/components/ui/states';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/providers/i18n-provider';
import { floorLabel, formatDate, formatDateTime, formatTime, fullName } from '@/lib/utils';

export default function BookingConfirmationPage() {
  const { t } = useI18n();
  const { id } = useParams<{ id: string }>();
  const confirmation = useBookingConfirmation(id);
  const actions = useConfirmationActions(id);
  const toast = useToast();

  if (confirmation.isLoading) return <LoadingBlock />;
  if (confirmation.error || !confirmation.data) return <ErrorState error={confirmation.error} onRetry={() => confirmation.refetch()} />;
  const { booking: b, qr, checkin, series } = confirmation.data;

  return (
    <>
      <PageHeader
        breadcrumbs={[
          { label: t({ fr: 'Mes réservations', en: 'My bookings', ar: 'حجوزاتي' }), href: '/bookings' },
          ...(series ? [{ label: series.title, href: `/bookings/series/${series.id}` }] : []),
          { label: b.room.code, href: `/bookings/${b.id}` },
          { label: t({ fr: 'Confirmation', en: 'Confirmation', ar: 'التأكيد' }) },
        ]}
        title={t({ fr: 'Confirmation de réservation', en: 'Booking confirmation', ar: 'تأكيد الحجز' })}
        meta={
          <>
            <BookingStatusBadge status={b.status} />
            <BookingTypeTag type={b.bookingType} />
          </>
        }
        actions={
          qr && (
            <Button icon={<Printer className="size-4" />} onClick={() => window.print()}>
              {t({ fr: 'Imprimer', en: 'Print', ar: 'طباعة' })}
            </Button>
          )
        }
      />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <Panel>
          <div className="flex flex-col gap-6 sm:flex-row">
            <div className="flex shrink-0 flex-col items-center gap-2">
              {qr ? (
                <>
                  <QrCode path={qr.checkInPath} size={232} />
                  <p className="text-[11px] text-faint">
                    {t({ fr: 'Émis le {date}', en: 'Issued on {date}', ar: 'صادر في {date}' }, { date: formatDateTime(qr.issuedAt) })}
                  </p>
                </>
              ) : (
                <div className="flex size-[232px] items-center justify-center rounded-lg border border-dashed border-line-strong bg-subtle p-4 text-center text-sm text-muted">
                  {confirmation.data.qrUnavailableReason}
                </div>
              )}
            </div>
            <div className="min-w-0 flex-1">
              <h2 className="text-lg font-semibold text-ink">{b.title}</h2>
              <p className="mt-0.5 text-sm text-ink-2" dir="ltr">
                {formatDate(b.startsAt, 'EEEE d MMMM yyyy')} · {formatTime(b.startsAt)}–{formatTime(b.endsAt)}
              </p>
              <DescriptionList
                className="mt-4"
                items={[
                  {
                    label: t({ fr: 'Salle', en: 'Room', ar: 'القاعة' }),
                    value: (
                      <>
                        <span dir="ltr">{b.room.code}</span> — {b.room.name}
                      </>
                    ),
                  },
                  { label: t({ fr: 'Bâtiment', en: 'Building', ar: 'المبنى' }), value: `${b.room.buildingName} · ${floorLabel(b.room.floor)}` },
                  { label: t({ fr: 'Effectif', en: 'Headcount', ar: 'عدد الحضور' }), value: t({ fr: '{count} personnes', en: '{count} people', ar: '{count} شخصًا' }, { count: b.headcount }) },
                  { label: t({ fr: 'Référence', en: 'Reference', ar: 'المرجع' }), value: <span className="font-mono text-xs" dir="ltr">{b.id.slice(0, 8).toUpperCase()}</span> },
                ]}
              />
              {qr && (
                <p className="mt-4 rounded-md bg-subtle px-3 py-2 text-xs text-muted">
                  {t(
                    {
                      fr: 'Présentez ce code à l’agent ou au responsable de la salle. L’enregistrement de présence ouvre {minutes} minutes avant le début et se ferme à la fin de la séance ; il n’est possible qu’une fois.',
                      en: 'Show this code to the attendant or the room manager. Check-in opens {minutes} minutes before the start and closes at the end of the session; it is possible only once.',
                      ar: 'اعرض هذا الرمز على العون أو مسؤول القاعة. يُفتح تسجيل الحضور {minutes} دقيقة قبل البداية ويُغلق في نهاية الحصة؛ ولا يمكن إلا مرة واحدة.',
                    },
                    { minutes: CHECKIN_OPENS_BEFORE_MINUTES },
                  )}
                  <span className="mt-1 block break-all text-faint print:hidden" dir="ltr">{checkInUrl(qr.checkInPath)}</span>
                </p>
              )}
            </div>
          </div>
        </Panel>

        <div className="space-y-6 print:hidden">
          <Panel title={t({ fr: 'Présence', en: 'Attendance', ar: 'الحضور' })}>
            {checkin ? (
              <Alert tone="success" icon={<CircleCheck className="size-4" />} title={t({ fr: 'Présence enregistrée', en: 'Attendance recorded', ar: 'تم تسجيل الحضور' })}>
                {formatDateTime(checkin.checkedInAt)} · {checkin.method === 'qr' ? t({ fr: 'scan du QR code', en: 'QR code scan', ar: 'مسح رمز QR' }) : t({ fr: 'saisie manuelle', en: 'manual entry', ar: 'إدخال يدوي' })}
                {checkin.checkedInBy && t({ fr: ' par {name}', en: ' by {name}', ar: ' بواسطة {name}' }, { name: fullName(checkin.checkedInBy) })}
              </Alert>
            ) : (
              <p className="text-sm text-muted">{t({ fr: 'Aucune présence enregistrée pour cette séance.', en: 'No attendance recorded for this session.', ar: 'لم يُسجَّل أي حضور لهذه الحصة.' })}</p>
            )}
            {confirmation.data.canCheckIn && (
              <Button
                className="mt-3 w-full"
                icon={<UserCheck className="size-4" />}
                loading={actions.manualCheckIn.isPending}
                onClick={() =>
                  actions.manualCheckIn.mutate(undefined, {
                    onSuccess: () => toast({ title: t({ fr: 'Présence enregistrée', en: 'Attendance recorded', ar: 'تم تسجيل الحضور' }), tone: 'success' }),
                    onError: (e) => toast({ title: t({ fr: 'Enregistrement impossible', en: 'Unable to record attendance', ar: 'تعذّر تسجيل الحضور' }), description: e.message, tone: 'error' }),
                  })
                }
              >
                {t({ fr: 'Enregistrer la présence (sans QR)', en: 'Record attendance (without QR)', ar: 'تسجيل الحضور (دون رمز QR)' })}
              </Button>
            )}
          </Panel>
          <Panel title={t({ fr: 'Sécurité du QR code', en: 'QR code security', ar: 'أمان رمز QR' })}>
            <ul className="space-y-2 text-xs text-ink-2">
              <li className="flex gap-2">
                <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-success-600" />
                {t({
                  fr: 'Le code contient un identifiant opaque signé par le serveur, sans donnée personnelle.',
                  en: 'The code contains an opaque identifier signed by the server, with no personal data.',
                  ar: 'يحتوي الرمز على معرّف غير قابل للقراءة موقّع من الخادم، دون أي بيانات شخصية.',
                })}
              </li>
              <li className="flex gap-2">
                <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-success-600" />
                {t({
                  fr: 'Il devient invalide si la réservation est annulée, refusée ou si le code est révoqué.',
                  en: 'It becomes invalid if the booking is cancelled or refused, or if the code is revoked.',
                  ar: 'يصبح غير صالح إذا أُلغي الحجز أو رُفض أو إذا أُبطل الرمز.',
                })}
              </li>
            </ul>
            {confirmation.data.canRevoke && (
              <Button
                variant="ghost"
                className="mt-3"
                icon={<RefreshCw className="size-4" />}
                loading={actions.revoke.isPending}
                onClick={() =>
                  actions.revoke.mutate(t({ fr: 'Régénéré par l’utilisateur', en: 'Regenerated by the user', ar: 'أُعيد إنشاؤه من طرف المستخدم' }), {
                    onSuccess: () =>
                      toast({
                        title: t({ fr: 'Nouveau QR code généré', en: 'New QR code generated', ar: 'تم إنشاء رمز QR جديد' }),
                        description: t({ fr: 'L’ancien code ne fonctionne plus.', en: 'The old code no longer works.', ar: 'الرمز القديم لم يعد يعمل.' }),
                        tone: 'success',
                      }),
                  })
                }
              >
                {t({ fr: 'Révoquer et régénérer', en: 'Revoke and regenerate', ar: 'إبطال وإعادة الإنشاء' })}
              </Button>
            )}
          </Panel>
          <div className="flex gap-2">
            <ButtonLink href={`/bookings/${b.id}`} size="sm">
              {t({ fr: 'Détail de la réservation', en: 'Booking details', ar: 'تفاصيل الحجز' })}
            </ButtonLink>
            {series && (
              <Link href={`/bookings/series/${series.id}`} className="self-center text-xs font-medium text-brand-700 hover:underline dark:text-brand-300">
                {t({ fr: 'Voir la série', en: 'View the series', ar: 'عرض السلسلة' })}
              </Link>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
