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
  BookOpen,
} from 'lucide-react';
import type { AuthUser } from '@r13/shared';
import type { Messages } from '@/lib/i18n';
import { can } from '@/features/auth/permissions';

export interface NavItem {
  href: string;
  labelKey: keyof Messages['nav'];
  icon: LucideIcon;
  visible?: (u: AuthUser) => boolean;
  badgeKey?: 'notifications';
}

export interface NavSection {
  labelKey: keyof Messages['nav'];
  items: NavItem[];
}

export const NAV: NavSection[] = [
  {
    labelKey: 'sectionWorkspace',
    items: [
      { href: '/dashboard', labelKey: 'dashboard', icon: LayoutDashboard },
      { href: '/bookings/new', labelKey: 'newBooking', icon: CalendarPlus, visible: can.book },
      { href: '/rooms', labelKey: 'rooms', icon: DoorOpen },
      { href: '/campus', labelKey: 'campusMap', icon: MapIcon },
      { href: '/property', labelKey: 'property', icon: Landmark, visible: can.viewProperty },
      { href: '/calendar', labelKey: 'calendar', icon: CalendarDays },
      { href: '/bookings', labelKey: 'myBookings', icon: ClipboardList },
      { href: '/bookings/series', labelKey: 'series', icon: Repeat, visible: can.book },
      { href: '/inventory', labelKey: 'inventory', icon: Boxes },
      { href: '/check-in', labelKey: 'checkIn', icon: ScanLine },
      { href: '/maintenance', labelKey: 'maintenance', icon: Wrench },
      { href: '/notifications', labelKey: 'notifications', icon: Bell, badgeKey: 'notifications' },
      { href: '/guide', labelKey: 'guide', icon: BookOpen },
    ],
  },
  {
    labelKey: 'sectionManagement',
    items: [
      { href: '/dashboards', labelKey: 'roleDashboards', icon: Gauge, visible: can.viewDashboards },
      { href: '/assignments', labelKey: 'assignments', icon: Split, visible: can.viewAssignments },
      { href: '/bookings/manage', labelKey: 'manageBookings', icon: ClipboardCheck, visible: can.manageBookings },
      { href: '/bookings/arbitration', labelKey: 'arbitration', icon: Scale, visible: can.arbitrate },
      { href: '/administration/reports', labelKey: 'reports', icon: ChartColumn, visible: can.viewReports },
      { href: '/analytics/occupancy', labelKey: 'monthlyOccupancy', icon: ChartNoAxesCombined, visible: can.viewOccupancyAnalytics },
      { href: '/maintenance/contracts', labelKey: 'contracts', icon: FileSignature, visible: can.manageProperty },
      { href: '/maintenance/costs', labelKey: 'maintenanceCosts', icon: Coins, visible: can.manageProperty },
    ],
  },
  {
    labelKey: 'sectionAdmin',
    items: [
      { href: '/administration', labelKey: 'administration', icon: Users, visible: can.administrate },
      { href: '/administration/priority-rules', labelKey: 'priorityRules', icon: SlidersHorizontal, visible: can.administrate },
      { href: '/administration/audit', labelKey: 'audit', icon: History, visible: can.administrate },
      { href: '/administration/clock', labelKey: 'demoClock', icon: CalendarClock },
    ],
  },
];

/** Picks the most specific nav entry matching the current path. */
export function activeHref(pathname: string): string | null {
  const all = NAV.flatMap((s) => s.items.map((i) => i.href));
  const matches = all.filter((h) => pathname === h || pathname.startsWith(`${h}/`));
  return matches.sort((a, b) => b.length - a.length)[0] ?? null;
}
