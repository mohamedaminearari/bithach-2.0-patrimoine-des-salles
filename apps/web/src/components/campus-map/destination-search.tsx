'use client';

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Search, X } from 'lucide-react';
import { useI18n } from '@/providers/i18n-provider';
import { cn } from '@/lib/utils';

export interface DestinationOption {
  id: string;
  code: string;
  name: string;
  /** False when the building has no coordinates: it can be inspected but not routed to. */
  routable: boolean;
}

const MAX_RESULTS = 8;

function normalize(value: string) {
  return value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .trim();
}

/** Type-to-find building picker; choosing a result immediately starts directions. */
export function DestinationSearch({
  options,
  selectedId,
  onSelect,
  className,
}: {
  options: DestinationOption[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  className?: string;
}) {
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();

  // Selections made elsewhere (map pin, deep link) fill the field.
  useEffect(() => {
    const selected = selectedId ? options.find((option) => option.id === selectedId) : undefined;
    setQuery(selected ? selected.name : '');
  }, [selectedId, options]);

  const results = useMemo(() => {
    // A field filled by the current selection should still browse all buildings when opened.
    const selected = selectedId ? options.find((option) => option.id === selectedId) : undefined;
    const q = normalize(query);
    const pool =
      q && query !== selected?.name
        ? options.filter((option) => [option.code, option.name].some((value) => normalize(value).includes(q)))
        : options;
    return pool.slice(0, MAX_RESULTS);
  }, [options, query, selectedId]);

  useEffect(() => {
    setHighlight(0);
  }, [query, open]);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, [open]);

  const choose = (option: DestinationOption) => {
    setQuery(option.name);
    setOpen(false);
    inputRef.current?.blur();
    onSelect(option.id);
  };

  // `useId` output is a stable string: safe in ids and `aria-activedescendant`.
  const optionDomId = (id: string) => `${listId}-${id}`;
  const active = open ? results[highlight] : undefined;

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setOpen(true);
      setHighlight((current) => Math.min(current + 1, Math.max(results.length - 1, 0)));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setHighlight((current) => Math.max(current - 1, 0));
    } else if (event.key === 'Enter') {
      if (active) {
        event.preventDefault();
        choose(active);
      }
    } else if (event.key === 'Escape') {
      setOpen(false);
    }
  };

  return (
    <div ref={rootRef} className={cn('relative', className)}>
      <Search className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
      <input
        ref={inputRef}
        type="text"
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={active ? optionDomId(active.id) : undefined}
        aria-autocomplete="list"
        autoComplete="off"
        spellCheck={false}
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKeyDown}
        placeholder={t({ fr: 'Aller à…', en: 'Go to…', ar: 'إلى أين…' })}
        aria-label={t({ fr: 'Rechercher un bâtiment', en: 'Search a building', ar: 'ابحث عن مبنى' })}
        className="h-9 w-full rounded-md border border-line-strong bg-surface ps-8 pe-7 text-sm text-ink shadow-xs placeholder:text-muted focus:border-brand-500 focus:outline-none"
      />
      {query && (
        <button
          type="button"
          onClick={() => {
            setQuery('');
            setOpen(true);
            inputRef.current?.focus();
          }}
          aria-label={t({ fr: 'Effacer', en: 'Clear', ar: 'مسح' })}
          className="absolute end-1 top-1/2 -translate-y-1/2 rounded p-1 text-muted hover:text-ink"
        >
          <X className="size-3.5" />
        </button>
      )}

      {open && (
        <ul
          id={listId}
          role="listbox"
          aria-label={t({ fr: 'Bâtiments', en: 'Buildings', ar: 'المباني' })}
          className="absolute inset-x-0 top-full z-50 mt-1 max-h-64 overflow-auto rounded-md border border-line bg-surface py-1 shadow-lg animate-fade-in"
        >
          {results.length === 0 ? (
            <li className="px-3 py-2 text-xs text-muted">{t({ fr: 'Aucun bâtiment.', en: 'No building.', ar: 'لا يوجد مبنى.' })}</li>
          ) : (
            results.map((option, index) => (
              <li
                key={option.id}
                id={optionDomId(option.id)}
                role="option"
                aria-selected={option.id === selectedId}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => choose(option)}
                onMouseEnter={() => setHighlight(index)}
                className={cn(
                  'flex cursor-pointer items-center gap-2 px-2 py-1.5 text-sm',
                  index === highlight && 'bg-subtle',
                )}
              >
                <span className="flex size-6 shrink-0 items-center justify-center rounded bg-brand-600 text-[11px] font-bold text-white">
                  {option.code}
                </span>
                <span className="min-w-0 flex-1 truncate text-ink">{option.name}</span>
                {!option.routable && (
                  <span className="shrink-0 text-[10px] text-muted">
                    {t({ fr: 'hors carte', en: 'not on map', ar: 'خارج الخريطة' })}
                  </span>
                )}
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}
