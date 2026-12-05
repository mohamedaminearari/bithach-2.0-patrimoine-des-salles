import { z, type ZodType } from 'zod';
import {
  availabilityCheckSchema,
  availabilityQuerySchema,
  bookingSeriesCreateSchema,
  bookingApproveSchema,
  bookingArbitrateSchema,
  bookingCancelSchema,
  bookingCreateSchema,
  bookingRefuseSchema,
  bookingRelocateSchema,
  externalBookingCreateSchema,
  seriesOccurrenceResolveSchema,
  loginSchema,
  maintenanceAcceptSchema,
  maintenanceCompleteSchema,
  maintenancePlanSchema,
  maintenanceStartSchema,
  maintenanceTicketCreateSchema,
  maintenanceTicketUpdateSchema,
  priorityRulesUpdateSchema,
  registerSchema,
  roomCreateSchema,
  roomEquipmentUpdateSchema,
  roomUpdateSchema,
  userRoleUpdateSchema,
  assignmentPlanCreateSchema,
  assignmentPublishSchema,
  bookingUsageSchema,
  calendarImportSchema,
  clockAdvanceSchema,
  derogationCreateSchema,
  exchangeCreateSchema,
  exchangeResponseSchema,
  externalCancelSchema,
  inventoryCreateSchema,
  inventoryMoveSchema,
  inventoryUpdateSchema,
  openingHoursUpdateSchema,
  r2CallEventsSchema,
  roomAssignmentUpdateSchema,
  ruleSettingsUpdateSchema,
  timetableGridUpdateSchema,
  ERROR_CODES,
} from '@r13/shared';

/**
 * OpenAPI 3.1 document. Request bodies are generated from the very Zod schemas used for
 * validation (z.toJSONSchema), so the documentation cannot drift from the implementation.
 */
const schema = (s: ZodType) => z.toJSONSchema(s, { io: 'input', unrepresentable: 'any' }) as Record<string, unknown>;

type Auth = 'bearer' | 'apiKey' | 'bearerOrApiKey' | 'none';

interface OpOptions {
  auth?: Auth;
  body?: ZodType;
  multipart?: Record<string, unknown>;
  /** Path parameters: a name (UUID) or a full parameter definition. */
  params?: (string | { name: string; description?: string; schema: Record<string, unknown> })[];
  query?: { name: string; description?: string; required?: boolean; schema?: Record<string, unknown> }[];
  responses?: Record<string, string>;
  description?: string;
  /** The 200 response is a downloaded document (PDF or CSV) instead of JSON. */
  file?: boolean;
  /** Accepts the `Idempotency-Key` header. */
  idempotent?: boolean;
}

const security = (auth: Auth) =>
  auth === 'none'
    ? []
    : auth === 'apiKey'
      ? [{ apiKeyAuth: [] }]
      : auth === 'bearerOrApiKey'
        ? [{ bearerAuth: [] }, { apiKeyAuth: [] }]
        : [{ bearerAuth: [] }];

function op(tag: string, summary: string, o: OpOptions = {}) {
  const parameters = [
    ...(o.params ?? []).map((p) =>
      typeof p === 'string'
        ? { name: p, in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }
        : { in: 'path', required: true, ...p },
    ),
    ...(o.query ?? []).map((q) => ({ in: 'query', required: q.required ?? false, schema: q.schema ?? { type: 'string' }, ...q })),
    ...(o.idempotent
      ? [{ name: 'Idempotency-Key', in: 'header', required: false, description: 'Clé de rejeu (égale à externalRef / seriesRef) : un rejeu ne crée rien de plus', schema: { type: 'string' } }]
      : []),
  ];
  const responses: Record<string, unknown> = {};
  for (const [code, description] of Object.entries(o.responses ?? { 200: 'Succès' })) {
    responses[code] = { description, content: { 'application/json': { schema: { $ref: code.startsWith('2') ? '#/components/schemas/Success' : '#/components/schemas/Error' } } } };
  }
  if (o.file) {
    responses['200'] = {
      description: 'Document téléchargé (Content-Disposition: attachment)',
      content: { 'application/pdf': { schema: { type: 'string', format: 'binary' } }, 'text/csv': { schema: { type: 'string', description: 'UTF-8 avec BOM, séparateur « ; »' } } },
    };
  }
  responses['401'] ??= { description: 'Non authentifié', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } };
  responses['400'] ??= { description: 'Données invalides (VALIDATION_ERROR)', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } };
  return {
    tags: [tag],
    summary,
    ...(o.description ? { description: o.description } : {}),
    security: security(o.auth ?? 'bearer'),
    ...(parameters.length ? { parameters } : {}),
    ...(o.body ? { requestBody: { required: true, content: { 'application/json': { schema: schema(o.body) } } } } : {}),
    ...(o.multipart ? { requestBody: { required: true, content: { 'multipart/form-data': { schema: o.multipart } } } } : {}),
    responses,
  };
}

