'use client';

import { Building2, ChevronRight, MapPinOff } from 'lucide-react';
import type { Building } from '@r13/shared';
import { UNIVERSITY_NAME, type CampusSite } from '@/features/campus-map/campus-data';
import type { MapBuilding } from '@/features/campus-map/utils';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/spinner';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { useI18n } from '@/providers/i18n-provider';
import { cn } from '@/lib/utils';

function BuildingRow({ building, mapped, onSelect }: { building: Building; mapped?: MapBuilding; onSelect: (id: string) => void }) {
  const { t } = useI18n();
  const amphis = mapped?.amphitheaterCount ?? 0;
  return (
    <li>
      <button type="button" onClick={() => onSelect(building.id)} className="flex w-full items-center gap-3 px-3 py-2.5 text-start hover:bg-subtle/60">
        <span
          className={cn(
            'flex size-8 shrink-0 items-center justify-center rounded-md text-sm font-bold shadow-xs',
            !mapped
              ? 'bg-faint text-white'
              : amphis
                ? 'bg-brand-500 text-brand-950'
                : 'bg-brand-600 text-white dark:bg-brand-500 dark:text-brand-950',
          )}
          aria-hidden
        >
          {building.code}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-medium text-ink">{building.name}</span>
          <span className="block text-[11px] text-muted">
            {t({ fr: '{rooms} salle(s) · {seats} places', en: '{rooms} room(s) · {seats} seats', ar: '{rooms} قاعة · {seats} مقعدًا' }, { rooms: building.roomCount, seats: building.totalCapacity })}
            {amphis > 0 && ` · ${t({ fr: '{count} amphi.', en: '{count} halls', ar: '{count} مدرج' }, { count: amphis })}`}
          </span>
        </span>
        {building.maintenanceRoomCount > 0 && (
          <Badge tone="warning" dot>
            {building.maintenanceRoomCount}
          </Badge>
        )}
        <ChevronRight className="size-4 shrink-0 text-faint rtl:rotate-180" aria-hidden />
      </button>
    </li>
  );
}

/** Panel content when no building is selected. */
export function CampusOverview({
  site,
  buildings,
  placed,
  unplaced,
  loading,
  error,
  onRetry,
  onSelect,
}: {
  site: CampusSite;
  buildings: Building[];
  placed: MapBuilding[];
  unplaced: Building[];
  loading: boolean;
  error: unknown;
  onRetry: () => void;
  onSelect: (id: string) => void;
}) {
  const { t } = useI18n();
  const mappedById = new Map(placed.map((b) => [b.id, b]));
  const placedBuildings = buildings.filter((b) => mappedById.has(b.id));

  return (
    <div className="animate-fade-in">
      <p className="text-[11px] font-medium uppercase tracking-wide text-muted">{UNIVERSITY_NAME}</p>
      <h3 className="mt-0.5 text-base font-semibold text-ink">{t(site.name)}</h3>
      <p className="mt-1 text-[13px] text-ink-2">{t(site.description)}</p>

      <h4 className="mb-2 mt-5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted">
        <Building2 className="size-3.5" aria-hidden /> {t({ fr: 'Bâtiments gérés dans R13', en: 'Buildings managed in R13', ar: 'المباني المُدارة في R13' })}
      </h4>
      {error ? (
        <ErrorState error={error} onRetry={onRetry} className="py-8" />
      ) : loading ? (
        <div className="space-y-2">{Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-12" />)}</div>
      ) : buildings.length === 0 ? (
        <EmptyState
          title={t({ fr: 'Aucun bâtiment enregistré', en: 'No buildings registered', ar: 'لا توجد مبانٍ مسجّلة' })}
          description={t({
            fr: 'Les bâtiments créés dans R13 apparaîtront ici.',
            en: 'Buildings created in R13 will appear here.',
            ar: 'ستظهر هنا المباني المنشأة في R13.',
          })}
          className="py-8"
        />
      ) : (
        <>
          {placedBuildings.length > 0 && (
            <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
              {placedBuildings.map((b) => (
                <BuildingRow key={b.id} building={b} mapped={mappedById.get(b.id)} onSelect={onSelect} />
              ))}
            </ul>
          )}
          {unplaced.length > 0 && (
            <>
              <h4 className="mb-2 mt-4 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted">
                <MapPinOff className="size-3.5" aria-hidden /> {t({ fr: 'Sans position sur la carte', en: 'No position on the map', ar: 'دون موقع على الخريطة' })}
              </h4>
              <ul className="divide-y divide-line rounded-lg border border-dashed border-line-strong bg-surface">
                {unplaced.map((b) => (
                  <BuildingRow key={b.id} building={b} onSelect={onSelect} />
                ))}
              </ul>
            </>
          )}
          <p className="mt-3 text-[11px] leading-snug text-muted">
            {t({
              fr: 'Sélectionnez un bâtiment sur la carte ou dans la liste pour explorer ses étages et ses salles.',
              en: 'Select a building on the map or in the list to explore its floors and rooms.',
              ar: 'اختر مبنىً على الخريطة أو من القائمة لاستكشاف طوابقه وقاعاته.',
            })}
          </p>
        </>
      )}

      <div className="mt-5 space-y-1.5 rounded-lg bg-subtle px-3 py-2.5 text-[11px] leading-snug text-muted">
        <p>
          <span className="font-medium text-ink-2">{t({ fr: 'Sources.', en: 'Sources.', ar: 'المصادر.' })}</span>{' '}
          {t({
            fr: 'Fond de carte, emprises des campus et repères : © contributeurs OpenStreetMap (ODbL).',
            en: 'Map background, campus outlines and landmarks: © OpenStreetMap contributors (ODbL).',
            ar: 'خلفية الخريطة وحدود الحرم الجامعي والمعالم: © مساهمو OpenStreetMap (ODbL).',
          })}
        </p>
        <p>
          <span className="font-medium text-warning-700">{t({ fr: 'Positions approximatives.', en: 'Approximate positions.', ar: 'مواقع تقريبية.' })}</span>{' '}
          {t({
            fr: 'Les bâtiments R13 de démonstration sont placés à titre indicatif dans l’emprise du campus de Sidi Amar ; ils ne correspondent pas à des relevés.',
            en: 'Demo R13 buildings are placed indicatively inside the Sidi Amar campus outline; they do not correspond to surveys.',
            ar: 'وُضعت مباني R13 التجريبية على سبيل الإشارة داخل حدود حرم سيدي عمار، وهي لا تطابق أي قياس ميداني.',
          })}
        </p>
      </div>
    </div>
  );
}
