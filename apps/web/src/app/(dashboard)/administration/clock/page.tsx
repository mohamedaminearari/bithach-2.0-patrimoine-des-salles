'use client';

import { useState } from 'react';
import { CalendarClock, FastForward, RotateCcw, ShieldCheck } from 'lucide-react';
import { can } from '@/features/auth/permissions';
import { useClock, useClockActions, useCreateDerogation, useDerogations, useRuleSettings, useUniversityCalendar } from '@/features/v2/api';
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
import { m } from '@/lib/i18n';
import { formatDate } from '@/lib/utils';

/**
 * University calendar (RG-04), numeric rules set by the rectorate, N2 derogations and the demo
 * clock that triggers the 48 h reminders and the maintenance escalations (CDC §7 « Horloge »).
 */
export default function CalendarAndClockPage() {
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

  return (
    <>
      <PageHeader
        title="Calendrier, règles et horloge"
        description="Calendrier universitaire du rectorat (commun avec R2), valeurs chiffrées des règles et horloge de démonstration."
      />
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Horloge de l'application" description="Elle pilote les relances à 48 h et les escalades de maintenance. Les contrôles de réservation utilisent l'heure réelle.">
          {clock.data ? (
            <div className="flex flex-col gap-3">
              <DescriptionList
                items={[
                  { label: 'Heure de l’application', value: formatDate(clock.data.now, 'EEE d MMM yyyy, HH:mm') },
                  { label: 'Heure réelle', value: formatDate(clock.data.realNow, 'EEE d MMM yyyy, HH:mm') },
                  { label: 'Avance', value: <Badge tone={clock.data.offsetSeconds ? 'warning' : 'neutral'}>{Math.round(clock.data.offsetSeconds / 3600)} h</Badge> },
                ]}
              />
              {can.driveClock(user) && clock.data.enabled ? (
                <div className="flex flex-wrap items-end gap-2">
                  <Field label="Avancer de (heures)" className="w-40">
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
                          title: 'Horloge avancée',
                          description: `${r.jobs?.escalations ?? 0} escalade(s), ${r.jobs?.bookingReminders ?? 0} relance(s), ${r.jobs?.emailsSent ?? 0} e-mail(s) envoyé(s).`,
                          tone: 'success',
                        });
                      } catch (err) {
                        toast({ title: 'Impossible d’avancer l’horloge', description: errorMessage(err), tone: 'error' });
                      }
                    }}
                  >
                    Avancer l&apos;horloge
                  </Button>
                  <Button icon={<RotateCcw className="size-4" />} loading={reset.isPending} onClick={() => reset.mutate()}>
                    Réinitialiser
                  </Button>
                </div>
              ) : (
                !clock.data.enabled && <Alert tone="info" title="Horloge de démonstration désactivée sur cet environnement" />
              )}
            </div>
          ) : (
            <LoadingBlock />
          )}
        </Panel>

        <Panel title="Règles chiffrées (réglables par le rectorat)">
          {rules.data ? (
            <DescriptionList
              items={[
                { label: 'RG-05 — Horaires par défaut', value: `${rules.data.openingHoursDefault.weekdays.map((w) => m.weekdays[w].slice(0, 3)).join(', ')} · ${rules.data.openingHoursDefault.open}–${rules.data.openingHoursDefault.close}` },
                { label: 'RG-07 — Capacité en examen par défaut', value: `${Math.round(rules.data.examCapacityRatio * 100)} % de la capacité nominale` },
                { label: 'RG-10 — Délais', value: `≥ ${rules.data.bookingMinNoticeHours} h, ≤ ${rules.data.bookingMaxAdvanceDays} jours (hors EDT et R6) · relance à ${rules.data.approvalReminderHours} h` },
                { label: 'RG-12 — Délais d’intervention', value: `urgent ${rules.data.maintenanceDeadlineHours.urgent} h · important ${rules.data.maintenanceDeadlineHours.important} h · normal ${rules.data.maintenanceDeadlineHours.normal} h` },
                { label: 'RG-13 — Panne récurrente', value: `${rules.data.recurrence.count} pannes en ${rules.data.recurrence.windowDays} jours` },
              ]}
            />
          ) : (
            <LoadingBlock />
          )}
        </Panel>
      </div>

      <Panel className="mt-4" flush title="Calendrier universitaire (RG-04)" description="Jours fériés et vacances : réservation refusée sauf dérogation du doyen / SG ; les séries R2 les sautent.">
        {calendar.data ? (
          <Table>
            <THead>
              <TR>
                <TH>Période</TH>
                <TH>Type</TH>
                <TH>Du</TH>
                <TH>Au</TH>
              </TR>
            </THead>
            <tbody>
              {calendar.data.semesters.map((s) => (
                <TR key={s.id}>
                  <TD className="font-medium">{s.label}</TD>
                  <TD><Badge tone="brand">Semestre</Badge></TD>
                  <TD>{formatDate(s.startsOn, 'd MMM yyyy')}</TD>
                  <TD>{formatDate(s.endsOn, 'd MMM yyyy')}</TD>
                </TR>
              ))}
              {calendar.data.periods.map((p) => (
                <TR key={p.id}>
                  <TD>{p.label}</TD>
                  <TD>
                    <Badge tone={p.kind === 'holiday' ? 'danger' : p.kind === 'vacation' ? 'warning' : p.kind === 'exam_period' ? 'violet' : 'neutral'}>{m.calendarKind[p.kind]}</Badge>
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

      <Panel className="mt-4" title="Dérogations accordées (N2 / N3)">
        {(user.role === 'faculty_head' || user.role === 'rectorate') && (
          <form
            className="mb-4 flex flex-wrap items-end gap-2"
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await createDerogation.mutateAsync(derogation);
                toast({ title: 'Dérogation accordée', description: 'Tracée dans le journal (RG-16).', tone: 'success' });
                setDerogation({ onDate: '', reason: '' });
              } catch (err) {
                toast({ title: 'Dérogation refusée', description: errorMessage(err), tone: 'error' });
              }
            }}
          >
            <Field label="Date fermée" className="w-56">
              {(p) => (
                <Select {...p} required value={derogation.onDate} onChange={(e) => setDerogation({ ...derogation, onDate: e.target.value })}>
                  <option value="">— Choisir —</option>
                  {closedDates.flatMap((d) => {
                    const days: string[] = [];
                    for (let t = new Date(`${d.startsOn}T12:00:00Z`); t <= new Date(`${d.endsOn}T12:00:00Z`); t.setUTCDate(t.getUTCDate() + 1)) days.push(t.toISOString().slice(0, 10));
                    return days.map((day) => (
                      <option key={`${d.id}-${day}`} value={day}>
                        {formatDate(day, 'EEE d MMM yyyy')} — {d.label}
                      </option>
                    ));
                  })}
                </Select>
              )}
            </Field>
            <Field label="Motif" className="min-w-64 flex-1">
              {(p) => <Input {...p} required minLength={3} value={derogation.reason} onChange={(e) => setDerogation({ ...derogation, reason: e.target.value })} />}
            </Field>
            <Button type="submit" variant="primary" icon={<ShieldCheck className="size-4" />} loading={createDerogation.isPending}>
              Accorder pour ma faculté
            </Button>
          </form>
        )}
        {derogations.data?.length ? (
          <ul className="flex flex-col gap-1.5 text-sm">
            {derogations.data.map((d) => (
              <li key={d.id} className="flex items-center gap-2">
                <CalendarClock className="size-4 text-muted" aria-hidden />
                {formatDate(d.onDate, 'EEE d MMM yyyy')} {d.roomCode ? `· ${d.roomCode}` : '· toute la faculté'} — {d.reason}
                {d.grantedBy && <span className="text-xs text-muted">({d.grantedBy})</span>}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">Aucune dérogation.</p>
        )}
      </Panel>
    </>
  );
}