const pagination = [
  { name: 'page', schema: { type: 'integer', minimum: 1, default: 1 } },
  { name: 'pageSize', schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 } },
];
const format = [{ name: 'format', schema: { type: 'string', enum: ['pdf', 'csv'], default: 'pdf' } }];
const dashboardQuery = [
  { name: 'from', schema: { type: 'string', format: 'date-time' } },
  { name: 'to', schema: { type: 'string', format: 'date-time' } },
  { name: 'facultyId', schema: { type: 'string', format: 'uuid' }, description: 'Rectorat uniquement (ignoré sinon)' },
  { name: 'departmentId', schema: { type: 'string', format: 'uuid' }, description: 'N2 / N3 (un chef de département voit le sien)' },
];
const range = [
  { name: 'from', required: true, schema: { type: 'string', format: 'date-time' } },
  { name: 'to', required: true, schema: { type: 'string', format: 'date-time' } },
];
const calendarFilters = [
  ...range,
  { name: 'buildingId', schema: { type: 'string', format: 'uuid' } },
  { name: 'roomId', schema: { type: 'string', format: 'uuid' } },
  { name: 'departmentId', schema: { type: 'string', format: 'uuid' } },
  { name: 'roomType', description: 'Liste séparée par des virgules' },
  { name: 'bookingType', description: 'Liste séparée par des virgules' },
  { name: 'status', description: 'Liste séparée par des virgules (défaut : confirmed,requested,pending_arbitration)' },
  { name: 'includeMaintenance', schema: { type: 'boolean', default: true } },
];

