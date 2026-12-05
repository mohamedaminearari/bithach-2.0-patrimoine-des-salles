/**
 * Geographic reference data for the campus map (Université Badji Mokhtar — Annaba).
 *
 * Two kinds of data live here, and the UI always tells them apart:
 *
 * 1. **Verified OpenStreetMap features** (`CAMPUS_SITES`, `OSM_LANDMARKS`): outlines and points copied
 *    from OpenStreetMap (© OpenStreetMap contributors, ODbL), each with its OSM element id so it can
 *    be re-checked at https://www.openstreetmap.org/<osmRef>. Outlines are simplified (≈ 4 m tolerance).
 *    Data snapshot: December 2026.
 *
 * 2. **Approximate demo placements** (`BUILDING_PLACEMENTS`): the R13 buildings stored in the database
 *    (Bloc A, B, C…) have no coordinates. They are pinned at *illustrative* positions inside the
 *    verified Sidi Amar campus outline, keyed by `buildings.code`. Replace `position` with surveyed
 *    coordinates and set `accuracy: 'surveyed'` when real data is available — no other change needed.
 *
 * Buildings created later without an entry here are still listed in the map panel ("sans position").
 */

import type { Tri } from '@/lib/i18n';

/** [latitude, longitude] in WGS 84. */
export type LatLng = [number, number];

export type CampusSiteId = 'sidi-amar' | 'el-bouni' | 'medecine';

export interface CampusSite {
  id: CampusSiteId;
  name: Tri;
  description: Tri;
  center: LatLng;
  zoom: number;
  /** OSM-verified outlines (one or more polygons). */
  outlines: { osmRef: string; label: string; points: LatLng[] }[];
}

export type LandmarkKind = 'amphitheater' | 'admin' | 'library' | 'department' | 'faculty' | 'sports';

export interface OsmLandmark {
  id: string;
  label: Tri;
  kind: LandmarkKind;
  position: LatLng;
  osmRef: string;
  /** Original OSM `name` tag when it differs from the French label. */
  osmName?: string;
}

export interface BuildingPlacement {
  /** Matches `buildings.code` in the database. */
  code: string;
  position: LatLng;
  campusId: CampusSiteId;
  accuracy: 'approximate' | 'surveyed';
}

export const UNIVERSITY_NAME = 'Université Badji Mokhtar — Annaba';

export const DEFAULT_SITE_ID: CampusSiteId = 'sidi-amar';

export const OSM_TILE_URL = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
export const OSM_ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
/** Highest zoom level served by the standard OSM tile layer. */
export const OSM_MAX_ZOOM = 19;

export const osmUrl = (osmRef: string) => `https://www.openstreetmap.org/${osmRef}`;

