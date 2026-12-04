# API REST

- Base : `/api/v1` (API directe : `http://localhost:4000/api/v1`, via le proxy web : `http://localhost:3000/api/v1`).
- Spécification OpenAPI 3.1 : `GET /api/v1/openapi.json` — Swagger UI : `GET /api/v1/docs`.
- Santé : `GET /health` (base, Redis, pilote de stockage).

## Authentification

| Appelant | Mécanisme |
|---|---|
| Interface web | `POST /auth/login` → `accessToken` (JWT, 15 min) + cookie `r13_rt` (HttpOnly). En-tête `Authorization: Bearer <token>`. `POST /auth/refresh` fait tourner le refresh token. |
| Modules externes (R2, R6, N1) | En-tête `X-API-Key: r13_<préfixe>_<secret>` — le client agit via son compte de service. Le droit `series:resolve` (N1) donne accès aux séries de tous les clients. |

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
| 403 | `STUDENT_CANNOT_BOOK`, `ASSIGNMENT_SCOPE`, `DEMO_CLOCK_DISABLED` | RG-09, RG-02 (salle hors attribution du département), horloge désactivée |
| 409 | `BOOKING_CONFLICT`, `ROOM_BLOCKED`, `ROOM_UNAVAILABLE`, `INVALID_TRANSITION`, `CONFLICT`, `NO_PUBLISHED_ASSIGNMENT`, `IDEMPOTENCY_CONFLICT` | Conflits d’occupation, transitions interdites, attribution non publiée, même clé avec une autre définition |
| 413 / 415 | `PAYLOAD_TOO_LARGE`, `UNSUPPORTED_MEDIA_TYPE` | Pièces jointes |
| 422 | `CAPACITY_EXCEEDED`, `EQUIPMENT_MISSING`, `DURATION_EXCEEDED`, `BOOKING_IN_PAST`, `INSUFFICIENT_NOTICE`, `OUTSIDE_OPENING_HOURS`, `SERIES_TOO_LONG`, `CALENDAR_CLOSED`, `ROOM_TYPE_INCOMPATIBLE`, `BOOKING_TOO_FAR`, `RAMADAN_TIMETABLE` | Règles métier ; `details.rule` donne la règle du CDC (RG-04, RG-05, RG-06, RG-07, RG-10…) |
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

# Création idempotente (même externalRef / Idempotency-Key ⇒ même réservation, 200 + IDEMPOTENT_REPLAY).
# R2 (canal EDT) indique le département : la salle doit lui être attribuée pour le semestre (RG-02).
curl -s -X POST "$API/external/bookings" -H "X-API-Key: $KEY" -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: EDT-2026-001' \
  -d '{"roomId":"<uuid>","title":"CM Analyse 1","bookingType":"class","sessionKind":"cm","headcount":40,
       "departmentCode":"INFO","startsAt":"2026-12-13T08:00:00Z","endsAt":"2026-12-13T09:30:00Z"}'
```

Résultat de `/availability/check` (AP-02) : pour chaque combinaison, `available`, `status`
(`free`, `booked`, `maintenance`, `closed`, `holiday`, `vacation`), la règle (`rule`, ex. `RG-04`), un
`message`, les `reasons` (`BOOKED`, `PENDING_ARBITRATION`, `MAINTENANCE_BLOCK`, `ROOM_UNDER_MAINTENANCE`,
`ROOM_INACTIVE`, `ROOM_NOT_FOUND`) et les intervalles occupés.

Clients simulés : `npm run demo:r2` ([`r2-client.ts`](../apps/api/tests/simulations/r2-client.ts), étape 2 de la
démo), `npm run demo:r6` ([`r6-client.ts`](../apps/api/tests/simulations/r6-client.ts)) et `npm run demo:series`
(R2 → R13 → N1, [`series-workflow.ts`](../apps/api/tests/simulations/series-workflow.ts)).

## Séries récurrentes : R2 → R13 → N1

Scénario : R2 envoie une série hebdomadaire de cours pour un semestre ; R13 réserve toutes les
occurrences disponibles et renvoie celles en conflit ; N1 résout chaque conflit restant en choisissant
une autre salle ou un autre créneau. Tous ces points d’accès exigent `X-API-Key`.

| Méthode | Chemin | Appelant | Description |
|---|---|---|---|
| POST | `/external/booking-series` | R2 (propriétaire) | Soumet la série. `201` création (succès total **ou partiel**), `200` rejeu identique (`replayed: true`) |
| GET | `/external/booking-series` | R2 : ses séries · N1 : toutes | `seriesRef`, `hasUnresolved=true` (file de travail N1), pagination |
| GET | `/external/booking-series/:id` | propriétaire ou `series:resolve` | Série, `summary`, état de chaque occurrence |
| GET | `/external/booking-series/:id/conflicts` | propriétaire ou `series:resolve` | Occurrences futures à résoudre + alternatives recalculées (`limit` 1–10) |
| POST | `/external/booking-series/:id/occurrences/:index/resolve` | propriétaire ou `series:resolve` | `{ roomId, startsAt?, endsAt?, note? }` — réserve l’occurrence ailleurs / à un autre moment |

### Soumission (R2)

```json
{
  "seriesRef": "S2-2027-ANA2-CM",
  "roomId": "<uuid>",
  "title": "CM Analyse 2 — L1 Informatique",
  "bookingType": "class",
  "headcount": 40,
  "requiredEquipment": ["projector"],
  "firstStartsAt": "2027-02-07T07:00:00Z",
  "firstEndsAt": "2027-02-07T08:30:00Z",
  "until": "2027-05-16",
  "intervalWeeks": 1,
  "excludeDates": ["2027-03-21"]
}
```

- Les dates sont générées **à heure locale constante** (`APP_TIMEZONE`, correct aux changements
  d’heure), toutes les `intervalWeeks` semaines jusqu’à `until` inclus, 52 dates au plus
  (`SERIES_TOO_LONG`). Le créneau doit tomber un jour ouvré dans les horaires d’ouverture
  (`OUTSIDE_OPENING_HOURS`).
- Les dates de `excludeDates` (vacances, jours fériés) et les dates déjà passées ne sont pas réservées :
  elles figurent dans `skipped` (`EXCLUDED` / `PAST`). Les occurrences gardent le rang de leur semaine.
- Chaque occurrence passe par **le même moteur** que `/external/bookings`, dans sa propre transaction,
  avec la référence `<seriesRef>#<rang>`. Résultat par occurrence :

