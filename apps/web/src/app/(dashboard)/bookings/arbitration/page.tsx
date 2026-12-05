'use client';

import Link from 'next/link';
import { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { ArrowDown, Gavel, Scale } from 'lucide-react';
import type { Arbitration, ArbitrationDecision, Booking } from '@r13/shared';
import { useArbitrate, useArbitrations } from '@/features/bookings/api';
import { can } from '@/features/auth/permissions';
import { useI18n } from '@/providers/i18n-provider';
import { RequireRole } from '@/components/layout/require-role';
import { Badge, BookingStatusBadge, BookingTypeTag } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Textarea } from '@/components/ui/input';
import { Segmented } from '@/components/ui/misc';
import { PageHeader } from '@/components/ui/page-header';
import { LoadingBlock } from '@/components/ui/spinner';
import { Alert, EmptyState, errorMessage, ErrorState } from '@/components/ui/states';
import { useToast } from '@/components/ui/toast';
import { cn, formatDateTime, formatSlot, fullName } from '@/lib/utils';

function BookingSide({ booking, label, highlight }: { booking: Booking; label: string; highlight?: boolean }) {
  const { m, t } = useI18n();
  return (
    <div className={cn('rounded-lg border p-3', highlight ? 'border-warning-600/30 bg-warning-50/50' : 'border-line bg-surface')}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium uppercase tracking-wide text-muted">{label}</span>
        <Badge tone={highlight ? 'warning' : 'neutral'}>
          {t({ fr: 'Priorité', en: 'Priority', ar: 'الأولوية' })} <span dir="ltr">{booking.priority}</span>
        </Badge>
      </div>
      <Link href={`/bookings/${booking.id}`} className="mt-1.5 block text-sm font-semibold text-ink hover:text-brand-700">
        {booking.title}
      </Link>
      <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted">
        <BookingTypeTag type={booking.bookingType} />
        <span>· {booking.headcount} {m.common.people}</span>
        <BookingStatusBadge status={booking.status} short />
      </div>
      <p className="mt-1.5 text-xs text-ink-2">
        {fullName(booking.requester)} · {m.roles[booking.requester.role]}
      </p>
      <p className="text-xs text-muted" dir="ltr">{formatSlot(booking.startsAt, booking.endsAt)}</p>
    </div>
  );
}

