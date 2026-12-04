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
import { floorLabel, formatDate, formatDateTime, formatTime } from '@/lib/utils';

export default function BookingConfirmationPage() {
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
          { label: 'Mes réservations', href: '/bookings' },
          ...(series ? [{ label: series.title, href: `/bookings/series/${series.id}` }] : []),
          { label: b.room.code, href: `/bookings/${b.id}` },
          { label: 'Confirmation' },
        ]}
        title="Confirmation de réservation"
        meta={
          <>
            <BookingStatusBadge status={b.status} />
            <BookingTypeTag type={b.bookingType} />
          </>
        }
        actions={
          qr && (
            <Button icon={<Printer className="size-4" />} onClick={() => window.print()}>
              Imprimer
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
                  <p className="text-[11px] text-faint">Émis le {formatDateTime(qr.issuedAt)}</p>
                </>
              ) : (
                <div className="flex size-[232px] items-center justify-center rounded-lg border border-dashed border-line-strong bg-subtle p-4 text-center text-sm text-muted">
                  {confirmation.data.qrUnavailableReason}
                </div>
              )}
            </div>
            <div className="min-w-0 flex-1">
              <h2 className="text-lg font-semibold text-ink">{b.title}</h2>
              <p className="mt-0.5 text-sm text-ink-2">
                {formatDate(b.startsAt, 'EEEE d MMMM yyyy')} · {formatTime(b.startsAt)}–{formatTime(b.endsAt)}
              </p>
              <DescriptionList
                className="mt-4"
                items={[
                  { label: 'Salle', value: `${b.room.code} — ${b.room.name}` },
                  { label: 'Bâtiment', value: `${b.room.buildingName} · ${floorLabel(b.room.floor)}` },
                  { label: 'Effectif', value: `${b.headcount} personnes` },
                  { label: 'Référence', value: <span className="font-mono text-xs">{b.id.slice(0, 8).toUpperCase()}</span> },
                ]}
              />
              {qr && (
                <p className="mt-4 rounded-md bg-subtle px-3 py-2 text-xs text-muted">
                  Présentez ce code à l’agent ou au responsable de la salle. L’enregistrement de présence ouvre {CHECKIN_OPENS_BEFORE_MINUTES} minutes avant le début et se ferme à la fin de la séance ; il n’est possible qu’une fois.
                  <span className="mt-1 block break-all text-faint print:hidden">{checkInUrl(qr.checkInPath)}</span>
                </p>
              )}
            </div>
          </div>
        </Panel>

        <div className="space-y-6 print:hidden">
          <Panel title="Présence">
            {checkin ? (
              <Alert tone="success" icon={<CircleCheck className="size-4" />} title="Présence enregistrée">
                {formatDateTime(checkin.checkedInAt)} · {checkin.method === 'qr' ? 'scan du QR code' : 'saisie manuelle'}
                {checkin.checkedInBy && ` par ${checkin.checkedInBy.firstName} ${checkin.checkedInBy.lastName}`}
              </Alert>
            ) : (
              <p className="text-sm text-muted">Aucune présence enregistrée pour cette séance.</p>
            )}
            {confirmation.data.canCheckIn && (
              <Button
                className="mt-3 w-full"
                icon={<UserCheck className="size-4" />}
                loading={actions.manualCheckIn.isPending}
                onClick={() =>
                  actions.manualCheckIn.mutate(undefined, {
                    onSuccess: () => toast({ title: 'Présence enregistrée', tone: 'success' }),
                    onError: (e) => toast({ title: 'Enregistrement impossible', description: e.message, tone: 'error' }),
                  })
                }
              >
                Enregistrer la présence (sans QR)
              </Button>
            )}
          </Panel>
          <Panel title="Sécurité du QR code">
            <ul className="space-y-2 text-xs text-ink-2">
              <li className="flex gap-2">
                <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-success-600" />
                Le code contient un identifiant opaque signé par le serveur, sans donnée personnelle.
              </li>
              <li className="flex gap-2">
                <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-success-600" />
                Il devient invalide si la réservation est annulée, refusée ou si le code est révoqué.
              </li>
            </ul>
            {confirmation.data.canRevoke && (
              <Button
                variant="ghost"
                className="mt-3"
                icon={<RefreshCw className="size-4" />}
                loading={actions.revoke.isPending}
                onClick={() =>
                  actions.revoke.mutate('Régénéré par l’utilisateur', {
                    onSuccess: () => toast({ title: 'Nouveau QR code généré', description: 'L’ancien code ne fonctionne plus.', tone: 'success' }),
                  })
                }
              >
                Révoquer et régénérer
              </Button>
            )}
          </Panel>
          <div className="flex gap-2">
            <ButtonLink href={`/bookings/${b.id}`} size="sm">
              Détail de la réservation
            </ButtonLink>
            {series && (
              <Link href={`/bookings/series/${series.id}`} className="self-center text-xs font-medium text-brand-600 hover:underline">
                Voir la série
              </Link>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