export const CAMPUS_SITES: CampusSite[] = [
  {
    id: 'sidi-amar',
    name: { fr: 'Campus de Sidi Amar', en: 'Sidi Amar Campus', ar: 'حرم سيدي عمار الجامعي' },
    description: {
      fr: 'Campus principal : rectorat, faculté des sciences, faculté des sciences de l’ingéniorat.',
      en: 'Main campus: rectorate, Faculty of Sciences, Faculty of Engineering Sciences.',
      ar: 'الحرم الرئيسي: رئاسة الجامعة، كلية العلوم، كلية علوم المهندس.',
    },
    center: [36.8133, 7.7172],
    zoom: 16,
    outlines: [
      {
        osmRef: 'way/397372428',
        label: 'Université Badji Mokhtar — Faculté des sciences',
        points: [
          [36.81633, 7.71706], [36.81679, 7.71734], [36.81696, 7.71718], [36.81742, 7.71693], [36.81753, 7.71672],
          [36.81716, 7.71598], [36.81691, 7.71455], [36.8171, 7.71408], [36.81728, 7.71387], [36.81727, 7.71357],
          [36.81751, 7.71308], [36.81766, 7.713], [36.8171, 7.71208], [36.81683, 7.71186], [36.81604, 7.71154],
          [36.81566, 7.71118], [36.81451, 7.71109], [36.81364, 7.71089], [36.81222, 7.71018], [36.81138, 7.71129],
          [36.81124, 7.71136], [36.81073, 7.71225], [36.80892, 7.71588], [36.80881, 7.71668], [36.80884, 7.71712],
          [36.80893, 7.71757], [36.80927, 7.71845], [36.80983, 7.71919], [36.81124, 7.72046], [36.81471, 7.72323],
          [36.81588, 7.7243], [36.81593, 7.72421], [36.81602, 7.72247], [36.81672, 7.72174], [36.81597, 7.72042],
          [36.81593, 7.71991], [36.81616, 7.71938], [36.81611, 7.71933], [36.81635, 7.71849], [36.81616, 7.71837],
          [36.81629, 7.71805], [36.8166, 7.71762], [36.81621, 7.71734],
        ],
      },
      {
        osmRef: 'way/397863352',
        label: 'Faculté des sciences de l’ingéniorat',
        points: [
          [36.82013, 7.72271], [36.82083, 7.72337], [36.82085, 7.72346], [36.82052, 7.72406], [36.8205, 7.7242],
          [36.82084, 7.72504], [36.82032, 7.72646], [36.82015, 7.72639], [36.82012, 7.72649], [36.82, 7.72649],
          [36.81978, 7.72706], [36.81948, 7.72744], [36.81931, 7.72749], [36.81936, 7.72768], [36.82158, 7.72866],
          [36.82243, 7.72489], [36.8215, 7.72366], [36.82032, 7.72239],
        ],
      },
    ],
  },
  {
    id: 'el-bouni',
    name: { fr: 'Pôle Ahmed El-Bouni', en: 'Ahmed El-Bouni Campus', ar: 'القطب الجامعي أحمد البوني' },
    description: {
      fr: 'Pôle universitaire d’El Bouni.',
      en: 'El Bouni university campus.',
      ar: 'القطب الجامعي بالبوني.',
    },
    center: [36.8611, 7.7280],
    zoom: 16,
    outlines: [
      {
        osmRef: 'way/397379059',
        label: 'Université Badji Mokhtar — Pôle Ahmed El-Bouni',
        points: [
          [36.8595, 7.72821], [36.85887, 7.7275], [36.85879, 7.72763], [36.85799, 7.72727], [36.85817, 7.72589],
          [36.858, 7.72573], [36.85794, 7.72518], [36.85829, 7.72503], [36.85845, 7.72505], [36.85856, 7.72481],
          [36.85851, 7.72436], [36.85865, 7.72408], [36.85906, 7.72363], [36.85947, 7.72436], [36.85968, 7.72412],
          [36.85977, 7.7238], [36.85968, 7.72369], [36.85997, 7.72328], [36.86027, 7.72299], [36.86039, 7.72295],
          [36.86125, 7.72373], [36.86201, 7.72416], [36.86259, 7.72468], [36.86285, 7.72502], [36.86306, 7.72548],
          [36.86318, 7.72541], [36.86347, 7.72593], [36.86391, 7.72636], [36.86354, 7.72711], [36.86344, 7.72714],
          [36.86336, 7.72707], [36.86325, 7.72726], [36.86289, 7.72753], [36.86267, 7.72808], [36.86262, 7.72827],
          [36.86274, 7.72875], [36.86206, 7.73067], [36.86173, 7.73303], [36.86121, 7.73276], [36.86045, 7.73184],
          [36.85977, 7.73123], [36.86, 7.73034], [36.85985, 7.72994], [36.85946, 7.72988],
        ],
      },
    ],
  },
  {
    id: 'medecine',
    name: { fr: 'Annaba — Faculté de médecine', en: 'Annaba — Faculty of Medicine', ar: 'عنابة — كلية الطب' },
    description: {
      fr: 'Site du centre-ville d’Annaba.',
      en: 'Downtown Annaba site.',
      ar: 'موقع وسط مدينة عنابة.',
    },
    center: [36.9122, 7.748],
    zoom: 17,
    outlines: [
      {
        osmRef: 'way/378148713',
        label: 'Faculté de médecine',
        points: [
          [36.91081, 7.74889], [36.9123, 7.74793], [36.91208, 7.74776], [36.91218, 7.7477], [36.91215, 7.74733],
          [36.91225, 7.74711], [36.91204, 7.747], [36.91189, 7.74661], [36.91196, 7.74658], [36.91206, 7.74665],
          [36.91225, 7.74645], [36.9125, 7.74649], [36.91272, 7.74664], [36.91278, 7.74762], [36.91273, 7.74768],
          [36.91285, 7.74803], [36.91345, 7.74777], [36.91371, 7.74886], [36.91192, 7.74954],
        ],
      },
    ],
  },
];

