'use client';

import { OccupancyCalendar } from '@/components/calendar/occupancy-calendar';
import { PageHeader } from '@/components/ui/page-header';

export default function CalendarPage() {
  return (
    <>
      <PageHeader
        title="Calendrier d’occupation"
        description="Occupation des salles par jour, semaine ou mois. Les changements apparaissent instantanément sur tous les écrans connectés."
      />
      <OccupancyCalendar />
    </>
  );
}
