import type { LucideIcon } from 'lucide-react';
import {
  Bell,
  Boxes,
  CalendarClock,
  CalendarDays,
  Gauge,
  Split,
  CalendarPlus,
  ChartColumn,
  ClipboardCheck,
  ClipboardList,
  Coins,
  DoorOpen,
  FileSignature,
  Landmark,
  Repeat,
  ScanLine,
  ChartNoAxesCombined,
  History,
  LayoutDashboard,
  MapIcon,
  Scale,
  SlidersHorizontal,
  Users,
  Wrench,
} from 'lucide-react';
import type { AuthUser } from '@r13/shared';
import { can } from '@/features/auth/permissions';
import { m } from '@/lib/i18n';

export interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  visible?: (u: AuthUser) => boolean;
  badgeKey?: 'notifications';
}

export interface NavSection {
  label: string;
  items: NavItem[];
}

export const NAV: NavSection[] = [
  {
    label: m.nav.sectionWorkspace,
    items: [
      { href: '/dashboard', label: m.nav.dashboard, icon: LayoutDashboard },
      { href: '/bookings/new', label: m.nav.newBooking, icon: CalendarPlus, visible: can.book },
      { href: '/rooms', label: m.nav.rooms, icon: DoorOpen },
      { href: '/campus', label: m.nav.campusMap, icon: MapIcon },
      { href: '/property', label: m.nav.property, icon: Landmark, visible: can.viewProperty },
      { href: '/calendar', label: m.nav.calendar, icon: CalendarDays },
      { href: '/bookings', label: m.nav.myBookings, icon: ClipboardList },
      { href: '/bookings/series', label: m.nav.series, icon: Repeat, visible: can.book },
      { href: '/inventory', label: m.nav.inventory, icon: Boxes },
      { href: '/check-in', label: m.nav.checkIn, icon: ScanLine },
      { href: '/maintenance', label: m.nav.maintenance, icon: Wrench },
      { href: '/notifications', label: m.nav.notifications, icon: Bell, badgeKey: 'notifications' },
    ],
  },
  {
    label: m.nav.sectionManagement,
    items: [
      { href: '/dashboards', label: m.nav.roleDashboards, icon: Gauge, visible: can.viewDashboards },
      { href: '/assignments', label: m.nav.assignments, icon: Split, visible: can.viewAssignments },
      { href: '/bookings/manage', label: m.nav.manageBookings, icon: ClipboardCheck, visible: can.manageBookings },
      { href: '/bookings/arbitration', label: m.nav.arbitration, icon: Scale, visible: can.arbitrate },
      { href: '/administration/reports', label: m.nav.reports, icon: ChartColumn, visible: can.viewReports },
      { href: '/analytics/occupancy', label: m.nav.monthlyOccupancy, icon: ChartNoAxesCombined, visible: can.viewOccupancyAnalytics },
      { href: '/maintenance/contracts', label: m.nav.contracts, icon: FileSignature, visible: can.manageProperty },
      { href: '/maintenance/costs', label: m.nav.maintenanceCosts, icon: Coins, visible: can.manageProperty },
    ],
  },
  {
    label: m.nav.sectionAdmin,
    items: [
      { href: '/administration', label: 'Utilisateurs & rôles', icon: Users, visible: can.administrate },
      { href: '/administration/priority-rules', label: m.nav.priorityRules, icon: SlidersHorizontal, visible: can.administrate },
      { href: '/administration/audit', label: m.nav.audit, icon: History, visible: can.administrate },
      { href: '/administration/clock', label: m.nav.demoClock, icon: CalendarClock },
    ],
  },
];

/** Picks the most specific nav entry matching the current path. */
export function activeHref(pathname: string): string | null {
  const all = NAV.flatMap((s) => s.items.map((i) => i.href));
  const matches = all.filter((h) => pathname === h || pathname.startsWith(`${h}/`));
  return matches.sort((a, b) => b.length - a.length)[0] ?? null;
}
