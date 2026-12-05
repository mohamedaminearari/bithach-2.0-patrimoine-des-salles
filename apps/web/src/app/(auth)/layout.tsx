'use client';

import type { ReactNode } from 'react';
import { CalendarClock, ShieldCheck, Wrench } from 'lucide-react';
import { useI18n } from '@/providers/i18n-provider';
import { PublicPreferences } from '@/components/layout/preferences';

export default function AuthLayout({ children }: { children: ReactNode }) {
  const { t, m } = useI18n();
  const points = [
    {
      icon: CalendarClock,
      title: t({ fr: 'Occupation en temps réel', en: 'Real-time occupancy', ar: 'الإشغال في الوقت الفعلي' }),
      text: t({
        fr: 'Calendrier partagé par salle, bâtiment et département.',
        en: 'A calendar shared by room, building and department.',
        ar: 'تقويم مشترك حسب القاعة والمبنى والقسم.',
      }),
    },
    {
      icon: ShieldCheck,
      title: t({ fr: 'Zéro double réservation', en: 'No double bookings', ar: 'لا حجوزات مزدوجة' }),
      text: t({
        fr: 'Conflits bloqués en base, priorités et arbitrage tracés.',
        en: 'Conflicts blocked at the source, with priorities and arbitration on record.',
        ar: 'تعارضات محجوبة من المصدر، مع تتبّع الأولويات والتحكيم.',
      }),
    },
    {
      icon: Wrench,
      title: t({ fr: 'Maintenance suivie', en: 'Maintenance tracked', ar: 'صيانة متابَعة' }),
      text: t({
        fr: 'Du signalement à la réception, salles bloquées automatiquement.',
        en: 'From report to sign-off, with rooms blocked automatically.',
        ar: 'من الإبلاغ إلى الاستلام، مع حجب القاعات تلقائيًا.',
      }),
    },
  ];

  return (
    <div className="grid min-h-dvh lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <aside className="relative hidden overflow-hidden bg-brand-900 text-white lg:flex lg:flex-col lg:justify-between lg:p-12">
        <div
          className="pointer-events-none absolute inset-0 opacity-[0.07]"
          style={{ backgroundImage: 'radial-gradient(currentColor 1px, transparent 1px)', backgroundSize: '22px 22px' }}
          aria-hidden
        />
        <div className="relative flex items-center gap-3">
          <span className="flex size-9 items-center justify-center rounded-md bg-white text-sm font-bold text-brand-900">R13</span>
          <div className="leading-tight">
            <p className="text-sm font-semibold">{m.app.brand}</p>
            <p className="text-xs text-white/60">{m.app.tagline}</p>
          </div>
        </div>
        <div className="relative max-w-md">
          <h2 className="text-3xl font-semibold leading-tight tracking-tight">
            {t({
              fr: 'Les salles de l’université, réservées et entretenues sans friction.',
              en: 'University rooms, booked and maintained without friction.',
              ar: 'قاعات الجامعة، تُحجز وتُصان بسلاسة.',
            })}
          </h2>
          <ul className="mt-8 space-y-5">
            {points.map(({ icon: Icon, title, text }) => (
              <li key={title} className="flex gap-3">
                <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md bg-white/10">
                  <Icon className="size-4" />
                </span>
                <div>
                  <p className="text-sm font-medium">{title}</p>
                  <p className="text-sm text-white/65">{text}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>
        <p className="relative text-xs text-white/60">
          {t({
            fr: 'Module R13 — connecté aux modules R2 (emploi du temps) et R6 (événements).',
            en: 'R13 module — connected to R2 (timetabling) and R6 (events).',
            ar: 'وحدة R13 — متصلة بوحدتي R2 (الجداول الزمنية) وR6 (الأنشطة).',
          })}
        </p>
      </aside>
      <main className="relative flex items-center justify-center px-4 py-10 sm:px-8">
        <PublicPreferences />
        <div className="w-full max-w-[400px]">{children}</div>
      </main>
    </div>
  );
}
