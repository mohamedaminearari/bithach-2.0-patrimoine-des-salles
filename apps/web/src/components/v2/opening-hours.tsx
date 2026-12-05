'use client';

import { useEffect, useState } from 'react';
import { Clock, RotateCcw } from 'lucide-react';
import { useOpeningHours, useSetOpeningHours } from '@/features/v2/api';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox, Input } from '@/components/ui/input';
import { Panel } from '@/components/ui/panel';
import { LoadingBlock } from '@/components/ui/spinner';
import { errorMessage } from '@/components/ui/states';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/providers/i18n-provider';

interface DayDraft {
  weekday: number;
  open: boolean;
  from: string;
  to: string;
}

/**
 * RG-05 — opening hours of a building (Sunday–Thursday 07:30–18:30 by default, set by the rectorate).
 * Read by everyone; edited by the registry editors of the building's faculty (checked by the API).
 */
export function OpeningHoursPanel({ buildingId, editable }: { buildingId: string; editable: boolean }) {
  const { m, t } = useI18n();
  const hours = useOpeningHours(buildingId);
  const save = useSetOpeningHours(buildingId);
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<DayDraft[]>([]);

  useEffect(() => {
    if (hours.data) {
      setDraft(hours.data.days.map((d) => ({ weekday: d.weekday, open: !!d.open, from: d.open ?? '07:30', to: d.close ?? '18:30' })));
    }
  }, [hours.data]);

  const submit = async (days: { weekday: number; open: string; close: string }[]) => {
    try {
      await save.mutateAsync({ days });
      toast({
        title: t({ fr: 'Horaires enregistrés', en: 'Opening hours saved', ar: 'تم حفظ أوقات العمل' }),
        description: t({
          fr: 'Les réservations hors de ces horaires sont refusées (RG-05).',
          en: 'Bookings outside these hours are refused (RG-05).',
          ar: 'تُرفض الحجوزات خارج هذه الأوقات (RG-05).',
        }),
        tone: 'success',
      });
      setEditing(false);
    } catch (err) {
      toast({ title: t({ fr: 'Horaires non enregistrés', en: 'Opening hours not saved', ar: 'لم يتم حفظ أوقات العمل' }), description: errorMessage(err), tone: 'error' });
    }
  };

  return (
    <Panel
      title={
        <span className="flex items-center gap-2">
          <Clock className="size-4 text-muted" aria-hidden /> {t({ fr: 'Horaires d’ouverture (RG-05)', en: 'Opening hours (RG-05)', ar: 'أوقات العمل (RG-05)' })}
        </span>
      }
      actions={
        hours.data && (
          <Badge tone={hours.data.usesDefault ? 'neutral' : 'brand'}>
            {hours.data.usesDefault
              ? t({ fr: 'Horaires par défaut', en: 'Default hours', ar: 'الأوقات الافتراضية' })
              : t({ fr: 'Horaires du bâtiment', en: 'Building hours', ar: 'أوقات المبنى' })}
          </Badge>
        )
      }
    >
      {!hours.data ? (
        <LoadingBlock />
      ) : editing ? (
        <form
          className="flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void submit(draft.filter((d) => d.open).map((d) => ({ weekday: d.weekday, open: d.from, close: d.to })));
          }}
        >
          {draft.map((d, i) => (
            <div key={d.weekday} className="flex flex-wrap items-center gap-2">
              <div className="w-32">
                <Checkbox
                  checked={d.open}
                  onChange={(open) => setDraft(draft.map((x, j) => (j === i ? { ...x, open } : x)))}
                  label={m.weekdays[d.weekday]}
                />
              </div>
              <Input
                aria-label={t({ fr: 'Ouverture {day}', en: 'Opening {day}', ar: 'الفتح {day}' }, { day: m.weekdays[d.weekday] })}
                type="time"
                className="w-28"
                disabled={!d.open}
                value={d.from}
                onChange={(e) => setDraft(draft.map((x, j) => (j === i ? { ...x, from: e.target.value } : x)))}
              />
              <span className="inline-block text-xs text-muted rtl:rotate-180" aria-hidden>
                →
              </span>
              <Input
                aria-label={t({ fr: 'Fermeture {day}', en: 'Closing {day}', ar: 'الإغلاق {day}' }, { day: m.weekdays[d.weekday] })}
                type="time"
                className="w-28"
                disabled={!d.open}
                value={d.to}
                onChange={(e) => setDraft(draft.map((x, j) => (j === i ? { ...x, to: e.target.value } : x)))}
              />
            </div>
          ))}
          <div className="mt-2 flex flex-wrap justify-end gap-2">
            <Button type="button" variant="ghost" icon={<RotateCcw className="size-4" />} loading={save.isPending} onClick={() => void submit([])}>
              {t({ fr: 'Revenir aux horaires par défaut', en: 'Restore default hours', ar: 'العودة إلى الأوقات الافتراضية' })}
            </Button>
            <Button type="button" onClick={() => setEditing(false)}>
              {m.common.cancel}
            </Button>
            <Button type="submit" variant="primary" loading={save.isPending}>
              {m.common.save}
            </Button>
          </div>
        </form>
      ) : (
        <>
          <ul className="flex max-w-sm flex-col gap-1 text-sm">
            {hours.data.days.map((d) => (
              <li key={d.weekday} className="flex justify-between gap-2">
                <span className="text-ink-2">{m.weekdays[d.weekday]}</span>
                <span className={d.open ? 'tabular' : 'text-faint'}>{d.open ? `${d.open} – ${d.close}` : m.common.closed}</span>
              </li>
            ))}
          </ul>
          {editable && (
            <div className="mt-3 flex justify-end">
              <Button size="sm" onClick={() => setEditing(true)}>
                {t({ fr: 'Modifier les horaires', en: 'Edit opening hours', ar: 'تعديل أوقات العمل' })}
              </Button>
            </div>
          )}
        </>
      )}
    </Panel>
  );
}
