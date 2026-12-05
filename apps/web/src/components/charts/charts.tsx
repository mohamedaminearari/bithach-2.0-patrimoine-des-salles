'use client';

import Link from 'next/link';
import { useRef, useState, type ReactNode } from 'react';
import { getLocaleConfig } from '@/lib/i18n';
import { cn, getFormattingLocale } from '@/lib/utils';

/**
 * Small, dependency-free charts in the app's design language:
 * thin marks (≤ 24px, 4px rounded data end, square at the baseline), hairline recessive grid,
 * text in ink tokens (never the series colour), a hover/focus tooltip on every mark, and a
 * table elsewhere on the page for every value.
 */

export const SERIES = {
  primary: 'var(--color-brand-600)',
  secondary: 'var(--color-brand-400)',
} as const;

/** Sequential single-hue ramp (light → dark) for magnitude — follows the theme tokens. */
const RAMP = [
  'var(--color-subtle)',
  'var(--color-brand-100)',
  'var(--color-brand-200)',
  'var(--color-brand-300)',
  'var(--color-brand-500)',
  'var(--color-brand-800)',
];
export function rampColor(rate: number): string {
  if (rate <= 0) return RAMP[0];
  if (rate <= 0.1) return RAMP[1];
  if (rate <= 0.25) return RAMP[2];
  if (rate <= 0.45) return RAMP[3];
  if (rate <= 0.7) return RAMP[4];
  return RAMP[5];
}

function niceMax(v: number): number {
  if (v <= 0) return 1;
  const pow = 10 ** Math.floor(Math.log10(v));
  const n = v / pow;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * pow;
}

// ---------------------------------------------------------------------------
// Tooltip
// ---------------------------------------------------------------------------
interface TipState {
  x: number;
  y: number;
  content: ReactNode;
}

function useTooltip() {
  const ref = useRef<HTMLDivElement>(null);
  const [tip, setTip] = useState<TipState | null>(null);
  const show = (el: HTMLElement, content: ReactNode) => {
    const box = ref.current?.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    if (!box) return;
    setTip({ x: r.left - box.left + r.width / 2, y: r.top - box.top, content });
  };
  const node = tip ? (
    <div
      role="tooltip"
      className="pointer-events-none absolute z-20 -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-md border border-line bg-surface px-2.5 py-1.5 text-xs text-ink shadow-md"
      style={{ left: Math.max(48, Math.min(tip.x, (ref.current?.clientWidth ?? 0) - 48)), top: tip.y - 6 }}
    >
      {tip.content}
    </div>
  ) : null;
  return { ref, node, show, hide: () => setTip(null) };
}

const tipHandlers = (t: ReturnType<typeof useTooltip>, content: ReactNode) => ({
  onPointerEnter: (e: React.PointerEvent<HTMLElement>) => t.show(e.currentTarget, content),
  onPointerLeave: t.hide,
  onFocus: (e: React.FocusEvent<HTMLElement>) => t.show(e.currentTarget, content),
  onBlur: t.hide,
});

// ---------------------------------------------------------------------------
// Column chart (single series)
// ---------------------------------------------------------------------------
export interface ColumnDatum {
  key: string;
  label: string;
  value: number;
  /** Optional second line under the label (e.g. weekday). */
  sublabel?: string;
  tooltip: ReactNode;
  muted?: boolean;
}

