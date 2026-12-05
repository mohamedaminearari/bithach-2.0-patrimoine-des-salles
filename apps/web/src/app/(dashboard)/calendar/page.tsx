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
        description={t({
          fr: 'Occupation des salles par jour, semaine ou mois. Les changements apparaissent instantanément sur tous les écrans connectés.',
          en: 'Room occupancy by day, week or month. Changes appear instantly on every connected screen.',
          ar: 'إشغال القاعات حسب اليوم أو الأسبوع أو الشهر. تظهر التغييرات فورًا على جميع الشاشات المتصلة.',
        })}
      />
      <OccupancyCalendar />
    </>
  );
}
