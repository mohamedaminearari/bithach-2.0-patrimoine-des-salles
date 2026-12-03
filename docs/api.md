# API REST

- Base : `/api/v1` (API directe : `http://localhost:4000/api/v1`, via le proxy web : `http://localhost:3000/api/v1`).
- Spécification OpenAPI 3.1 : `GET /api/v1/openapi.json` — Swagger UI : `GET /api/v1/docs`.
- Santé : `GET /health` (base, Redis, pilote de stockage).

## Authentification

| Appelant | Mécanisme |
|---|---|
| Interface web | `POST /auth/login` → `accessToken` (JWT, 15 min) + cookie `r13_rt` (HttpOnly). En-tête `Authorization: Bearer <token>`. `POST /auth/refresh` fait tourner le refresh token. |
| Modules externes (R2, R6) | En-tête `X-API-Key: r13_<préfixe>_<secret>` — le client agit via son compte de service. |

`/availability` accepte les deux mécanismes ; `/external/*` exige une clé API.

## Format des réponses

```json
{ "data": { … }, "meta": { "page": 1, "pageSize": 20, "total": 150, "totalPages": 8 } }
```

```json
{ "error": { "code": "BOOKING_CONFLICT", "message": "B-101 est déjà réservée sur ce créneau",
             "details": { "conflicts": [ … ], "alternatives": [ … ] } } }
```

| Code HTTP | `error.code` | Cas |
|---|---|---|
| 400 | `VALIDATION_ERROR` | Données invalides (`details` = `[{ path, message }]`) |
| 401 | `UNAUTHENTICATED`, `TOKEN_EXPIRED`, `INVALID_TOKEN`, `INVALID_CREDENTIALS` | Authentification |
| 403 | `FORBIDDEN`, `BOOKING_TYPE_NOT_ALLOWED` | Rôle ou périmètre insuffisant |
| 404 | `NOT_FOUND` | Ressource ou route inconnue |
| 409 | `BOOKING_CONFLICT`, `ROOM_BLOCKED`, `ROOM_UNAVAILABLE`, `INVALID_TRANSITION`, `CONFLICT` | Conflits d’occupation, transitions interdites |
| 413 / 415 | `PAYLOAD_TOO_LARGE`, `UNSUPPORTED_MEDIA_TYPE` | Pièces jointes |
| 422 | `CAPACITY_EXCEEDED`, `EQUIPMENT_MISSING`, `DURATION_EXCEEDED`, `BOOKING_IN_PAST`, `INSUFFICIENT_NOTICE` | Règles métier |
| 429 | `RATE_LIMITED` | Limitation de débit |

Pagination : `page`, `pageSize` (max 100). Listes filtrables par paramètres de requête ; les filtres
multivalués acceptent `a,b,c`.

## Points d’accès

### Authentification
| Méthode | Chemin | Description |
|---|---|---|
| POST | `/auth/login` | Connexion |
| POST | `/auth/register` | Inscription (crée toujours un compte étudiant) |
| POST | `/auth/refresh` | Rotation du refresh token (cookie) |
| POST | `/auth/logout` | Révocation |
| GET | `/auth/me` | Utilisateur courant |

### Bâtiments, salles, équipements
| Méthode | Chemin | Accès |
|---|---|---|
| GET | `/buildings`, `/buildings/:id` | authentifié |
| GET | `/departments` | public (formulaire d’inscription) |
| GET | `/equipment` | authentifié |
| GET | `/rooms` | authentifié — filtres `q, buildingId, departmentId, type, status, minCapacity, equipment, availableFrom, availableTo, onlyAvailable, sort, order` |
| GET | `/rooms/:id`, `/rooms/:id/equipment` | authentifié |
| POST | `/rooms` | gestionnaires, dans leur périmètre |
| PATCH | `/rooms/:id`, PUT `/rooms/:id/equipment` | gestionnaires de la salle |

### Réservations
| Méthode | Chemin | Description |
|---|---|---|
| GET | `/bookings` | Réservations visibles (les siennes + périmètre de gestion) |
| GET | `/bookings/my` | Historique personnel |
| GET | `/bookings/:id` | Détail, permissions calculées, historique |
| POST | `/bookings` | Création — `201` confirmée, `202` en attente de validation ou d’arbitrage, `409` conflit + alternatives |
| PATCH | `/bookings/:id/cancel` | Demandeur ou gestionnaire |
| POST | `/bookings/:id/approve`, `/refuse` | Gestionnaires de la salle |
| POST | `/bookings/:id/arbitrate` | Arbitres (`favor_incoming` / `keep_existing`, `note`, `relocateDisplaced`) |
| POST | `/bookings/:id/relocate` | Déplacement vers une autre salle compatible |
| GET | `/bookings/:id/alternatives` | Salles et créneaux compatibles |
| GET | `/bookings/suggestions` | Alternatives pour un besoin (avant création) |
| GET | `/bookings/arbitrations` | File d’arbitrage (`status=pending|resolved|all`) |