export function ColumnChart({
  data,
  format,
  height = 160,
  max,
  highlightKey,
  ariaLabel,
  labelEvery = 1,
}: {
  data: ColumnDatum[];
  format: (v: number) => string;
  height?: number;
  max?: number;
  highlightKey?: string;
  ariaLabel: string;
  labelEvery?: number;
}) {
  const t = useTooltip();
  const top = max ?? niceMax(Math.max(0, ...data.map((d) => d.value)));
  const ticks = [top, top / 2, 0];
  return (
    <div ref={t.ref} className="relative" role="img" aria-label={ariaLabel}>
      <div className="flex">
        <div className="flex w-12 shrink-0 flex-col justify-between pe-2 text-end text-[10px] text-faint tabular" style={{ height }}>
          {ticks.map((v) => (
            <span key={v} className="-translate-y-1/2 first:translate-y-0 last:translate-y-0">
              {format(v)}
            </span>
          ))}
        </div>
        <div className="relative min-w-0 flex-1">
          <div className="pointer-events-none absolute inset-x-0 top-0 border-t border-line" />
          <div className="pointer-events-none absolute inset-x-0 border-t border-line" style={{ top: height / 2 }} />
          <div className="flex items-end gap-0.5 border-b border-line-strong" style={{ height }}>
            {data.map((d) => {
              const h = top > 0 ? Math.max(d.value > 0 ? 2 : 0, (d.value / top) * height) : 0;
              return (
                <button
                  key={d.key}
                  type="button"
                  className="group flex h-full min-w-0 flex-1 items-end justify-center focus-visible:outline-none"
                  aria-label={`${d.label}${d.sublabel ? ` ${d.sublabel}` : ''} : ${format(d.value)}`}
                  {...tipHandlers(t, d.tooltip)}
                >
                  <span
                    className={cn(
                      'block w-full max-w-6 rounded-t-[4px] transition-opacity group-hover:opacity-80 group-focus-visible:ring-2 group-focus-visible:ring-brand-500',
                      d.muted && 'opacity-35',
                    )}
                    style={{ height: h, background: highlightKey === d.key ? 'var(--color-brand-800)' : SERIES.primary }}
                  />
                </button>
              );
            })}
          </div>
          <div className="mt-1 flex gap-0.5">
            {data.map((d, i) => (
              <div key={d.key} className="min-w-0 flex-1 text-center text-[10px] leading-tight text-muted">
                {i % labelEvery === 0 ? (
                  <>
                    <div className="truncate">{d.label}</div>
                    {d.sublabel && <div className="truncate text-faint">{d.sublabel}</div>}
                  </>
                ) : null}
              </div>
            ))}
          </div>
        </div>
      </div>
      {t.node}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Horizontal bar list (comparison across buildings / rooms)
// ---------------------------------------------------------------------------
export interface BarItem {
  key: string;
  label: ReactNode;
  value: number;
  valueLabel: string;
  detail?: ReactNode;
  href?: string;
  flag?: ReactNode;
}

export function BarList({ items, max, ariaLabel }: { items: BarItem[]; max?: number; ariaLabel: string }) {
  const top = max ?? Math.max(0, ...items.map((i) => i.value));
  return (
    <ul className="space-y-2" aria-label={ariaLabel}>
      {items.map((item) => {
        const width = top > 0 ? Math.max(item.value > 0 ? 1.5 : 0, (item.value / top) * 100) : 0;
        const body = (
          <>
            <div className="flex items-baseline justify-between gap-2 text-[13px]">
              <span className="flex min-w-0 items-center gap-1.5 truncate font-medium text-ink">
                {item.label}
                {item.flag}
              </span>
              <span className="shrink-0 text-ink-2 tabular">{item.valueLabel}</span>
            </div>
            <div className="mt-1 h-2 w-full rounded-full bg-subtle">
              <div className="h-2 rounded-full" style={{ width: `${width}%`, background: SERIES.primary }} />
            </div>
            {item.detail && <div className="mt-0.5 text-[11px] text-muted">{item.detail}</div>}
          </>
        );
        return (
          <li key={item.key}>
            {item.href ? (
              <Link href={item.href} className="block rounded-md px-1 py-0.5 hover:bg-subtle/70">
                {body}
              </Link>
            ) : (
              <div className="px-1 py-0.5">{body}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

// ---------------------------------------------------------------------------
// Heatmap (weekday × hour, sequential ramp)
// ---------------------------------------------------------------------------
export function Heatmap({
  rows,
  cols,
  cell,
  ariaLabel,
}: {
  rows: { key: number; label: string }[];
  cols: { key: number; label: string }[];
  cell: (row: number, col: number) => { rate: number; tooltip: ReactNode };
  ariaLabel: string;
}) {
  const t = useTooltip();
  return (
    <div ref={t.ref} className="relative overflow-x-auto scrollbar-thin" role="img" aria-label={ariaLabel}>
      <table className="w-full border-separate" style={{ borderSpacing: 2 }}>
        <thead>
          <tr>
            <th className="w-12" />
            {cols.map((c) => (
              <th key={c.key} className="px-0.5 text-center text-[10px] font-normal text-muted tabular">
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key}>
              <th className="pe-2 text-end text-[11px] font-normal text-muted">{r.label}</th>
              {cols.map((c) => {
                const { rate, tooltip } = cell(r.key, c.key);
                return (
                  <td key={c.key} className="p-0">
                    <button
                      type="button"
                      className="block h-7 w-full min-w-7 rounded-[4px] transition-[outline] hover:outline-2 hover:outline-ink/40 focus-visible:outline-2 focus-visible:outline-brand-500"
                      style={{ background: rampColor(rate) }}
                      aria-label={`${r.label} ${c.label} : ${Math.round(rate * 100)} %`}
                      {...tipHandlers(t, tooltip)}
                    />
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-2 flex items-center justify-end gap-1.5 text-[10px] text-muted">
        <span>0 %</span>
        {RAMP.map((c) => (
          <span key={c} className="h-2.5 w-5 rounded-[2px]" style={{ background: c }} />
        ))}
        <span>&gt; 70 %</span>
      </div>
      {t.node}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Stacked columns (two series, legend + 2px surface gap)
// ---------------------------------------------------------------------------
export function StackedColumns({
  data,
  series,
  format,
  height = 170,
  ariaLabel,
}: {
  data: { key: string; label: string; values: number[] }[];
  series: { label: string; color: string }[];
  format: (v: number) => string;
  height?: number;
  ariaLabel: string;
}) {
  const t = useTooltip();
  const top = niceMax(Math.max(0, ...data.map((d) => d.values.reduce((s, v) => s + v, 0))));
  const ticks = [top, top / 2, 0];
  return (
    <div>
      <ul className="mb-3 flex flex-wrap gap-4 text-xs text-ink-2">
        {series.map((s) => (
          <li key={s.label} className="flex items-center gap-1.5">
            <span className="size-2.5 rounded-[3px]" style={{ background: s.color }} aria-hidden />
            {s.label}
          </li>
        ))}
      </ul>
      <div ref={t.ref} className="relative" role="img" aria-label={ariaLabel}>
        <div className="flex">
          <div className="flex w-14 shrink-0 flex-col justify-between pe-2 text-end text-[10px] text-faint tabular" style={{ height }}>
            {ticks.map((v) => (
              <span key={v}>{format(v)}</span>
            ))}
          </div>
          <div className="relative min-w-0 flex-1">
            <div className="pointer-events-none absolute inset-x-0 top-0 border-t border-line" />
            <div className="pointer-events-none absolute inset-x-0 border-t border-line" style={{ top: height / 2 }} />
            <div className="flex items-end gap-0.5 border-b border-line-strong" style={{ height }}>
              {data.map((d) => {
                const total = d.values.reduce((s, v) => s + v, 0);
                return (
                  <button
                    key={d.key}
                    type="button"
                    className="group flex h-full min-w-0 flex-1 flex-col-reverse items-center justify-start focus-visible:outline-none"
                    aria-label={`${d.label} : ${format(total)}`}
                    {...tipHandlers(
                      t,
                      <div>
                        <div className="mb-0.5 font-semibold">{d.label}</div>
                        {series.map((s, i) => (
                          <div key={s.label} className="flex items-center gap-1.5">
                            <span className="size-2 rounded-[2px]" style={{ background: s.color }} aria-hidden />
                            <span className="font-medium tabular">{format(d.values[i])}</span>
                            <span className="text-muted">{s.label}</span>
                          </div>
                        ))}
                      </div>,
                    )}
                  >
                    {d.values.map((v, i) => {
                      const h = top > 0 ? (v / top) * height : 0;
                      if (h <= 0) return null;
                      const isTop = d.values.slice(i + 1).every((x) => x <= 0);
                      return (
                        <span
                          key={i}
                          className={cn('block w-full max-w-6 transition-opacity group-hover:opacity-80', isTop && 'rounded-t-[4px]', i > 0 && 'mb-[2px]')}
                          style={{ height: Math.max(2, h), background: series[i].color }}
                        />
                      );
                    })}
                  </button>
                );
              })}
            </div>
            <div className="mt-1 flex gap-0.5">
              {data.map((d) => (
                <div key={d.key} className="min-w-0 flex-1 truncate text-center text-[10px] text-muted">
                  {d.label}
                </div>
              ))}
            </div>
          </div>
        </div>
        {t.node}
      </div>
    </div>
  );
}

const intl = () => getLocaleConfig(getFormattingLocale()).intl;

/** Locale-aware percentage (decimal separator and sign placement follow the language). */
export const percent = (v: number | null | undefined, digits = 0) =>
  v === null || v === undefined
    ? '—'
    : new Intl.NumberFormat(intl(), { style: 'percent', maximumFractionDigits: digits, minimumFractionDigits: digits }).format(v);

/** Locale-aware duration label. */
export const hours = (v: number) => {
  const value = new Intl.NumberFormat(intl(), { maximumFractionDigits: 1 }).format(v);
  return `${value} ${getFormattingLocale() === 'ar' ? 'س' : 'h'}`;
};
