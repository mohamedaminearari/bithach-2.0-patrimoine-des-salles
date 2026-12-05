'use client';

import { useState } from 'react';
import { CalendarClock, FastForward, RotateCcw, ShieldCheck } from 'lucide-react';
import { can } from '@/features/auth/permissions';
import { useClock, useClockActions, useCreateDerogation, useDerogations, useRuleSettings, useUniversityCalendar } from '@/features/v2/api';
import { useI18n } from '@/providers/i18n-provider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Field, Input, Select } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { DescriptionList, Panel } from '@/components/ui/panel';
import { LoadingBlock } from '@/components/ui/spinner';
import { Alert, errorMessage } from '@/components/ui/states';
import { Table, TD, TH, THead, TR } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { useCurrentUser } from '@/providers/auth-provider';
import { formatDate } from '@/lib/utils';

/**
 * University calendar (RG-04), numeric rules set by the rectorate, N2 derogations and the demo
 * clock that triggers the 48 h reminders and the maintenance escalations (CDC §7 « Horloge »).
 */
export default function CalendarAndClockPage() {
  const { m, t } = useI18n();
  const user = useCurrentUser();
  const toast = useToast();
  const calendar = useUniversityCalendar();
  const rules = useRuleSettings();
  const clock = useClock();
  const { advance, reset } = useClockActions();
  const derogations = useDerogations();
  const createDerogation = useCreateDerogation();
  const [hours, setHours] = useState('50');
  const [derogation, setDerogation] = useState({ onDate: '', reason: '' });
  const closedDates = (calendar.data?.periods ?? []).filter((p) => p.kind === 'holiday' || p.kind === 'vacation');
  const unitHour = t({ fr: 'h', en: 'h', ar: 'س' });

  return (
    <>
      <PageHeader
        title={t({ fr: 'Calendrier, règles et horloge', en: 'Calendar, rules and clock', ar: 'التقويم والقواعد والساعة' })}
        description={t({
          fr: 'Calendrier universitaire du rectorat (commun avec R2), valeurs chiffrées des règles et horloge de démonstration.',
          en: 'Rectorate university calendar (shared with R2), numeric rule values and the demonstration clock.',
          ar: 'التقويم الجامعي للرئاسة الجامعية (مشترك مع R2)، والقيم الرقمية للقواعد، وساعة العرض التجريبي.',
        })}
      />
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel
          title={t({ fr: "Horloge de l'application", en: 'Application clock', ar: 'ساعة التطبيق' })}
          description={t({
            fr: 'Elle pilote les relances à 48 h et les escalades de maintenance. Les contrôles de réservation utilisent l’heure réelle.',
            en: 'It drives the 48-hour reminders and maintenance escalations. Booking checks use the real time.',
            ar: 'تشغّل التذكيرات بعد 48 ساعة وتصعيد الصيانة. تستخدم عمليات التحقق من الحجز الوقت الفعلي.',
          })}
        >
          {clock.data ? (
            <div className="flex flex-col gap-3">
              <DescriptionList
                items={[
                  { label: t({ fr: 'Heure de l’application', en: 'Application time', ar: 'وقت التطبيق' }), value: formatDate(clock.data.now, 'EEE d MMM yyyy, HH:mm') },
                  { label: t({ fr: 'Heure réelle', en: 'Real time', ar: 'الوقت الفعلي' }), value: formatDate(clock.data.realNow, 'EEE d MMM yyyy, HH:mm') },
                  {
                    label: t({ fr: 'Avance', en: 'Offset', ar: 'الفارق' }),
                    value: (
                      <Badge tone={clock.data.offsetSeconds ? 'warning' : 'neutral'}>
                        <span dir="ltr">{Math.round(clock.data.offsetSeconds / 3600)} {unitHour}</span>
                      </Badge>
                    ),
                  },
                ]}
              />
              {can.driveClock(user) && clock.data.enabled ? (
                <div className="flex flex-wrap items-end gap-2">
                  <Field label={t({ fr: 'Avancer de (heures)', en: 'Advance by (hours)', ar: 'التقديم بـ (ساعات)' })} className="w-40">
                    {(p) => <Input {...p} type="number" min={1} max={1440} value={hours} onChange={(e) => setHours(e.target.value)} />}
                  </Field>
                  <Button
                    variant="primary"
                    icon={<FastForward className="size-4" />}
                    loading={advance.isPending}
                    onClick={async () => {
                      try {
                        const r = await advance.mutateAsync(Number(hours));
                        toast({
                          title: t({ fr: 'Horloge avancée', en: 'Clock advanced', ar: 'تم تقديم الساعة' }),
                          description: t({
                            fr: `${r.jobs?.escalations ?? 0} escalade(s), ${r.jobs?.bookingReminders ?? 0} relance(s), ${r.jobs?.emailsSent ?? 0} e-mail(s) envoyé(s).`,
                            en: `${r.jobs?.escalations ?? 0} escalation(s), ${r.jobs?.bookingReminders ?? 0} reminder(s), ${r.jobs?.emailsSent ?? 0} email(s) sent.`,
                            ar: `${r.jobs?.escalations ?? 0} تصعيد، ${r.jobs?.bookingReminders ?? 0} تذكير، ${r.jobs?.emailsSent ?? 0} بريد إلكتروني مرسل.`,
                          }),
                          tone: 'success',
                        });
                      } catch (err) {
                        toast({
                          title: t({ fr: 'Impossible d’avancer l’horloge', en: 'Unable to advance the clock', ar: 'تعذّر تقديم الساعة' }),
                          description: errorMessage(err, m),
                          tone: 'error',
                        });
                      }
                    }}
                  >
                    {t({ fr: "Avancer l'horloge", en: 'Advance clock', ar: 'تقديم الساعة' })}
                  </Button>
                  <Button icon={<RotateCcw className="size-4" />} loading={reset.isPending} onClick={() => reset.mutate()}>
                    {t({ fr: 'Réinitialiser', en: 'Reset', ar: 'إعادة الضبط' })}
                  </Button>
                </div>
              ) : (
                !clock.data.enabled && (
                  <Alert
                    tone="info"
                    title={t({
                      fr: 'Horloge de démonstration désactivée sur cet environnement',
                      en: 'Demonstration clock disabled in this environment',
                      ar: 'ساعة العرض التجريبي معطّلة في هذه البيئة',
                    })}
                  />
                )
              )}
            </div>
          ) : (
            <LoadingBlock />
          )}
        </Panel>

        <Panel title={t({ fr: 'Règles chiffrées (réglables par le rectorat)', en: 'Numeric rules (adjustable by the rectorate)', ar: 'القواعد الرقمية (قابلة للضبط من الرئاسة الجامعية)' })}>
          {rules.data ? (
            <DescriptionList
              items={[
                {
                  label: t({ fr: 'RG-05 — Horaires par défaut', en: 'RG-05 — Default opening hours', ar: 'RG-05 — أوقات العمل الافتراضية' }),
                  value: `${rules.data.openingHoursDefault.weekdays.map((w) => m.weekdayShort[w]).join(t({ fr: ', ', en: ', ', ar: '، ' }))} · ${rules.data.openingHoursDefault.open}–${rules.data.openingHoursDefault.close}`,
                },
                {
                  label: t({ fr: 'RG-07 — Capacité en examen par défaut', en: 'RG-07 — Default exam capacity', ar: 'RG-07 — الطاقة الاستيعابية الافتراضية في الامتحانات' }),
                  value: t({
                    fr: `${Math.round(rules.data.examCapacityRatio * 100)} % de la capacité nominale`,
                    en: `${Math.round(rules.data.examCapacityRatio * 100)}% of nominal capacity`,
                    ar: `${Math.round(rules.data.examCapacityRatio * 100)}% من الطاقة الاستيعابية الاسمية`,
                  }),
                },
                {
                  label: t({ fr: 'RG-10 — Délais', en: 'RG-10 — Time limits', ar: 'RG-10 — الآجال' }),
                  value: t({
                    fr: `≥ ${rules.data.bookingMinNoticeHours} h, ≤ ${rules.data.bookingMaxAdvanceDays} jours (hors EDT et R6) · relance à ${rules.data.approvalReminderHours} h`,
                    en: `≥ ${rules.data.bookingMinNoticeHours} h, ≤ ${rules.data.bookingMaxAdvanceDays} days (excluding timetable and R6) · reminder at ${rules.data.approvalReminderHours} h`,
                    ar: `≥ ${rules.data.bookingMinNoticeHours} س، ≤ ${rules.data.bookingMaxAdvanceDays} يومًا (باستثناء الجدول الزمني وR6) · تذكير عند ${rules.data.approvalReminderHours} س`,
                  }),
                },
                {
                  label: t({ fr: 'RG-12 — Délais d’intervention', en: 'RG-12 — Intervention deadlines', ar: 'RG-12 — آجال التدخل' }),
                  value: t({
                    fr: `urgent ${rules.data.maintenanceDeadlineHours.urgent} h · important ${rules.data.maintenanceDeadlineHours.important} h · normal ${rules.data.maintenanceDeadlineHours.normal} h`,
                    en: `urgent ${rules.data.maintenanceDeadlineHours.urgent} h · important ${rules.data.maintenanceDeadlineHours.important} h · normal ${rules.data.maintenanceDeadlineHours.normal} h`,
                    ar: `عاجل ${rules.data.maintenanceDeadlineHours.urgent} س · مهم ${rules.data.maintenanceDeadlineHours.important} س · عادي ${rules.data.maintenanceDeadlineHours.normal} س`,
                  }),
                },
                {
                  label: t({ fr: 'RG-13 — Panne récurrente', en: 'RG-13 — Recurring fault', ar: 'RG-13 — عطل متكرر' }),
                  value: t({
                    fr: `${rules.data.recurrence.count} pannes en ${rules.data.recurrence.windowDays} jours`,
                    en: `${rules.data.recurrence.count} faults in ${rules.data.recurrence.windowDays} days`,
                    ar: `${rules.data.recurrence.count} أعطال خلال ${rules.data.recurrence.windowDays} يومًا`,
                  }),
                },
              ]}
            />
          ) : (
            <LoadingBlock />
          )}
        </Panel>
      </div>

      <Panel
        className="mt-4"
        flush
        title={t({ fr: 'Calendrier universitaire (RG-04)', en: 'University calendar (RG-04)', ar: 'التقويم الجامعي (RG-04)' })}
        description={t({
          fr: 'Jours fériés et vacances : réservation refusée sauf dérogation du doyen / SG ; les séries R2 les sautent.',
          en: 'Public holidays and vacations: booking refused unless granted a derogation by the dean / secretary-general; R2 series skip them.',
          ar: 'العطل الرسمية والعطل الجامعية: يُرفض الحجز ما لم يمنح العميد / الأمين العام استثناءً؛ تتجاوزها سلاسل R2.',
        })}
      >
        {calendar.data ? (
          <Table>
            <THead>
              <TR>
                <TH>{t({ fr: 'Période', en: 'Period', ar: 'الفترة' })}</TH>
                <TH>{t({ fr: 'Type', en: 'Type', ar: 'النوع' })}</TH>
                <TH>{t({ fr: 'Du', en: 'From', ar: 'من' })}</TH>
                <TH>{t({ fr: 'Au', en: 'To', ar: 'إلى' })}</TH>
              </TR>
            </THead>
            <tbody>
              {calendar.data.semesters.map((s) => (
                <TR key={s.id}>
                  <TD className="font-medium">{s.label}</TD>
                  <TD><Badge tone="brand">{t({ fr: 'Semestre', en: 'Semester', ar: 'السداسي' })}</Badge></TD>
                  <TD>{formatDate(s.startsOn, 'd MMM yyyy')}</TD>
                  <TD>{formatDate(s.endsOn, 'd MMM yyyy')}</TD>
                </TR>
              ))}
              {calendar.data.periods.map((p) => (
                <TR key={p.id}>
                  <TD>{p.label}</TD>
                  <TD>
                    <Badge tone={p.kind === 'holiday' ? 'danger' : p.kind === 'vacation' ? 'warning' : p.kind === 'exam_period' ? 'brand' : 'neutral'}>{m.calendarKind[p.kind]}</Badge>
                  </TD>
                  <TD>{formatDate(p.startsOn, 'd MMM yyyy')}</TD>
                  <TD>{formatDate(p.endsOn, 'd MMM yyyy')}</TD>
                </TR>
              ))}
            </tbody>
          </Table>
        ) : (
          <LoadingBlock />
        )}
      </Panel>

      <Panel className="mt-4" title={t({ fr: 'Dérogations accordées (N2 / N3)', en: 'Derogations granted (N2 / N3)', ar: 'الاستثناءات الممنوحة (N2 / N3)' })}>
        {(user.role === 'faculty_head' || user.role === 'rectorate') && (
          <form
            className="mb-4 flex flex-wrap items-end gap-2"
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await createDerogation.mutateAsync(derogation);
                toast({
                  title: t({ fr: 'Dérogation accordée', en: 'Derogation granted', ar: 'تم منح الاستثناء' }),
                  description: t({ fr: 'Tracée dans le journal (RG-16).', en: 'Recorded in the log (RG-16).', ar: 'مسجّل في السجل (RG-16).' }),
                  tone: 'success',
                });
                setDerogation({ onDate: '', reason: '' });
              } catch (err) {
                toast({
                  title: t({ fr: 'Dérogation refusée', en: 'Derogation refused', ar: 'تم رفض الاستثناء' }),
                  description: errorMessage(err, m),
                  tone: 'error',
                });
              }
            }}
          >
            <Field label={t({ fr: 'Date fermée', en: 'Closed date', ar: 'تاريخ مغلق' })} className="w-56">
              {(p) => (
                <Select {...p} required value={derogation.onDate} onChange={(e) => setDerogation({ ...derogation, onDate: e.target.value })}>
                  <option value="">{t({ fr: '— Choisir —', en: '— Choose —', ar: '— اختر —' })}</option>
                  {closedDates.flatMap((d) => {
                    const days: string[] = [];
                    for (let cursor = new Date(`${d.startsOn}T12:00:00Z`); cursor <= new Date(`${d.endsOn}T12:00:00Z`); cursor.setUTCDate(cursor.getUTCDate() + 1)) days.push(cursor.toISOString().slice(0, 10));
                    return days.map((day) => (
                      <option key={`${d.id}-${day}`} value={day}>
                        {formatDate(day, 'EEE d MMM yyyy')} — {d.label}
                      </option>
                    ));
                  })}
                </Select>
              )}
            </Field>
            <Field label={t({ fr: 'Motif', en: 'Reason', ar: 'السبب' })} className="min-w-64 flex-1">
              {(p) => <Input {...p} required minLength={3} value={derogation.reason} onChange={(e) => setDerogation({ ...derogation, reason: e.target.value })} />}
            </Field>
            <Button type="submit" variant="primary" icon={<ShieldCheck className="size-4" />} loading={createDerogation.isPending}>
              {t({ fr: 'Accorder pour ma faculté', en: 'Grant for my faculty', ar: 'منح لكلّيتي' })}
            </Button>
          </form>
        )}
        {derogations.data?.length ? (
          <ul className="flex flex-col gap-1.5 text-sm">
            {derogations.data.map((d) => (
              <li key={d.id} className="flex items-center gap-2">
                <CalendarClock className="size-4 text-muted" aria-hidden />
                {formatDate(d.onDate, 'EEE d MMM yyyy')} {d.roomCode ? `· ${d.roomCode}` : t({ fr: '· toute la faculté', en: '· whole faculty', ar: '· كل الكلية' })} — {d.reason}
                {d.grantedBy && <span className="text-xs text-muted">({d.grantedBy})</span>}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">{t({ fr: 'Aucune dérogation.', en: 'No derogations.', ar: 'لا توجد استثناءات.' })}</p>
        )}
      </Panel>
    </>
  );
}
