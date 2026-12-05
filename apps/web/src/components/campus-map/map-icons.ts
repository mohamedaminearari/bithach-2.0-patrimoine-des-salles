import L from 'leaflet';
import type { LandmarkKind } from '@/features/campus-map/campus-data';
import type { MapBuilding } from '@/features/campus-map/utils';

/**
 * Leaflet marker icons built as `divIcon`s (HTML + CSS from globals.css, "Campus map" section).
 * No image assets are involved, so the classic bundler issue with Leaflet's default
 * `marker-icon.png` paths cannot occur.
 */

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export function buildingIcon(b: MapBuilding, selected: boolean): L.DivIcon {
  const kind = b.amphitheaterCount > 0 ? 'amphitheater' : 'building';
  const alert = b.maintenanceRoomCount > 0 ? '<span class="campus-pin__alert" aria-hidden="true"></span>' : '';
  return L.divIcon({
    className: 'campus-marker',
    iconSize: [34, 42],
    iconAnchor: [17, 42],
    tooltipAnchor: [0, -40],
    html:
      `<div class="campus-pin" data-kind="${kind}" data-selected="${selected}">` +
      `<span class="campus-pin__tip" aria-hidden="true"></span>` +
      `<span class="campus-pin__body">${escapeHtml(b.code)}</span>${alert}` +
      `<span class="campus-pin__label">${escapeHtml(b.shortName)}</span>` +
      `</div>`,
  });
}

/** 24×24 stroke glyphs (same visual language as the lucide icons used elsewhere). */
const GLYPHS: Record<LandmarkKind, string> = {
  amphitheater: '<path d="M3 19a9 9 0 0 1 18 0"/><path d="M7 19a5 5 0 0 1 10 0"/><path d="M11 19a1 1 0 0 1 2 0"/>',
  admin: '<path d="M3 21h18"/><path d="M6 18v-7"/><path d="M10 18v-7"/><path d="M14 18v-7"/><path d="M18 18v-7"/><path d="M12 3 20 8H4z"/>',
  library: '<path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20"/>',
  department: '<rect x="5" y="3" width="14" height="18" rx="1"/><path d="M9 7h1M14 7h1M9 11h1M14 11h1M9 15h1M14 15h1"/>',
  faculty: '<path d="M22 10 12 5 2 10l10 5 10-5z"/><path d="M6 12v5c3 2 9 2 12 0v-5"/>',
  sports: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a14 14 0 0 1 0 18"/><path d="M12 3a14 14 0 0 0 0 18"/>',
};

export function landmarkIcon(kind: LandmarkKind): L.DivIcon {
  return L.divIcon({
    className: 'campus-marker',
    iconSize: [26, 26],
    iconAnchor: [13, 13],
    tooltipAnchor: [0, -14],
    popupAnchor: [0, -12],
    html:
      `<div class="campus-landmark" data-kind="${kind}">` +
      `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${GLYPHS[kind]}</svg>` +
      `</div>`,
  });
}

/** Clickable campus name shown at city-level zoom. */
export function siteIcon(name: string, active: boolean): L.DivIcon {
  return L.divIcon({
    className: 'campus-marker',
    iconSize: [0, 0],
    iconAnchor: [0, 0],
    html: `<div class="campus-site" data-active="${active}"><span class="campus-site__dot" aria-hidden="true"></span>${escapeHtml(name)}</div>`,
  });
}

/** Live GPS position: a pulsing blue dot (styles in globals.css, "Campus map" section). */
export function userIcon(): L.DivIcon {
  return L.divIcon({
    className: 'campus-marker',
    iconSize: [18, 18],
    iconAnchor: [9, 9],
    tooltipAnchor: [0, -12],
    html:
      '<div class="campus-user">' +
      '<span class="campus-user__pulse" aria-hidden="true"></span>' +
      '<span class="campus-user__dot" aria-hidden="true"></span>' +
      '</div>',
  });
}
