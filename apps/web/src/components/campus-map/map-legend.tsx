'use client';

import { useState, type ReactNode } from 'react';
import { ChevronDown, Layers } from 'lucide-react';
import { useI18n } from '@/providers/i18n-provider';
import { cn } from '@/lib/utils';

function Pin({ tone, ring, alert }: { tone: 'building' | 'amphi'; ring?: boolean; alert?: boolean }) {
  return (
    <span
      className={cn(
        'relative inline-flex size-4 shrink-0 items-center justify-center rounded-[5px] border border-surface text-[9px] font-bold shadow-xs',
        tone === 'amphi'
          ? 'bg-brand-500 text-brand-950'
          : 'bg-brand-600 text-white',
        ring && 'ring-3 ring-brand-200',
      )}
      aria-hidden
    >
      A
      {alert && <span className="absolute -end-1 -top-1 size-2 rounded-full border border-surface bg-warning-500" />}
    </span>
  );
}

function Row({ symbol, children }: { symbol: ReactNode; children: ReactNode }) {
  return (
    <li className="flex items-center gap-2">
      <span className="flex w-5 justify-center">{symbol}</span>
      <span>{children}</span>
    </li>
  );
}

/** Overlay legend for the campus map, collapsible (collapsed by default on small screens). */
export function MapLegend({ showLandmarks, onToggleLandmarks }: { showLandmarks: boolean; onToggleLandmarks: (v: boolean) => void }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(() => typeof window === 'undefined' || window.matchMedia('(min-width: 640px)').matches);

  // Swatches mirror the marker colours defined in globals.css (two brand shades, one meaning each).
  // Anchored right physically: the LTR map keeps its own controls on the left in every language.
  return (
    <div className="absolute right-3 top-3 z-[1000] w-60 max-w-[calc(100%-4.5rem)] rounded-lg border border-line bg-surface/95 text-xs shadow-md backdrop-blur">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-center gap-2 px-3 py-2 text-start font-semibold text-ink"
      >
        <Layers className="size-3.5 text-muted" />
        {t({ fr: 'Légende', en: 'Legend', ar: 'المفتاح' })}
        <ChevronDown className={cn('ms-auto size-3.5 text-muted transition-transform', open && 'rotate-180')} />
      </button>
      {open && (
        <div className="border-t border-line px-3 pb-3 pt-2">
          <ul className="space-y-1.5 text-ink-2">
            <Row symbol={<Pin tone="building" />}>{t({ fr: 'Bâtiment R13', en: 'R13 building', ar: 'مبنى R13' })}</Row>
            <Row symbol={<Pin tone="amphi" />}>
              {t({ fr: 'Bâtiment R13 avec amphithéâtres', en: 'R13 building with lecture halls', ar: 'مبنى R13 مع مدرجات' })}
            </Row>
            <Row symbol={<Pin tone="building" alert />}>
              {t({ fr: 'Salle(s) en maintenance', en: 'Room(s) under maintenance', ar: 'قاعات قيد الصيانة' })}
            </Row>
            <Row symbol={<Pin tone="building" ring />}>{t({ fr: 'Bâtiment sélectionné', en: 'Selected building', ar: 'المبنى المحدد' })}</Row>
            <Row
              symbol={
                <span className="relative flex size-3.5 items-center justify-center" aria-hidden>
                  <span className="size-2 rounded-full bg-brand-600 ring-2 ring-surface" />
                </span>
              }
            >
              {t({ fr: 'Votre position', en: 'Your position', ar: 'موقعك' })}
            </Row>
            <Row symbol={<span className="h-1 w-4 rounded-full bg-brand-600" aria-hidden />}>
              {t({ fr: 'Itinéraire à pied', en: 'Walking route', ar: 'مسار سيرًا على الأقدام' })}
            </Row>
            <Row symbol={<span className="w-4 border-t-2 border-dashed border-brand-600" aria-hidden />}>
              {t({ fr: 'Ligne directe (secours)', en: 'Direct line (fallback)', ar: 'خط مباشر (احتياطي)' })}
            </Row>
            <Row symbol={<span className="size-3.5 rounded-full border-[1.5px] border-line-strong bg-surface" aria-hidden />}>
              {t({ fr: 'Repère OpenStreetMap', en: 'OpenStreetMap landmark', ar: 'معلم OpenStreetMap' })}
            </Row>
            <Row symbol={<span className="size-3.5 rounded-full border-[1.5px] border-brand-600 bg-surface" aria-hidden />}>
              {t({ fr: 'Amphithéâtres (repère OSM)', en: 'Lecture halls (OSM landmark)', ar: 'مدرجات (معلم OpenStreetMap)' })}
            </Row>
            <Row symbol={<span className="h-3 w-4 rounded-[3px] border-[1.5px] border-dashed border-brand-600 bg-brand-50" aria-hidden />}>
              {t({ fr: 'Emprise du campus (OSM)', en: 'Campus outline (OSM)', ar: 'حدود الحرم الجامعي (OpenStreetMap)' })}
            </Row>
          </ul>
          <label className="mt-2.5 flex cursor-pointer items-center gap-2 border-t border-line pt-2.5 font-medium text-ink">
            <input
              type="checkbox"
              checked={showLandmarks}
              onChange={(e) => onToggleLandmarks(e.target.checked)}
              className="size-3.5 accent-brand-600"
            />
            {t({ fr: 'Afficher les repères OSM', en: 'Show OSM landmarks', ar: 'إظهار معالم OpenStreetMap' })}
          </label>
          <p className="mt-2 rounded-md bg-warning-50 px-2 py-1.5 text-[11px] leading-snug text-warning-700">
            {t({ fr: 'Positions approximatives (démo).', en: 'Approximate positions (demo).', ar: 'مواقع تقريبية (عرض).' })}
          </p>
        </div>
      )}
    </div>
  );
}