function ArbitrationCard({ arbitration, focused }: { arbitration: Arbitration; focused: boolean }) {
  const { m, t } = useI18n();
  const arbitrate = useArbitrate();
  const toast = useToast();
  const [decision, setDecision] = useState<ArbitrationDecision>('favor_incoming');
  const [relocate, setRelocate] = useState(true);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const a = arbitration;

  async function submit() {
    setError(null);
    try {
      await arbitrate.mutateAsync({ bookingId: a.incoming.id, decision, note: note.trim(), relocateDisplaced: relocate });
      toast({
        title: t({ fr: 'Arbitrage rendu', en: 'Arbitration decided', ar: 'صدر قرار التحكيم' }),
        description: t({ fr: 'Les personnes concernées ont été notifiées.', en: 'The people concerned have been notified.', ar: 'تم إبلاغ المعنيين.' }),
        tone: 'success',
      });
    } catch (err) {
      setError(errorMessage(err, m));
    }
  }

  return (
    <article
      id={a.id}
      className={cn('rounded-lg border bg-surface shadow-xs', focused ? 'border-warning-600/50 ring-3 ring-warning-50' : 'border-line')}
    >
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
        <div className="flex items-center gap-2">
          <Scale className="size-4 text-warning-600" />
          <h2 className="text-sm font-semibold text-ink">
            <span dir="ltr">{a.room.code}</span> <span className="font-normal text-muted">· {a.room.buildingName}</span>
          </h2>
        </div>
        <span className="text-xs text-muted">
          {t({ fr: 'Ouvert {date}', en: 'Opened {date}', ar: 'فُتح في {date}' }, { date: formatDateTime(a.createdAt) })}
        </span>
      </header>
      <div className="grid gap-4 p-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-2">
          <BookingSide booking={a.incoming} label={t({ fr: 'Demande prioritaire', en: 'Priority request', ar: 'طلب ذو أولوية' })} highlight />
          <div className="flex justify-center text-faint">
            <ArrowDown className="size-4" />
            <span className="ms-1 text-[11px]">{t({ fr: 'chevauche', en: 'overlaps', ar: 'يتقاطع مع' })}</span>
          </div>
          {a.conflicts.map((c) => (
            <BookingSide key={c.id} booking={c} label={t({ fr: 'Réservation en place', en: 'Existing booking', ar: 'حجز قائم' })} />
          ))}
          <p className="pt-1 text-xs text-muted">{a.reason}</p>
        </div>

        {a.status === 'pending' ? (
          a.canResolve ? (
            <div className="space-y-3 rounded-lg border border-line bg-subtle/40 p-3">
              <p className="text-[13px] font-medium text-ink">{t({ fr: 'Décision', en: 'Decision', ar: 'القرار' })}</p>
              <div className="space-y-2" role="radiogroup">
                {(
                  [
                    [
                      'favor_incoming',
                      t({ fr: 'Accorder la priorité', en: 'Grant priority', ar: 'منح الأولوية' }),
                      t({ fr: '« {title} » est confirmée.', en: '“{title}” is confirmed.', ar: '«{title}» مؤكد.' }, { title: a.incoming.title }),
                    ],
                    [
                      'keep_existing',
                      t({ fr: 'Maintenir l’existant', en: 'Keep the existing booking', ar: 'الإبقاء على الحجز القائم' }),
                      t({ fr: 'La demande prioritaire est refusée.', en: 'The priority request is refused.', ar: 'يُرفض الطلب ذو الأولوية.' }),
                    ],
                  ] as const
                ).map(([value, title, text]) => (
                  <label
                    key={value}
                    className={cn(
                      'flex cursor-pointer gap-2.5 rounded-md border p-2.5',
                      decision === value ? 'border-brand-500 bg-surface' : 'border-line bg-surface/60',
                    )}
                  >
                    <input type="radio" name={`d-${a.id}`} checked={decision === value} onChange={() => setDecision(value)} className="mt-0.5 accent-brand-600" />
                    <span>
                      <span className="block text-[13px] font-medium text-ink">{title}</span>
                      <span className="block text-xs text-muted">{text}</span>
                    </span>
                  </label>
                ))}
              </div>
              {decision === 'favor_incoming' && (
                <Checkbox
                  checked={relocate}
                  onChange={setRelocate}
                  label={t({ fr: 'Reloger automatiquement les réservations déplacées', en: 'Automatically relocate displaced bookings', ar: 'نقل الحجوزات المُزاحة تلقائيًا' })}
                  description={t({ fr: 'Vers une salle équivalente libre ; sinon elles sont annulées avec des alternatives.', en: 'To a free equivalent room; otherwise they are cancelled with alternatives.', ar: 'إلى قاعة مكافئة متاحة؛ وإلا تُلغى مع اقتراح بدائل.' })}
                />
              )}
              <Field label={t({ fr: 'Motivation (communiquée aux intéressés)', en: 'Reason (shared with those concerned)', ar: 'التعليل (يُبلَّغ للمعنيين)' })} required>
                {(p) => (
                  <Textarea
                    {...p}
                    rows={3}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder={t({ fr: 'ex. Calendrier des examens arrêté par le conseil de faculté', en: 'e.g. Exam schedule set by the faculty council', ar: 'مثال: رزنامة الامتحانات المقررة من مجلس الكلية' })}
                  />
                )}
              </Field>
              {error && <Alert tone="danger">{error}</Alert>}
              <Button variant="primary" className="w-full" icon={<Gavel className="size-4" />} loading={arbitrate.isPending} disabled={note.trim().length < 3} onClick={submit}>
                {t({ fr: 'Rendre l’arbitrage', en: 'Deliver the ruling', ar: 'إصدار قرار التحكيم' })}
              </Button>
            </div>
          ) : (
            <Alert tone="info">{t({ fr: 'Ce conflit relève d’un autre arbitre (inter-départements : doyen ou rectorat).', en: 'This conflict falls to another arbitrator (between departments: dean or rectorate).', ar: 'هذا التعارض من اختصاص محكّم آخر (بين الأقسام: العميد أو الأمانة العامة).' })}</Alert>
          )
        ) : (
          <div className="space-y-2 rounded-lg border border-line bg-subtle/40 p-3 text-sm">
            <Badge tone={a.decision === 'favor_incoming' ? 'warning' : 'neutral'}>
              {a.decision === 'favor_incoming'
                ? t({ fr: 'Priorité accordée', en: 'Priority granted', ar: 'مُنحت الأولوية' })
                : a.decision === 'keep_existing'
                  ? t({ fr: 'Existant maintenu', en: 'Existing booking kept', ar: 'أُبقي على الحجز القائم' })
                  : t({ fr: 'Clos', en: 'Closed', ar: 'مغلق' })}
            </Badge>
            {a.resolutionNote && <p className="text-ink-2">{a.resolutionNote}</p>}
            <p className="text-xs text-muted">
              {a.resolvedBy ? fullName(a.resolvedBy) : t({ fr: 'Résolu automatiquement', en: 'Resolved automatically', ar: 'حُلّ تلقائيًا' })} {a.resolvedAt && `· ${formatDateTime(a.resolvedAt)}`}
            </p>
          </div>
        )}
      </div>
    </article>
  );
}