/** Named campus features present in OpenStreetMap (reference only — not managed by R13). */
export const OSM_LANDMARKS: OsmLandmark[] = [
  {
    id: 'rectorat',
    label: { fr: 'Rectorat', en: 'Rectorate', ar: 'رئاسة الجامعة' },
    kind: 'admin',
    position: [36.81417, 7.72031],
    osmRef: 'way/302569864',
  },
  {
    id: 'amphis-456',
    label: { fr: 'Amphithéâtres 4, 5 et 6', en: 'Lecture halls 4, 5 and 6', ar: 'المدرجات 4 و5 و6' },
    kind: 'amphitheater',
    position: [36.80967, 7.71767],
    osmRef: 'way/397372441',
    osmName: 'المدرجات 4،5،6',
  },
  {
    id: 'bibliotheque-centrale',
    label: { fr: 'Bibliothèque centrale', en: 'Central library', ar: 'المكتبة المركزية' },
    kind: 'library',
    position: [36.81175, 7.71888],
    osmRef: 'node/4767093821',
    osmName: 'المكتبة المركزية للجامعة',
  },
  {
    id: 'faculte-ingeniorat',
    label: { fr: 'Faculté des sciences de l’ingéniorat', en: 'Faculty of Engineering Sciences', ar: 'كلية علوم المهندس' },
    kind: 'faculty',
    position: [36.81135, 7.71648],
    osmRef: 'node/6787377164',
    osmName: 'كلية علوم المهندس',
  },
  {
    id: 'dept-informatique',
    label: { fr: 'Département d’informatique', en: 'Computer Science Department', ar: 'قسم الإعلام الآلي' },
    kind: 'department',
    position: [36.81394, 7.71775],
    osmRef: 'way/397372494',
  },
  {
    id: 'dept-physique',
    label: { fr: 'Département de physique', en: 'Physics Department', ar: 'قسم الفيزياء' },
    kind: 'department',
    position: [36.81492, 7.71946],
    osmRef: 'node/6787377158',
  },
  {
    id: 'dept-chimie',
    label: { fr: 'Département de chimie', en: 'Chemistry Department', ar: 'قسم الكيمياء' },
    kind: 'department',
    position: [36.81415, 7.71686],
    osmRef: 'node/6787377161',
    osmName: 'قسم الكيمياء',
  },
  {
    id: 'dept-biologie',
    label: { fr: 'Département de biologie', en: 'Biology Department', ar: 'قسم البيولوجيا' },
    kind: 'department',
    position: [36.81697, 7.71329],
    osmRef: 'way/397372426',
  },
  {
    id: 'salle-omnisports',
    label: { fr: 'Salle omnisports', en: 'Omnisports hall', ar: 'القاعة متعددة الرياضات' },
    kind: 'sports',
    position: [36.81667, 7.71834],
    osmRef: 'node/3616980499',
  },
];

/**
 * APPROXIMATE DEMO POSITIONS for the R13 demo buildings (seed codes A, B, C).
 * They sit inside the verified Sidi Amar campus outline but do NOT correspond to surveyed
 * building footprints. Update with real coordinates when available.
 */
export const BUILDING_PLACEMENTS: BuildingPlacement[] = [
  { code: 'A', position: [36.8108, 7.7178], campusId: 'sidi-amar', accuracy: 'approximate' },
  { code: 'B', position: [36.8125, 7.715], campusId: 'sidi-amar', accuracy: 'approximate' },
  { code: 'C', position: [36.8146, 7.7165], campusId: 'sidi-amar', accuracy: 'approximate' },
];

export function findPlacement(code: string): BuildingPlacement | undefined {
  return BUILDING_PLACEMENTS.find((p) => p.code === code);
}

export function findSite(id: CampusSiteId): CampusSite {
  return CAMPUS_SITES.find((s) => s.id === id) ?? CAMPUS_SITES[0];
}