| `status` | Signification |
|---|---|
| `confirmed` | Réservée |
| `requested` | Réservée, en attente de validation (types soumis à validation) |
| `pending_arbitration` | Le créneau était tenu par une réservation de priorité inférieure : arbitrage humain (rien n’est écrasé) |
| `unresolved` | Non réservée : `lastError` = `{ code, message, details }` (`BOOKING_CONFLICT`, `ROOM_BLOCKED`, `ROOM_UNAVAILABLE`, `CAPACITY_EXCEEDED`…, avec `details.alternatives`), ou `BOOKING_REFUSED` / `BOOKING_CANCELLED` si la réservation a ensuite été refusée (arbitrage) ou annulée |
| `expired` | Non réservée et créneau passé |
| `not_processed` | En cours de traitement |

- Le statut est **dérivé de la réservation liée** : si un arbitre maintient la réservation existante,
  l’occurrence redevient `unresolved` et réapparaît dans la file de N1.
- Même `seriesRef` + même définition ⇒ rejeu idempotent (rien n’est réservé deux fois, y compris en
  soumissions simultanées) ; même `seriesRef` + définition différente ⇒ `409 CONFLICT`.

### Résolution (N1)

1. `GET /external/booking-series?hasUnresolved=true` : séries ayant au moins une occurrence future à résoudre.
2. `GET /external/booking-series/:id/conflicts` : pour chaque occurrence, `alternatives`
   (`other_room` sur le même créneau — conserve l’horaire hebdomadaire — puis `other_time` dans la même salle).
3. `POST /external/booking-series/:id/occurrences/:index/resolve` avec la salle choisie (et le nouveau
   créneau pour un `other_time`). Réponse `200` : l’occurrence avec `booking` et
   `resolution: { clientCode: "N1", relocated, rescheduled }`. En cas d’échec (créneau pris entre-temps…),
   l’erreur habituelle est renvoyée (`409` + alternatives) et enregistrée sur l’occurrence.

La réservation créée appartient au **compte propriétaire de la série** (R2) — l’emploi du temps reste
homogène — et enregistre N1 comme client créateur (`<seriesRef>#<rang>.r<tentative>`), avec une entrée
`booking_series.occurrence_resolved` dans le journal d’audit. Une occurrence déjà réservée ne peut pas
être résolue une seconde fois (`409`), même par deux appels simultanés.

```bash
API=http://localhost:4000/api/v1
R2=r13_R2demo01_kD8f3Lq9ZtX2mW7pV4sN
N1=r13_N1demo01_pW4xK9mR2tB7vL5nQ8jZ

curl -s -X POST "$API/external/booking-series" -H "X-API-Key: $R2" -H 'Content-Type: application/json' -d @series.json
curl -s "$API/external/booking-series?hasUnresolved=true" -H "X-API-Key: $N1"
curl -s "$API/external/booking-series/<id>/conflicts" -H "X-API-Key: $N1"
curl -s -X POST "$API/external/booking-series/<id>/occurrences/4/resolve" -H "X-API-Key: $N1" \
  -H 'Content-Type: application/json' -d '{"roomId":"<uuid de l’alternative>"}'
```

Scénario complet simulé : `npm run demo:series`
([`apps/api/tests/simulations/series-workflow.ts`](../apps/api/tests/simulations/series-workflow.ts)).

Limites actuelles : pas d’annulation de série par API, pas de notification sortante (webhook) vers les
modules externes — N1 interroge sa file (`hasUnresolved=true`).

## CDC V2.0 — nouveaux points d’accès