function ArbitrationQueue() {
  const { t } = useI18n();
  const params = useSearchParams();
  const focus = params.get('focus');
  const [status, setStatus] = useState<'pending' | 'resolved'>('pending');
  const list = useArbitrations(status);
  useEffect(() => {
    if (focus && list.data) document.getElementById(focus)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [focus, list.data]);

  return (
    <>
      <div className="mb-4">
        <Segmented
          value={status}
          onChange={setStatus}
          options={[
            { value: 'pending', label: t({ fr: 'En attente', en: 'Pending', ar: 'قيد الانتظار' }), count: status === 'pending' ? list.data?.length : undefined },
            { value: 'resolved', label: t({ fr: 'Rendus', en: 'Decided', ar: 'الصادرة' }) },
          ]}
        />
      </div>
      {list.error ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : list.isLoading ? (
        <LoadingBlock />
      ) : !list.data?.length ? (
        <div className="rounded-lg border border-line bg-surface">
          <EmptyState
            icon={<Scale className="size-5" />}
            title={status === 'pending' ? t({ fr: 'Aucun conflit à arbitrer', en: 'No conflict to arbitrate', ar: 'لا يوجد تعارض للتحكيم' }) : t({ fr: 'Aucun arbitrage rendu', en: 'No arbitration decided', ar: 'لا توجد قرارات تحكيم' })}
            description={t({
              fr: 'Lorsqu’une demande plus prioritaire chevauche une réservation existante, elle apparaît ici.',
              en: 'When a higher-priority request overlaps an existing booking, it appears here.',
              ar: 'عندما يتقاطع طلب أعلى أولوية مع حجز قائم، يظهر هنا.',
            })}
          />
        </div>
      ) : (
        <div className="space-y-4">
          {list.data.map((a) => (
            <ArbitrationCard key={a.id} arbitration={a} focused={a.id === focus} />
          ))}
        </div>
      )}
    </>
  );
}

export default function ArbitrationPage() {
  const { t } = useI18n();
  return (
    <RequireRole allow={can.arbitrate}>
      <PageHeader
        title={t({ fr: 'Arbitrages de priorité', en: 'Priority arbitrations', ar: 'تحكيمات الأولوية' })}
        description={t({
          fr: 'Une demande plus prioritaire n’écrase jamais une réservation existante : la décision vous revient et est tracée dans le journal d’audit.',
          en: 'A higher-priority request never overrides an existing booking: the decision is yours and is recorded in the audit log.',
          ar: 'لا يلغي الطلب ذو الأولوية العليا حجزًا قائمًا: القرار يعود إليك ويُدوَّن في سجل التدقيق.',
        })}
      />
      <Suspense fallback={<LoadingBlock />}>
        <ArbitrationQueue />
      </Suspense>
    </RequireRole>
  );
}
