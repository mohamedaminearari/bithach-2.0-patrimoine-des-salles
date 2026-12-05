'use client';

import { OccupancyCalendar } from '@/components/calendar/occupancy-calendar';
import { PageHeader } from '@/components/ui/page-header';
import { useI18n } from '@/providers/i18n-provider';

export default function CalendarPage() {
  const { m, t } = useI18n();
  return (
    <>
      <PageHeader
        title={m.nav.calendar}
        description={t({ fr: 'Occupation en temps réel, par jour, semaine ou mois.', en: 'Live occupancy by day, week or month.', ar: 'الإشغال مباشرة، يوميًا أو أسبوعيًا أو شهريًا.' })}
      />
      <OccupancyCalendar />
    </>
  );
}