export function buildOpenApiDocument(serverUrl: string) {
  return {
    openapi: '3.1.0',
    info: {
      title: 'R13 — Patrimoine et occupation des salles',
      version: '2.0.0',
      description:
        "API du module R13 (PUI). Réponses : `{ data, meta? }` en succès, `{ error: { code, message, details? } }` en erreur.\n\n" +
        "Les modules externes (R2 emploi du temps, R6 événements scientifiques) s'authentifient avec l'en-tête `X-API-Key` " +
        'et utilisent `/availability` et `/external/bookings`, soumis aux mêmes règles métier que l’interface web ' +
        "(capacité, équipements, conflits, priorités, arbitrage).\n\n" +
        'CDC V2.0 : AP-01 `GET /external/rooms` (salles accessibles par entité et semestre), AP-02 `/availability/check` ' +
        '(statut libre / réservé / maintenance / fermé / férié / vacances avec la règle), AP-03 `/external/bookings` + ' +
        '`/external/bookings/{ref}/cancel` (idempotents via `Idempotency-Key`), W4 `/external/booking-series`, RG-11 ' +
        '`/external/attendance`. Une règle refusée renvoie `details.rule` (RG-xx) et, si utile, `details.alternatives`.\n\n' +
        "Codes d'erreur : " +
        Object.values(ERROR_CODES).map((c) => `\`${c}\``).join(', '),
    },
    servers: [{ url: serverUrl }],
    components: {
      securitySchemes: {
        bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
        apiKeyAuth: { type: 'apiKey', in: 'header', name: 'X-API-Key' },
      },
      schemas: {
        Success: {
          type: 'object',
          properties: {
            data: {},
            meta: {
              type: 'object',
              properties: { page: { type: 'integer' }, pageSize: { type: 'integer' }, total: { type: 'integer' }, totalPages: { type: 'integer' } },
            },
          },
        },
        Error: {
          type: 'object',
          required: ['error'],
          properties: {
            error: {
              type: 'object',
              required: ['code', 'message'],
              properties: {
                code: { type: 'string', enum: Object.values(ERROR_CODES) },
                message: { type: 'string' },
                details: { description: 'Détails : champs invalides, conflits, alternatives proposées…' },
              },
            },
          },
        },
      },
    },
    tags: [
      { name: 'Auth' },
      { name: 'Bâtiments & salles' },
      { name: 'Réservations' },
      { name: 'Calendrier' },
      { name: 'Maintenance' },
      { name: 'Notifications' },
      { name: 'Disponibilité (API externe)' },
      { name: 'Administration' },
      { name: 'Calendrier universitaire & règles' },
      { name: 'Attribution des salles (M2 / W1)' },
      { name: 'Inventaire (RG-15)' },
      { name: 'Tableaux de bord (M9)' },
      { name: 'Éditions (M8)' },
      { name: 'Échanges département / faculté' },
    ],
    paths: {
      '/auth/login': { post: op('Auth', 'Connexion (refresh token en cookie HttpOnly)', { auth: 'none', body: loginSchema, responses: { 200: 'Session ouverte', 401: 'INVALID_CREDENTIALS', 429: 'RATE_LIMITED' } }) },
      '/auth/register': { post: op('Auth', 'Inscription (compte étudiant)', { auth: 'none', body: registerSchema, responses: { 201: 'Compte créé', 409: 'EMAIL_TAKEN' } }) },
      '/auth/refresh': { post: op('Auth', 'Rotation du refresh token (cookie r13_rt)', { auth: 'none', responses: { 200: 'Nouveau jeton d’accès' } }) },
      '/auth/logout': { post: op('Auth', 'Déconnexion (révocation du refresh token)', { auth: 'none', responses: { 204: 'Déconnecté' } }) },
      '/auth/me': { get: op('Auth', 'Utilisateur courant') },

      '/buildings': { get: op('Bâtiments & salles', 'Liste des bâtiments avec compteurs') },
      '/buildings/{id}': { get: op('Bâtiments & salles', 'Détail d’un bâtiment', { params: ['id'], responses: { 200: 'Bâtiment', 404: 'NOT_FOUND' } }) },
      '/departments': { get: op('Bâtiments & salles', 'Départements') },
      '/equipment': { get: op('Bâtiments & salles', 'Catalogue des équipements') },
      '/rooms': {
        get: op('Bâtiments & salles', 'Recherche multicritère de salles', {
          query: [
            ...pagination,
            { name: 'q' },
            { name: 'buildingId', schema: { type: 'string', format: 'uuid' } },
            { name: 'departmentId', schema: { type: 'string', format: 'uuid' } },
            { name: 'type', description: 'lecture_hall,tutorial_room,…' },
            { name: 'status', description: 'available,maintenance,inactive' },
            { name: 'minCapacity', schema: { type: 'integer' } },
            { name: 'equipment', description: 'projector,air_conditioning,…' },
            { name: 'availableFrom', schema: { type: 'string', format: 'date-time' } },
            { name: 'availableTo', schema: { type: 'string', format: 'date-time' } },
            { name: 'onlyAvailable', schema: { type: 'boolean' } },
            { name: 'sort', schema: { type: 'string', enum: ['code', 'name', 'capacity', 'building', 'type'] } },
            { name: 'order', schema: { type: 'string', enum: ['asc', 'desc'] } },
          ],
        }),
        post: op('Bâtiments & salles', 'Créer une salle (gestionnaires, dans leur périmètre)', { body: roomCreateSchema, responses: { 201: 'Salle créée', 403: 'FORBIDDEN' } }),
      },
      '/rooms/{id}': {
        get: op('Bâtiments & salles', 'Détail d’une salle', { params: ['id'] }),
        patch: op('Bâtiments & salles', 'Modifier une salle', { params: ['id'], body: roomUpdateSchema, responses: { 200: 'Salle', 403: 'FORBIDDEN' } }),
      },
      '/rooms/{id}/equipment': {
        get: op('Bâtiments & salles', 'Équipements d’une salle', { params: ['id'] }),
        put: op('Bâtiments & salles', 'Remplacer les équipements', { params: ['id'], body: roomEquipmentUpdateSchema }),
      },

      '/bookings': {
        get: op('Réservations', 'Réservations visibles (propres + périmètre de gestion)', {
          query: [...pagination, { name: 'status' }, { name: 'bookingType' }, { name: 'roomId' }, { name: 'buildingId' }, { name: 'from' }, { name: 'to' }, { name: 'q' }, { name: 'flagged', schema: { type: 'boolean' } }],
        }),
        post: op('Réservations', 'Demander une réservation', {
          body: bookingCreateSchema,
          description:
            "201 si confirmée, 202 si soumise à validation (`requested`) ou à arbitrage (`pending_arbitration`). " +
            'En cas de conflit : 409 `BOOKING_CONFLICT` avec `details.conflicts` et `details.alternatives`.',
          responses: { 201: 'Confirmée', 202: 'En attente (validation ou arbitrage)', 409: 'BOOKING_CONFLICT / ROOM_BLOCKED / ROOM_UNAVAILABLE', 422: 'CAPACITY_EXCEEDED / EQUIPMENT_MISSING / DURATION_EXCEEDED' },
        }),
      },
      '/bookings/my': { get: op('Réservations', 'Mes réservations (historique)', { query: pagination }) },
      '/bookings/suggestions': {
        get: op('Réservations', 'Suggestions de salles/créneaux', {
          query: [{ name: 'startsAt', required: true }, { name: 'endsAt', required: true }, { name: 'headcount', required: true }, { name: 'roomId' }, { name: 'requiredEquipment' }],
        }),
      },
      '/bookings/arbitrations': { get: op('Réservations', 'File d’arbitrage (périmètre de l’arbitre)', { query: [{ name: 'status', schema: { type: 'string', enum: ['pending', 'resolved', 'all'] } }] }) },
      '/bookings/{id}': { get: op('Réservations', 'Détail, permissions et historique', { params: ['id'] }) },
      '/bookings/{id}/cancel': { patch: op('Réservations', 'Annuler', { params: ['id'], body: bookingCancelSchema }) },
      '/bookings/{id}/approve': { post: op('Réservations', 'Valider une demande', { params: ['id'], body: bookingApproveSchema, responses: { 200: 'Validée', 409: 'Conflit' } }) },
      '/bookings/{id}/refuse': { post: op('Réservations', 'Refuser une demande', { params: ['id'], body: bookingRefuseSchema }) },
      '/bookings/{id}/arbitrate': { post: op('Réservations', 'Rendre un arbitrage de priorité', { params: ['id'], body: bookingArbitrateSchema, responses: { 200: 'Arbitrage rendu', 403: 'Hors périmètre' } }) },
      '/bookings/{id}/relocate': { post: op('Réservations', 'Déplacer vers une autre salle', { params: ['id'], body: bookingRelocateSchema }) },
      '/bookings/{id}/usage': {
        post: op('Réservations', 'RG-11 — déclarer l’utilisation réelle (hors séances EDT, après le début)', { params: ['id'], body: bookingUsageSchema, responses: { 200: 'Déclarée', 403: 'Ni titulaire ni gestionnaire', 409: 'Séance EDT ou pas encore commencée' } }),
      },
      '/bookings/{id}/alternatives': { get: op('Réservations', 'Alternatives compatibles (salles et créneaux)', { params: ['id'], query: [{ name: 'limit', schema: { type: 'integer' } }] }) },

      '/calendar': { get: op('Calendrier', 'Occupation (réservations + blocages maintenance)', { query: calendarFilters }) },
      '/calendar/rooms/{id}': { get: op('Calendrier', 'Calendrier d’une salle', { params: ['id'], query: range }) },
      '/calendar/buildings/{id}': { get: op('Calendrier', 'Calendrier d’un bâtiment', { params: ['id'], query: range }) },

      '/maintenance/tickets': {
        get: op('Maintenance', 'Tickets visibles', {
          query: [
            ...pagination,
            { name: 'status' },
            { name: 'urgency', description: 'urgent,important,normal (RG-12 : 24 h / 72 h / 7 j)' },
            { name: 'roomId' },
            { name: 'mine', schema: { type: 'boolean' } },
            { name: 'overdue', schema: { type: 'boolean' } },
            { name: 'recurrent', schema: { type: 'boolean' } },
            { name: 'sort', schema: { type: 'string', enum: ['createdAt', 'urgency', 'status', 'updatedAt', 'dueAt'] } },
            { name: 'q' },
          ],
        }),
        post: op('Maintenance', 'Signaler une panne (photos jointes possibles)', {
          multipart: {
            ...schema(maintenanceTicketCreateSchema),
            properties: {
              ...((schema(maintenanceTicketCreateSchema).properties as Record<string, unknown>) ?? {}),
              photos: { type: 'array', items: { type: 'string', format: 'binary' }, maxItems: 5 },
            },
          },
          responses: { 201: 'Ticket créé', 413: 'PAYLOAD_TOO_LARGE', 415: 'UNSUPPORTED_MEDIA_TYPE' },
        }),
      },
      '/maintenance/tickets/{id}': {
        get: op('Maintenance', 'Détail : interventions, pièces jointes, chronologie, réservations impactées', { params: ['id'] }),
        patch: op('Maintenance', 'Qualifier, assigner, devis, avancement, annuler, commenter', { params: ['id'], body: maintenanceTicketUpdateSchema }),
      },
      '/maintenance/tickets/{id}/attachments': { post: op('Maintenance', 'Ajouter des photos', { params: ['id'], multipart: { type: 'object', properties: { photos: { type: 'array', items: { type: 'string', format: 'binary' } } } } }) },
      '/maintenance/tickets/{id}/plan': { post: op('Maintenance', 'Planifier l’intervention (bloque la salle, signale les réservations impactées)', { params: ['id'], body: maintenancePlanSchema }) },
      '/maintenance/tickets/{id}/start': { post: op('Maintenance', 'Démarrer (salle en maintenance)', { params: ['id'], body: maintenanceStartSchema }) },
      '/maintenance/tickets/{id}/complete': { post: op('Maintenance', 'Terminer les travaux', { params: ['id'], body: maintenanceCompleteSchema }) },
      '/maintenance/tickets/{id}/accept': { post: op('Maintenance', 'Réceptionner (libère la salle)', { params: ['id'], body: maintenanceAcceptSchema }) },
      '/maintenance/rooms/{id}/history': { get: op('Maintenance', 'Historique de maintenance d’une salle', { params: ['id'] }) },
      '/maintenance/attachments/{id}/url': { get: op('Maintenance', 'URL signée temporaire de téléchargement', { params: ['id'] }) },

      '/notifications': { get: op('Notifications', 'Mes notifications', { query: [...pagination, { name: 'unread', schema: { type: 'boolean' } }] }) },
      '/notifications/unread-count': { get: op('Notifications', 'Nombre de notifications non lues') },
      '/notifications/read-all': { post: op('Notifications', 'Tout marquer comme lu') },
      '/notifications/{id}/read': { patch: op('Notifications', 'Marquer comme lue', { params: ['id'], responses: { 204: 'OK' } }) },

      '/availability': {
        get: op('Disponibilité (API externe)', 'Salles libres sur un créneau', {
          auth: 'bearerOrApiKey',
          query: [
            { name: 'startsAt', required: true, schema: { type: 'string', format: 'date-time' } },
            { name: 'endsAt', required: true, schema: { type: 'string', format: 'date-time' } },
            { name: 'minCapacity', schema: { type: 'integer' } },
            { name: 'equipment' },
            { name: 'type' },
            { name: 'buildingId', schema: { type: 'string', format: 'uuid' } },
            { name: 'roomId', schema: { type: 'string', format: 'uuid' } },
            { name: 'limit', schema: { type: 'integer', maximum: 200 } },
          ],
          description: `Schéma de validation : ${JSON.stringify(schema(availabilityQuerySchema).required ?? [])}`,
        }),
      },
      '/availability/check': {
        post: op('Disponibilité (API externe)', 'Vérification groupée salles × créneaux', {
          auth: 'bearerOrApiKey',
          body: availabilityCheckSchema,
          description: 'Retourne pour chaque combinaison `available`, `reasons` (BOOKED, MAINTENANCE_BLOCK, ROOM_UNDER_MAINTENANCE…) et les intervalles occupés.',
        }),
      },
      '/external/bookings': {
        post: op('Disponibilité (API externe)', 'AP-03 — créer une réservation depuis un module externe (idempotent via externalRef / Idempotency-Key)', {
          auth: 'apiKey',
          idempotent: true,
          description: 'R2 (canal EDT) indique `departmentCode` : la salle doit être attribuée au département (RG-02) ; EMD → capacité d’examen (RG-07).',
          body: externalBookingCreateSchema,
          responses: { 201: 'Confirmée', 202: 'En attente (validation/arbitrage)', 200: 'Rejeu idempotent', 409: 'BOOKING_CONFLICT (+ alternatives)' },
        }),
      },
      '/external/booking-series': {
        post: op('Séries récurrentes (R2 → N1)', 'W4 — soumettre une série hebdomadaire du semestre (succès partiel)', {
          auth: 'apiKey',
          idempotent: true,
          body: bookingSeriesCreateSchema,
          description:
            'Génère les dates hebdomadaires (heure locale ' + "`APP_TIMEZONE`" + ', dates exclues ignorées) et réserve chaque occurrence ' +
            'avec le moteur habituel, dans une transaction par occurrence. Réponse : la série, un `summary` et chaque occurrence ' +
            '(`confirmed`, `requested`, `pending_arbitration` ou `unresolved` avec `lastError.code` et `lastError.details.alternatives`). ' +
            'Un rejeu identique du même `seriesRef` est idempotent (200, `replayed: true`). ' +
            'V2 : les jours fériés et vacances sont sautés avec leur libellé (`result.skipped`), la grille Ramadan du département ' +
            'est appliquée (`adjustment`), et la réponse sépare `result.booked`, `pendingArbitration`, `skipped`, `conflicts` (avec alternatives).',
          responses: {
            201: 'Série créée (succès total ou partiel)',
            200: 'Rejeu idempotent',
            403: 'BOOKING_TYPE_NOT_ALLOWED',
            404: 'Salle introuvable',
            409: 'seriesRef déjà utilisée avec une autre définition',
            422: 'OUTSIDE_OPENING_HOURS, SERIES_TOO_LONG, DURATION_EXCEEDED',
          },
        }),
        get: op('Séries récurrentes (R2 → N1)', 'Lister les séries (les siennes ; toutes avec le droit series:resolve)', {
          auth: 'apiKey',
          query: [
            ...pagination,
            { name: 'seriesRef' },
            { name: 'hasUnresolved', description: 'File de travail N1 : séries ayant une occurrence future à résoudre', schema: { type: 'boolean' } },
          ],
        }),
      },
      '/external/booking-series/{id}': {
        get: op('Séries récurrentes (R2 → N1)', 'Détail d’une série et état de chaque occurrence', {
          auth: 'apiKey',
          params: ['id'],
          responses: { 200: 'Succès', 403: 'Série d’un autre module', 404: 'Série introuvable' },
        }),
      },
      '/external/booking-series/{id}/conflicts': {
        get: op('Séries récurrentes (R2 → N1)', 'Occurrences futures à résoudre, avec alternatives recalculées', {
          auth: 'apiKey',
          params: ['id'],
          query: [{ name: 'limit', description: 'Salles alternatives par occurrence (1–10)', schema: { type: 'integer', default: 5 } }],
        }),
      },
      '/external/booking-series/{id}/occurrences/{index}/resolve': {
        post: op('Séries récurrentes (R2 → N1)', 'Résoudre une occurrence : autre salle et/ou autre créneau', {
          auth: 'apiKey',
          params: ['id', { name: 'index', description: 'Rang de l’occurrence dans la série (1 = première date)', schema: { type: 'integer', minimum: 1 } }],
          body: seriesOccurrenceResolveSchema,
          description:
            'Réserve l’occurrence avec le moteur habituel, au nom du compte propriétaire de la série. ' +
            'Sans `startsAt`/`endsAt`, le créneau prévu est conservé. En cas d’échec, l’erreur (409 + alternatives, 422…) ' +
            'est renvoyée et enregistrée sur l’occurrence.',
          responses: {
            200: 'Occurrence réservée (ou en arbitrage)',
            403: 'Ni propriétaire ni droit series:resolve',
            404: 'Série ou occurrence introuvable',
            409: 'Occurrence déjà réservée, BOOKING_CONFLICT, ROOM_BLOCKED…',
            422: 'CAPACITY_EXCEEDED, EQUIPMENT_MISSING, BOOKING_IN_PAST…',
          },
        }),
      },

      '/external/bookings/{ref}/cancel': {
        post: op('Disponibilité (API externe)', 'AP-03 — annuler une réservation du module (par id ou clé de requête), rejouable', {
          auth: 'apiKey',
          params: [{ name: 'ref', description: 'Identifiant ou externalRef', schema: { type: 'string' } }],
          body: externalCancelSchema,
          responses: { 200: 'Annulée (ou déjà annulée : replayed)', 404: 'Réservation inconnue de ce module' },
        }),
      },
      '/external/rooms': {
        get: op('Disponibilité (API externe)', 'AP-01 — salles accessibles à une entité pour un semestre', {
          auth: 'apiKey',
          query: [
            { name: 'departmentCode' },
            { name: 'departmentId', schema: { type: 'string', format: 'uuid' } },
            { name: 'facultyId', schema: { type: 'string', format: 'uuid' } },
            { name: 'central', schema: { type: 'boolean' }, description: 'Salles centrales du rectorat (R6)' },
            { name: 'semesterCode', description: 'Défaut : semestre en cours' },
          ],
          description: 'Une seule entité. Pour un département : salles attribuées et créneaux hebdomadaires des amphis partagés de l’attribution publiée.',
        }),
      },
      '/external/attendance': {
        post: op('Disponibilité (API externe)', 'RG-11 — R2 transmet l’ouverture de l’appel de ses séances', { auth: 'apiKey', body: r2CallEventsSchema, responses: { 200: 'recorded / duplicates / unknown', 403: 'Canal EDT requis' } }),
      },
      '/external/occupancy': {
        get: op('Disponibilité (API externe)', 'Taux d’occupation réservé et réel (même moteur que les tableaux de bord)', {
          auth: 'apiKey',
          query: [...range, { name: 'roomId', schema: { type: 'string', format: 'uuid' } }, { name: 'buildingId', schema: { type: 'string', format: 'uuid' } }, { name: 'departmentId', schema: { type: 'string', format: 'uuid' } }, { name: 'facultyId', schema: { type: 'string', format: 'uuid' } }],
        }),
      },

      '/settings/rules': { get: op('Calendrier universitaire & règles', 'Valeurs chiffrées des règles (RG-05, RG-07, RG-10, RG-12, RG-13)') },
      '/settings/clock': { get: op('Calendrier universitaire & règles', 'Horloge de l’application (heure, avance, activation)') },
      '/admin/rule-settings': { put: op('Calendrier universitaire & règles', 'Modifier les règles chiffrées (rectorat, tracé RG-16)', { body: ruleSettingsUpdateSchema, responses: { 200: 'Règles', 403: 'FORBIDDEN' } }) },
      '/admin/clock/advance': {
        post: op('Calendrier universitaire & règles', 'Avancer l’horloge de démonstration et lancer les traitements (relances 48 h, escalades)', {
          body: clockAdvanceSchema,
          description: 'N2 / N3, si `DEMO_CLOCK_ENABLED`. Les contrôles de réservation restent à l’heure réelle.',
          responses: { 200: 'Horloge et résultats des traitements', 403: 'FORBIDDEN / DEMO_CLOCK_DISABLED' },
        }),
      },
      '/admin/clock/reset': { post: op('Calendrier universitaire & règles', 'Remettre l’horloge à l’heure réelle') },
      '/admin/jobs/run': { post: op('Calendrier universitaire & règles', 'Lancer les traitements planifiés maintenant') },
      '/admin/university-calendar': { put: op('Calendrier universitaire & règles', 'Importer le calendrier universitaire (fichier du kit, rectorat)', { body: calendarImportSchema }) },
      '/university/calendar': { get: op('Calendrier universitaire & règles', 'Semestres, fériés, vacances, examens, Ramadan (aussi pour R2 par clé API)', { auth: 'bearerOrApiKey', query: [{ name: 'from' }, { name: 'to' }] }) },
      '/university/semesters': { get: op('Calendrier universitaire & règles', 'Semestres', { auth: 'bearerOrApiKey' }) },
      '/university/derogations': {
        get: op('Calendrier universitaire & règles', 'Dérogations accordées', { query: [{ name: 'from' }, { name: 'to' }] }),
        post: op('Calendrier universitaire & règles', 'RG-04 — accorder une dérogation (doyen / SG de la faculté, rectorat)', { body: derogationCreateSchema, responses: { 201: 'Accordée', 400: 'Date non fermée', 403: 'Hors périmètre' } }),
      },
      '/university/buildings/{id}/opening-hours': {
        get: op('Calendrier universitaire & règles', 'RG-05 — horaires du bâtiment', { params: ['id'] }),
        put: op('Calendrier universitaire & règles', 'RG-05 — modifier les horaires (gestionnaires du registre)', { params: ['id'], body: openingHoursUpdateSchema }),
      },
      '/university/departments/{id}/timetable-grids': {
        get: op('Calendrier universitaire & règles', 'Grilles horaires normale et Ramadan du département', { params: ['id'] }),
        put: op('Calendrier universitaire & règles', 'Modifier une grille horaire', { params: ['id'], body: timetableGridUpdateSchema }),
      },

      '/assignments/plans': {
        get: op('Attribution des salles (M2 / W1)', 'Plans d’attribution visibles (A3, N1 publiés, N2, N3)', { query: [{ name: 'semesterId', schema: { type: 'string', format: 'uuid' } }, { name: 'facultyId', schema: { type: 'string', format: 'uuid' } }] }),
        post: op('Attribution des salles (M2 / W1)', 'Préparer un brouillon, éventuellement copié du semestre précédent (AT-03)', { body: assignmentPlanCreateSchema, responses: { 201: 'Brouillon', 403: 'FORBIDDEN', 409: 'Plan déjà existant' } }),
      },
      '/assignments/plans/{id}': { get: op('Attribution des salles (M2 / W1)', 'Plan, salles, créneaux partagés, chronologie W1 et droits', { params: ['id'] }) },
      '/assignments/plans/{id}/rooms/{roomId}': {
        put: op('Attribution des salles (M2 / W1)', 'Attribuer une salle (département, faculté, amphi partagé par créneaux)', {
          params: ['id', 'roomId'],
          body: roomAssignmentUpdateSchema,
          description: 'Après publication : N2 / N3 seulement, `reason` obligatoire, version incrémentée, chefs de département notifiés.',
          responses: { 200: 'Plan', 400: 'Motif requis / salle hors faculté / partage hors amphi', 403: 'FORBIDDEN', 409: 'Créneau déjà attribué (RG-02)' },
        }),
      },
      '/assignments/plans/{id}/publish': { post: op('Attribution des salles (M2 / W1)', 'Valider et publier (N2 / N3) — chefs de département notifiés', { params: ['id'], body: assignmentPublishSchema, responses: { 200: 'Publié', 403: 'FORBIDDEN', 409: 'Déjà publié' } }) },
      '/assignments/semesters/{id}/previous': { get: op('Attribution des salles (M2 / W1)', 'Semestre précédent proposé pour la copie', { params: ['id'] }) },

      '/inventory/assets': {
        get: op('Inventaire (RG-15)', 'Biens inventoriés (lecture par tous)', { query: [...pagination, { name: 'roomId' }, { name: 'buildingId' }, { name: 'condition' }, { name: 'q' }] }),
        post: op('Inventaire (RG-15)', 'Ajouter un bien (numéro R7 MGx)', { body: inventoryCreateSchema, responses: { 201: 'Créé', 403: 'FORBIDDEN', 409: 'Numéro déjà utilisé' } }),
      },
      '/inventory/assets/{id}': {
        get: op('Inventaire (RG-15)', 'Bien et historique de ses déplacements', { params: ['id'] }),
        patch: op('Inventaire (RG-15)', 'Modifier un bien', { params: ['id'], body: inventoryUpdateSchema }),
      },
      '/inventory/assets/{id}/move': { post: op('Inventaire (RG-15)', 'Déplacer un bien (tracé dans l’historique et le journal)', { params: ['id'], body: inventoryMoveSchema }) },
      '/inventory/rooms/{id}/movements': { get: op('Inventaire (RG-15)', 'Mouvements d’inventaire d’un local', { params: ['id'] }) },

      '/dashboards/department': { get: op('Tableaux de bord (M9)', 'TB-01 — chef de département : occupation, validations en attente', { query: dashboardQuery }) },
      '/dashboards/maintenance': { get: op('Tableaux de bord (M9)', 'TB-02 — maintenance : file, retards, coûts par salle', { query: dashboardQuery }) },
      '/dashboards/faculty': { get: op('Tableaux de bord (M9)', 'TB-03 — faculté : occupation par département, maintenance, patrimoine', { query: dashboardQuery }) },
      '/dashboards/rectorate': { get: op('Tableaux de bord (M9)', 'TB-04 — rectorat : facultés + salles centrales, totaux', { query: dashboardQuery }) },
      '/occupancy': { get: op('Tableaux de bord (M9)', 'Taux réservé et réel dans le périmètre de l’utilisateur', { query: [...range, { name: 'roomId' }, { name: 'buildingId' }, { name: 'departmentId' }, { name: 'facultyId' }] }) },

      '/exports/rooms/{id}/fact-sheet': { get: op('Éditions (M8)', 'D-01 — fiche de la salle (PDF)', { params: ['id'], file: true }) },
      '/exports/rooms/{id}/weekly-plan': { get: op('Éditions (M8)', 'D-02 — planning hebdomadaire (PDF)', { params: ['id'], query: [{ name: 'week', description: 'Date AAAA-MM-JJ de la semaine' }], file: true }) },
      '/exports/inventory': { get: op('Éditions (M8)', 'D-03 — inventaire d’un local ou d’un bâtiment (PDF / CSV)', { query: [...format, { name: 'roomId' }, { name: 'buildingId' }], file: true }) },
      '/exports/occupancy/monthly': { get: op('Éditions (M8)', 'D-04 — rapport mensuel d’occupation (PDF / CSV), dans le périmètre', { query: [...format, { name: 'month', required: true, description: 'AAAA-MM' }, { name: 'buildingId' }, { name: 'facultyId' }], file: true }) },
      '/exports/assignments/{id}': { get: op('Éditions (M8)', 'D-05 — tableau d’attribution du semestre (PDF / CSV)', { params: ['id'], query: format, file: true }) },

      '/exchanges': {
        get: op('Échanges département / faculté', 'Points transmis par les départements, dans le périmètre du compte', {
          query: [...pagination, { name: 'status', description: 'pending,answered' }, { name: 'q' }],
        }),
        post: op('Échanges département / faculté', 'Transmettre un point à la faculté (chef de département)', {
          body: exchangeCreateSchema,
          responses: { 201: 'Point transmis', 400: 'VALIDATION_ERROR', 403: 'FORBIDDEN' },
        }),
      },
      '/exchanges/{id}/response': {
        patch: op('Échanges département / faculté', 'Répondre à un point (doyen de la faculté)', {
          params: ['id'],
          body: exchangeResponseSchema,
          responses: { 200: 'Réponse enregistrée', 403: 'FORBIDDEN', 404: 'NOT_FOUND' },
        }),
      },

      '/users/me/dashboard': { get: op('Administration', 'Tableau de bord personnalisé') },
      '/admin/users': { get: op('Administration', 'Utilisateurs', { query: [...pagination, { name: 'q' }, { name: 'role' }] }) },
      '/admin/users/{id}/role': { patch: op('Administration', 'Changer le rôle / périmètre', { params: ['id'], body: userRoleUpdateSchema }) },
      '/admin/priority-rules': {
        get: op('Administration', 'Règles de priorité'),
        put: op('Administration', 'Remplacer les règles de priorité (rectorat)', { body: priorityRulesUpdateSchema }),
      },
      '/admin/audit-logs': { get: op('Administration', 'Journal d’audit', { query: [...pagination, { name: 'entityType' }, { name: 'action' }] }) },
      '/admin/reports/occupancy': { get: op('Administration', 'Rapport d’occupation', { query: [...range, { name: 'buildingId' }] }) },
    },
  };
}
