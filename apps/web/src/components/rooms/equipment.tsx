'use client';

import { Accessibility, Presentation, Projector, Snowflake, Video, Wifi, type LucideIcon } from 'lucide-react';
import type { EquipmentCode } from '@r13/shared';
import { EQUIPMENT_CODES } from '@r13/shared';
import { useI18n } from '@/providers/i18n-provider';
import { cn } from '@/lib/utils';

export const EQUIPMENT_ICONS: Record<EquipmentCode, LucideIcon> = {
  projector: Projector,
  interactive_whiteboard: Presentation,
  air_conditioning: Snowflake,
  network: Wifi,
  wheelchair_access: Accessibility,
  videoconference: Video,
};

/** Equipment shown as icons in a stable order; missing ones are omitted (or dimmed with `showMissing`). */
export function EquipmentIcons({ codes, showMissing, className }: { codes: EquipmentCode[]; showMissing?: boolean; className?: string }) {
  const { m, t } = useI18n();
  return (
    <span className={cn('inline-flex items-center gap-1.5', className)}>
      {EQUIPMENT_CODES.filter((c) => showMissing || codes.includes(c)).map((code) => {
        const Icon = EQUIPMENT_ICONS[code];
        const present = codes.includes(code);
        return (
          <span
            key={code}
            title={`${m.equipment[code]}${present ? '' : ` ${t({ fr: '(absent)', en: '(not available)', ar: '(غير متوفر)' })}`}`}
            aria-label={m.equipment[code]}
          >
            <Icon className={cn('size-4', present ? 'text-ink-2' : 'text-line-strong')} />
          </span>
        );
      })}
      {!showMissing && codes.length === 0 && <span className="text-xs text-faint">—</span>}
    </span>
  );
}

export function EquipmentToggleList({
  value,
  onChange,
}: {
  value: EquipmentCode[];
  onChange: (codes: EquipmentCode[]) => void;
}) {
  const { m } = useI18n();
  return (
    <div className="flex flex-wrap gap-2">
      {EQUIPMENT_CODES.map((code) => {
        const Icon = EQUIPMENT_ICONS[code];
        const active = value.includes(code);
        return (
          <button
            key={code}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(active ? value.filter((c) => c !== code) : [...value, code])}
            className={cn(
              'inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-[13px] transition-colors',
              active ? 'border-brand-500 bg-brand-50 text-brand-700' : 'border-line-strong bg-surface text-ink-2 hover:bg-subtle',
            )}
          >
            <Icon className="size-4" />
            {m.equipment[code]}
          </button>
        );
      })}
    </div>
  );
}
