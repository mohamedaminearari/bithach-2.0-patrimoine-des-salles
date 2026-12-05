import type { LucideIcon } from 'lucide-react';
import {
  Boxes,
  Cctv,
  CalendarDays,
  CalendarPlus,
  CalendarRange,
  ChartColumn,
  ClipboardCheck,
  ClipboardList,
  Coins,
  DoorOpen,
  FileSignature,
  Gauge,
  Landmark,
  LayoutDashboard,
  MapIcon,
  MessageSquare,
  Repeat,
  Scale,
  ScanLine,
  ShieldCheck,
  Split,
  TrendingUp,
  Wrench,
} from 'lucide-react';
import type { AuthUser } from '@r13/shared';
import type { Messages } from '@/lib/i18n';
import { can } from '@/features/auth/permissions';

export type NavAccent = 'brand' | 'teal' | 'amber' | 'violet' | 'slate' | 'rose';

export interface NavItem {
  href: string;
  labelKey: keyof Messages['nav'];
  icon: LucideIcon;
  visible?: (u: AuthUser) => boolean;
  /** Extra path prefixes that should highlight this entry (pages reached through in-page tabs). */
  match?: string[];
}

/**
 * A top-level sidebar entry. Groups with a single `href` are direct links;
 * the others open to show their sub-pages, so the sidebar stays short.
 */
export interface NavGroup {
  id: string;
  labelKey: keyof Messages['nav'];
  icon: LucideIcon;
  accent: NavAccent;
  href?: string;
  match?: string[];
  visible?: (u: AuthUser) => boolean;
  items?: NavItem[];
}

export const NAV: NavGroup[] = [
  { id: 'home', labelKey: 'dashboard', icon: LayoutDashboard, accent: 'brand', href: '/dashboard' },
  { id: 'tasks', labelKey: 'tasks', icon: ClipboardList, accent: 'brand', href: '/tasks', visible: can.viewTasks },
  {
    id: 'bookings',
    labelKey: 'groupBookings',
    icon: CalendarRange,
    accent: 'brand',
    items: [
      { href: '/bookings/new', labelKey: 'newBooking', icon: CalendarPlus, visible: can.book },
      { href: '/bookings', labelKey: 'myBookings', icon: ClipboardList },
      { href: '/calendar', labelKey: 'calendar', icon: CalendarDays },
      { href: '/bookings/series', labelKey: 'series', icon: Repeat, visible: can.book },
      { href: '/check-in', labelKey: 'checkIn', icon: ScanLine },
    ],
  },
  {
    id: 'spaces',
    labelKey: 'groupSpaces',
    icon: DoorOpen,
    accent: 'teal',
    items: [
      { href: '/rooms', labelKey: 'rooms', icon: DoorOpen },
      { href: '/campus', labelKey: 'campusMap', icon: MapIcon },
      { href: '/property', labelKey: 'property', icon: Landmark, visible: can.viewProperty },
      { href: '/inventory', labelKey: 'inventory', icon: Boxes },
    ],
  },
  {
    id: 'maintenance',
    labelKey: 'groupMaintenance',
    icon: Wrench,
    accent: 'amber',
    items: [
      { href: '/maintenance', labelKey: 'maintenanceTickets', icon: Wrench },
      { href: '/maintenance/contracts', labelKey: 'contracts', icon: FileSignature, visible: can.manageProperty },
      { href: '/maintenance/costs', labelKey: 'maintenanceCosts', icon: Coins, visible: can.manageProperty },
    ],
  },
  {
    id: 'management',
    labelKey: 'groupManagement',
    icon: TrendingUp,
    accent: 'violet',
    items: [
      { href: '/bookings/manage', labelKey: 'manageBookings', icon: ClipboardCheck, visible: can.manageBookings },
      { href: '/bookings/arbitration', labelKey: 'arbitration', icon: Scale, visible: can.arbitrate },
      { href: '/exchanges', labelKey: 'departmentExchanges', icon: MessageSquare, visible: can.viewExchanges },
      { href: '/assignments', labelKey: 'assignments', icon: Split, visible: can.viewAssignments },
      { href: '/dashboards', labelKey: 'roleDashboards', icon: Gauge, visible: can.viewDashboards },
      {
        href: '/administration/reports',
        labelKey: 'statistics',
        icon: ChartColumn,
        visible: can.viewReports,
        match: ['/analytics'],
      },
    ],
  },
  {
    id: 'admin',
    labelKey: 'administration',
    icon: ShieldCheck,
    accent: 'slate',
    href: '/administration',
    visible: can.administrate,
  },
  { id: 'vision', labelKey: 'campusVision', icon: Cctv, accent: 'rose', href: '/surveillance', visible: can.viewProperty },
  { id: 'prediction', labelKey: 'prediction', icon: Cctv, accent: 'rose', href: '/predictions', visible: can.viewProperty },
];

/** Tailwind classes per accent — written out in full so the compiler keeps them. */
export const ACCENTS: Record<NavAccent, { tile: string; solid: string; text: string; ring: string; soft: string }> = {
  brand: { tile: 'bg-brand-100 text-brand-700', solid: 'bg-brand-600', text: 'text-brand-700', ring: 'ring-brand-200', soft: 'bg-brand-50' },
  teal: { tile: 'bg-teal-100 text-teal-700', solid: 'bg-teal-500', text: 'text-teal-700', ring: 'ring-teal-200', soft: 'bg-teal-50' },
  amber: { tile: 'bg-amber-100 text-amber-700', solid: 'bg-amber-500', text: 'text-amber-700', ring: 'ring-amber-200', soft: 'bg-amber-50' },
  violet: { tile: 'bg-violet-100 text-violet-700', solid: 'bg-violet-500', text: 'text-violet-700', ring: 'ring-violet-200', soft: 'bg-violet-50' },
  slate: { tile: 'bg-slate-200 text-slate-700', solid: 'bg-slate-600', text: 'text-slate-700', ring: 'ring-slate-300', soft: 'bg-slate-100' },
  rose: { tile: 'bg-rose-100 text-rose-700', solid: 'bg-rose-500', text: 'text-rose-700', ring: 'ring-rose-200', soft: 'bg-rose-50' },
};

/** Groups and items the user is allowed to see (empty groups are dropped). */
export function visibleNav(user: AuthUser): (NavGroup & { items?: NavItem[] })[] {
  return NAV.filter((g) => !g.visible || g.visible(user))
    .map((g) => (g.items ? { ...g, items: g.items.filter((i) => !i.visible || i.visible(user)) } : g))
    .filter((g) => g.href || (g.items && g.items.length > 0));
}

function matchLength(pathname: string, href: string, extra: string[] = []): number {
  let best = -1;
  for (const p of [href, ...extra]) {
    if ((pathname === p || pathname.startsWith(`${p}/`)) && p.length > best) best = p.length;
  }
  return best;
}

/** Picks the most specific nav entry matching the current path: the active href and its group id. */
export function activeEntry(pathname: string): { href: string | null; groupId: string | null } {
  let best = { href: null as string | null, groupId: null as string | null, len: -1 };
  for (const g of NAV) {
    if (g.href) {
      const len = matchLength(pathname, g.href, g.match);
      if (len > best.len) best = { href: g.href, groupId: g.id, len };
    }
    for (const i of g.items ?? []) {
      const len = matchLength(pathname, i.href, i.match);
      if (len > best.len) best = { href: i.href, groupId: g.id, len };
    }
  }
  return { href: best.href, groupId: best.groupId };
}