### Calendrier et rapports
| Méthode | Chemin | Description |
|---|---|---|
| GET | `/calendar` | `from`, `to` (≤ 62 jours), `buildingId`, `roomId`, `departmentId`, `roomType`, `bookingType`, `status`, `includeMaintenance` |
| GET | `/calendar/rooms/:id`, `/calendar/buildings/:id` | Vue par salle / bâtiment |
| GET | `/admin/reports/occupancy` | Taux d’occupation par salle et par type (périmètre de l’appelant) |

### Maintenance
| Méthode | Chemin | Description |
|---|---|---|
| GET | `/maintenance/tickets` | Ses signalements + périmètre (gestionnaires) |
| POST | `/maintenance/tickets` | Signalement (`multipart/form-data`, champ `photos` ×5, 5 Mo, JPEG/PNG/WebP/HEIC/PDF) |
| GET / PATCH | `/maintenance/tickets/:id` | Détail / qualification, assignation, devis, avancement, annulation, commentaire |
| POST | `/maintenance/tickets/:id/attachments` | Ajout de photos |
| POST | `/maintenance/tickets/:id/plan` | Planification (bloque la salle, signale les réservations impactées) |
| POST | `/maintenance/tickets/:id/start`, `/complete`, `/accept` | Exécution et réception |
| GET | `/maintenance/rooms/:id/history` | Historique d’une salle (gestionnaires) |
| GET | `/maintenance/attachments/:id/url` | URL signée de téléchargement (5 min) |

### Notifications
`GET /notifications`, `GET /notifications/unread-count`, `PATCH /notifications/:id/read`, `POST /notifications/read-all`.

### Administration
`GET /admin/users`, `PATCH /admin/users/:id/role` (rectorat), `GET|PUT /admin/priority-rules`
(modification : rectorat), `GET /admin/audit-logs`, `GET /users/me/dashboard`.

## Intégration des modules externes (R2, R6)

Les réservations créées par l’API passent par **exactement le même moteur** que l’interface web :
rôle et type autorisés (restreints en plus par client), capacité, équipements, blocages, conflits,
priorités et arbitrage, notifications et événements temps réel.

```bash
KEY=r13_R2demo01_kD8f3Lq9ZtX2mW7pV4sN
API=http://localhost:4000/api/v1

# Salles libres pour 40 étudiants avec vidéoprojecteur
curl -s "$API/availability?startsAt=2026-12-13T08:00:00Z&endsAt=2026-12-13T09:30:00Z&minCapacity=40&equipment=projector" \
  -H "X-API-Key: $KEY"

# Vérification groupée salles × créneaux
curl -s -X POST "$API/availability/check" -H "X-API-Key: $KEY" -H 'Content-Type: application/json' \
  -d '{"roomIds":["<uuid>","<uuid>"],"slots":[{"startsAt":"2026-12-13T08:00:00Z","endsAt":"2026-12-13T09:30:00Z"}]}'

# Création idempotente (même externalRef ⇒ même réservation, 200 + IDEMPOTENT_REPLAY)
curl -s -X POST "$API/external/bookings" -H "X-API-Key: $KEY" -H 'Content-Type: application/json' \
  -d '{"roomId":"<uuid>","title":"CM Analyse 1","bookingType":"class","headcount":40,
       "startsAt":"2026-12-13T08:00:00Z","endsAt":"2026-12-13T09:30:00Z","externalRef":"EDT-2026-001"}'
```

Résultat de `/availability/check` : pour chaque combinaison, `available`, `reasons`
(`BOOKED`, `PENDING_ARBITRATION`, `MAINTENANCE_BLOCK`, `ROOM_UNDER_MAINTENANCE`, `ROOM_INACTIVE`,
`ROOM_NOT_FOUND`) et les intervalles occupés.

Client simulé : `npm run demo:r2` ([`apps/api/tests/simulations/r2-client.ts`](../apps/api/tests/simulations/r2-client.ts)).
