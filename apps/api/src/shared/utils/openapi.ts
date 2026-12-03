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
  ];
  const responses: Record<string, unknown> = {};
  for (const [code, description] of Object.entries(o.responses ?? { 200: 'Succès' })) {
    responses[code] = { description, content: { 'application/json': { schema: { $ref: code.startsWith('2') ? '#/components/schemas/Success' : '#/components/schemas/Error' } } } };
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
      version: '1.0.0',
      description:
        "API du module R13 (PUI). Réponses : `{ data, meta? }` en succès, `{ error: { code, message, details? } }` en erreur.\n\n" +
        "Les modules externes (R2 emploi du temps, R6 événements scientifiques) s'authentifient avec l'en-tête `X-API-Key` " +
        'et utilisent `/availability` et `/external/bookings`, soumis aux mêmes règles métier que l’interface web ' +
        "(capacité, équipements, conflits, priorités, arbitrage).\n\nCodes d'erreur : " +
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
      '/bookings/{id}/alternatives': { get: op('Réservations', 'Alternatives compatibles (salles et créneaux)', { params: ['id'], query: [{ name: 'limit', schema: { type: 'integer' } }] }) },

      '/calendar': { get: op('Calendrier', 'Occupation (réservations + blocages maintenance)', { query: calendarFilters }) },
      '/calendar/rooms/{id}': { get: op('Calendrier', 'Calendrier d’une salle', { params: ['id'], query: range }) },
      '/calendar/buildings/{id}': { get: op('Calendrier', 'Calendrier d’un bâtiment', { params: ['id'], query: range }) },

      '/maintenance/tickets': {
        get: op('Maintenance', 'Tickets visibles', { query: [...pagination, { name: 'status' }, { name: 'urgency' }, { name: 'roomId' }, { name: 'mine', schema: { type: 'boolean' } }, { name: 'q' }] }),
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
        post: op('Disponibilité (API externe)', 'Créer une réservation depuis un module externe (idempotent via externalRef)', {
          auth: 'apiKey',
          body: externalBookingCreateSchema,
          responses: { 201: 'Confirmée', 202: 'En attente (validation/arbitrage)', 200: 'Rejeu idempotent', 409: 'BOOKING_CONFLICT (+ alternatives)' },
        }),
      },
      '/external/booking-series': {
        post: op('Séries récurrentes (R2 → N1)', 'Soumettre une série hebdomadaire (succès partiel)', {
          auth: 'apiKey',
          body: bookingSeriesCreateSchema,
          description:
            'Génère les dates hebdomadaires (heure locale ' + "`APP_TIMEZONE`" + ', dates exclues ignorées) et réserve chaque occurrence ' +
            'avec le moteur habituel, dans une transaction par occurrence. Réponse : la série, un `summary` et chaque occurrence ' +
            '(`confirmed`, `requested`, `pending_arbitration` ou `unresolved` avec `lastError.code` et `lastError.details.alternatives`). ' +
            'Un rejeu identique du même `seriesRef` est idempotent (200, `replayed: true`).',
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
