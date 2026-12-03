import type { ReactNode } from 'react';
import { CalendarClock, ShieldCheck, Wrench } from 'lucide-react';

const points = [
  { icon: CalendarClock, title: 'Occupation en temps réel', text: 'Calendrier partagé par salle, bâtiment et département.' },
  { icon: ShieldCheck, title: 'Zéro double réservation', text: 'Conflits bloqués en base, priorités et arbitrage tracés.' },
  { icon: Wrench, title: 'Maintenance suivie', text: 'Du signalement à la réception, salles bloquées automatiquement.' },
];

export default function AuthLayout({ children }: { children: ReactNode }) {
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
            <p className="text-sm font-semibold">Patrimoine & occupation des salles</p>
            <p className="text-xs text-white/60">Plateforme universitaire intégrée</p>
          </div>
        </div>
        <div className="relative max-w-md">
          <h2 className="text-3xl font-semibold leading-tight tracking-tight">
            Les salles de l’université, réservées et entretenues sans friction.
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
        <p className="relative text-xs text-white/45">Module R13 — connecté aux modules R2 (emploi du temps) et R6 (événements).</p>
      </aside>
      <main className="flex items-center justify-center px-4 py-10 sm:px-8">
        <div className="w-full max-w-[400px]">{children}</div>
      </main>
    </div>
  );
}