### API commune (AP-01 … AP-03, RG-11) — `X-API-Key`

| Méthode | Chemin | Description |
|---|---|---|
| GET | `/external/rooms?departmentCode=INFO&semesterCode=2026-2027-S2` | AP-01 : salles attribuées au département pour le semestre (amphis partagés : uniquement ses créneaux). Variantes `facultyId=…`, `central=true` (salles du rectorat, R6) |
| POST | `/availability/check` | AP-02 : statut par salle × créneau avec la règle |
| POST | `/external/bookings` | AP-03 : création (en-tête `Idempotency-Key` ou `externalRef`) |
| POST | `/external/bookings/:ref/cancel` | AP-03 : annulation par id ou clé de requête ; un rejeu renvoie `replayed: true` |
| POST | `/external/booking-series` | W4 : série du semestre (`departmentCode`, `semesterCode`, `sessionKind`, `course`) — réponse `result.booked / pendingArbitration / skipped / conflicts` |
| POST | `/external/attendance` | RG-11 : ouverture de l’appel des séances R2 (`events: [{ externalRef, openedAt }]`) |
| GET | `/external/occupancy?from&to[&roomId|buildingId|departmentId|facultyId]` | Taux réservé et réel (même moteur que les tableaux de bord) |
| GET | `/university/calendar`, `/university/semesters` | Calendrier universitaire (aussi par clé API) |

Exemple de série (fériés et vacances sautés avec leur libellé, grille Ramadan appliquée) :

```bash
curl -s -X POST "$API/external/booking-series" -H "X-API-Key: $KEY" -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: S2-ALGO3-TD1' \
  -d '{"seriesRef":"S2-ALGO3-TD1","departmentCode":"INFO","semesterCode":"2026-2027-S2","sessionKind":"td",
       "course":{"code":"ALGO3","label":"Algorithmique 3","group":"L2 G1"},"roomId":"<uuid>",
       "title":"TD Algorithmique 3","bookingType":"class","headcount":30,
       "firstStartsAt":"2027-02-09T08:40:00Z","firstEndsAt":"2027-02-09T10:10:00Z"}'
```

```json
{ "data": { "id": "…", "replayed": false, "result": {
    "booked": [ { "index": 1, "localDate": "2027-02-09", "adjustment": "Grille Ramadan : créneau 2 09:50–11:05 (au lieu de 09:40–11:10)", "bookingId": "…" } ],
    "pendingArbitration": [],
    "skipped": [ { "localDate": "2027-03-23", "reason": "VACATION", "label": "Vacances de printemps" } ],
    "conflicts": [ { "index": 4, "localDate": "2027-03-02", "code": "BOOKING_CONFLICT", "rule": "RG-06",
                     "message": "…", "alternatives": [ { "kind": "other_room", "room": { "code": "B-303" }, "startsAt": "…" } ] } ] },
    "timeline": [ { "key": "sent", "state": "done" }, … ] } }
```

### Interface (Bearer)

| Méthode | Chemin | Accès |
|---|---|---|
| POST | `/bookings/:id/usage` | RG-11 : titulaire ou gestionnaire déclare l’utilisation (hors séances EDT) |
| GET / POST | `/assignments/plans` | W1 : lecture A3 / N1 (publié) / N2 / N3 ; préparation (copie du semestre précédent) A3, N2, N3 |
| GET | `/assignments/plans/:id`, `/assignments/semesters/:id/previous` | plan, chronologie W1, droits |
| PUT | `/assignments/plans/:id/rooms/:roomId` | attribution d’une salle (département, faculté, amphi partagé) ; après publication : N2 / N3 avec `reason` |
| POST | `/assignments/plans/:id/publish` | N2 de la faculté ou N3 — chefs de département notifiés |
| GET / POST / PATCH | `/inventory/assets[/:id]`, `POST /inventory/assets/:id/move`, `GET /inventory/rooms/:id/movements` | RG-15 : lecture par tous ; écriture gestionnaire de salles, N2, N3 du périmètre |
| GET | `/dashboards/department`, `/maintenance`, `/faculty`, `/rectorate`, `/occupancy` | M9, selon le profil et le périmètre |
| GET | `/exports/rooms/:id/fact-sheet`, `/exports/rooms/:id/weekly-plan`, `/exports/inventory`, `/exports/occupancy/monthly`, `/exports/assignments/:id` | M8 : D-01 … D-05 (PDF, CSV UTF-8 avec BOM et « ; ») |
| GET / POST | `/university/derogations` | RG-04 : dérogations (N2 de la faculté, N3) |
| GET / PUT | `/university/buildings/:id/opening-hours`, `/university/departments/:id/timetable-grids` | RG-05 horaires, grilles normale / Ramadan |
| GET | `/settings/rules`, `/settings/clock` | valeurs chiffrées, horloge |
| PUT | `/admin/rule-settings`, `/admin/university-calendar` | rectorat |
| POST | `/admin/clock/advance`, `/admin/clock/reset`, `/admin/jobs/run` | N2 / N3 (si `DEMO_CLOCK_ENABLED`) |
