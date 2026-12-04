# Architecture

## Vue d’ensemble

R13 est un **monolithe modulaire** : une API Express unique découpée en modules fonctionnels
indépendants, une application Next.js, et un paquet de contrats partagés.

```text
 Navigateur ──HTTP──► Next.js (:3000) ──proxy /api/v1/*──► API Express (:4000) ──► PostgreSQL (vérité)
     │                                                        │   │   └──────► RustFS / S3 (pièces jointes)
     └──────────── Socket.IO (JWT dans le handshake) ─────────┘   └──────────► Redis (cache, pub/sub optionnel)
 Modules R2 / R6 ── X-API-Key ──► /api/v1/availability, /api/v1/external/bookings
 Module N1 ── X-API-Key (scope series:resolve) ──► /api/v1/external/booking-series (file de conflits, résolution)
```

- **PostgreSQL** est l’unique source de vérité (utilisateurs, salles, réservations, priorités,
  maintenance, disponibilités, arbitrages).
- **Redis** n’est qu’un accélérateur : cache des bâtiments, départements, équipements et règles de
  priorité, verrou distribué du job de rappels, adaptateur Socket.IO multi-instances
  (`SOCKET_REDIS_ADAPTER=true`). Si Redis est indisponible, l’API fonctionne normalement (cache manqué).
- **RustFS** stocke le contenu des pièces jointes dans un bucket privé ; la base ne conserve que la clé
  d’objet et les métadonnées.

## Paquets

| Paquet | Contenu |
|---|---|
| `packages/shared` | Constantes de domaine (rôles, statuts, types…), DTO TypeScript, schémas **Zod** réutilisés par l’API (validation) et le web (formulaires), contrat **Socket.IO typé** (`ServerToClientEvents`, `ClientToServerEvents`). Compilé en CommonJS (`dist`). |
| `apps/api` | API REST + Socket.IO. |
| `apps/web` | Interface Next.js (App Router, composants client, TanStack Query). |
| `database` | Migrations SQL, runner, seeds, schéma consolidé. |

## API : organisation d’un module

Chaque module (`apps/api/src/modules/<module>`) suit le même découpage :

| Fichier | Responsabilité |
|---|---|
| `*.routes.ts` | Déclaration des routes, middlewares `authenticate` / `authorize` / `validate` |
| `*.controller.ts` | Traduction HTTP ↔ service (aucun SQL, aucune règle métier) |
| `*.service.ts` | Règles métier, transactions, contrôles de périmètre, notifications |
| `*.repository.ts` | Requêtes SQL paramétrées (`pg`) |
| `*.validation.ts` | Schémas Zod (souvent réexportés depuis `@r13/shared`) |
| `*.events.ts` | Diffusion Socket.IO |
| `*.types.ts` | Types internes |

Modules : `auth`, `users` (administration, tableau de bord), `buildings` (bâtiments, départements),
`rooms` (annuaire, équipements), `bookings` (moteur de réservation, alternatives, arbitrage),
`calendar` (occupation, rapport), `maintenance` (tickets, interventions, pièces jointes),
`notifications`, `priorities` (règles configurables), `availability` (API R2/R6, séries récurrentes
R2 → N1 : `availability.series.service.ts` / `availability.series.repository.ts`).

Éléments transverses : `config/` (env validé par Zod, pool PostgreSQL et transactions, Redis, stockage),
`middleware/` (authentification JWT / clé API, autorisation par rôle, validation, limitation de débit,
gestion d’erreurs), `realtime/` (serveur Socket.IO), `shared/` (erreurs, contrôle d’accès, audit,
OpenAPI, formatage), `jobs/` (rappels de maintenance).

## Garanties de cohérence des réservations

1. **Verrou de salle** : toute opération qui modifie l’occupation d’une salle (création, validation,
   annulation, arbitrage, déplacement, planification de maintenance) commence par
   `SELECT … FROM rooms WHERE id = $1 FOR UPDATE`. Les transactions concurrentes sur une même salle
   sont donc sérialisées ; l’ordre de verrouillage est toujours *salle puis réservation/ticket*
   (et les salles par identifiant croissant lors d’un déplacement) pour éviter les interblocages.
2. **Contrainte d’exclusion GiST** (`bookings_no_overlap`) :
   `EXCLUDE USING gist (room_id WITH =, period WITH &&) WHERE (status = 'confirmed')` — même un
   accès direct à la base ne peut pas créer deux réservations confirmées qui se chevauchent
   (intervalles semi-ouverts `[début, fin)` : des créneaux consécutifs sont autorisés).
3. **Vérifications sous verrou** : statut de la salle, blocages de maintenance actifs, capacité
   maximale, équipements requis, règles de priorité lues dans PostgreSQL dans la même transaction.
4. **Événements après commit** : `withTransaction` collecte les effets de bord (`tx.afterCommit`) et ne
   les exécute qu’après un `COMMIT` réussi ; les notifications sont insérées dans la transaction puis
   poussées par Socket.IO après validation.

## Moteur de réservation

```text
demande ─► rôle autorisé pour le type ? durée max ? préavis ?
        ─► salle disponible (statut) ? capacité max ? équipements ? blocage maintenance ?
        ─► conflits (réservations confirmées ou en arbitrage) ?
              non ─► requires_approval && demandeur hors périmètre ? requested : confirmed
              oui ─► priorité strictement supérieure à toutes les réservations en conflit
                     et règle autorisant l’arbitrage ?
                        oui ─► pending_arbitration + arbitrage + notifications (arbitres, personnes concernées)
                        non ─► 409 BOOKING_CONFLICT + alternatives
```

- **Alternatives** : salles libres sur le même créneau (même type, puis même bâtiment, puis capacité la
  plus proche ; équipements requis respectés ; jamais de salle en maintenance) et créneaux libres de la
  même salle sur 7 jours, dans les heures d’ouverture du fuseau `APP_TIMEZONE`.
- **Arbitrage** : rectorat (tout), doyen (salles de sa faculté, y compris conflits inter-départements),
  chef de département (conflits internes à son département, sur ses salles). Décision
  `favor_incoming` (réservations déplacées automatiquement vers une salle équivalente si possible,
  sinon annulées avec alternatives) ou `keep_existing`. Si la réservation contestée est annulée, la
  demande prioritaire est confirmée automatiquement. Chaque décision est inscrite au journal d’audit.

## Maintenance

`reported → qualified → planned → in_progress → completed → accepted` (+ `cancelled`, reprise
`completed → in_progress`). La planification crée une intervention et, si demandé, un **blocage de
salle** (`room_blocks`) ; les réservations actives qui chevauchent la période sont **signalées**
(`flagged_ticket_id`) et leurs demandeurs notifiés avec des salles de remplacement. Le démarrage
passe la salle en `maintenance`, la réception libère les blocages, efface les signalements et rend
la salle `available` (sauf autre chantier en cours).

## Sécurité

- Jeton d’accès JWT HS256 (15 min) conservé **en mémoire** côté navigateur ; refresh token opaque
  (48 octets aléatoires), stocké haché (SHA-256), en cookie `HttpOnly; SameSite=Strict;
  Path=/api/v1/auth`, **rotation** à chaque usage et **détection de réutilisation** (révocation de
  toute la famille, hors fenêtre de grâce de 15 s pour les onglets concurrents).
- L’utilisateur est rechargé depuis PostgreSQL à chaque requête : un changement de rôle ou une
  désactivation s’applique immédiatement.
- RBAC à deux niveaux : rôle (middleware `authorize`) puis **périmètre** dans les services
  (`shared/utils/access.ts` : bâtiments des ATS, département, faculté, laboratoires, global).
- Mots de passe bcrypt (12 tours), comparaison à temps constant y compris pour un e-mail inconnu.
- Limitation de débit sur la connexion (IP + e-mail) et sur l’API ; en-têtes Helmet ; CORS restreint.
- Pièces jointes : types MIME autorisés **et** signature binaire vérifiée, taille limitée, clés
  d’objet aléatoires (le nom d’origine n’est jamais utilisé dans le chemin), téléchargement par URL
  signée de courte durée après contrôle d’autorisation. Identifiants RustFS jamais exposés.
- Données temps réel assainies : ni motif, ni e-mail, ni identité du demandeur dans les événements.
- Journal d’audit pour les actions administratives, d’arbitrage et de maintenance.

## Frontend

- App Router : groupe `(auth)` (connexion, inscription) et `(dashboard)` (pages protégées par
  `middleware.ts` + garde client). Toutes les pages sont des composants client alimentés par
  TanStack Query (`features/*/api.ts`, `hooks/use-admin.ts`).
- `providers/` : authentification (restauration de session via le cookie de refresh, rotation
  proactive), Socket.IO (connexion authentifiée, notifications, invalidation des requêtes), i18n.
- Système de design maison (`components/ui`) : boutons, champs, badges de statut, panneaux,
  tableaux, dialogues natifs `<dialog>`, toasts, états vides/erreurs ; jetons de couleur dans
  `globals.css` (`@theme` Tailwind 4).
- Internationalisation : dictionnaire français typé (`lib/i18n/fr.ts`), attribut `dir` piloté par la
  locale et propriétés CSS logiques (`ms-`, `pe-`, `start-`…) pour préparer l’arabe (RTL) et l’anglais.

## Mise à l’échelle

- API sans état (hors Socket.IO) : plusieurs instances derrière un répartiteur avec
  `SOCKET_REDIS_ADAPTER=true` (adaptateur `@socket.io/redis-adapter`).
- Le job de rappels prend un verrou Redis (`SET NX PX`) : une seule instance l’exécute par intervalle.

## CDC V2.0

- **Un seul moteur de règles** (`bookings.rules.ts`, `checkBookingRules`) pour le web, l’API externe, les
  séries et les déplacements, dans cet ordre : délais RG-10 → calendrier RG-04 (dérogations) → horaires du
  bâtiment RG-05 → durée → état de la salle → type / usage RG-06 → capacité (d’examen) RG-07 → équipements
  → blocages RG-14 → attribution EDT RG-02 → grille Ramadan. Chaque refus porte `details.rule`.
- **Gestionnaire d’une salle (RG-03)** : calculé par `room_assignment_at()` à partir de l’attribution
  publiée couvrant la réservation (département, amphi partagé par créneau, ou salle gardée par la faculté),
  jamais à partir d’un champ statique. Les périmètres de lecture utilisent `room_departments_on()`.
- **Arbitrage (RG-08)** : intra-département → gestionnaire de la salle ; inter-départements → N2 de la
  faculté ou N3. La priorité effective dépend de la période d’examens.
- **Horloge** (`app_clock`) : seules les tâches planifiées (relance à 48 h, escalades RG-13) lisent
  `app_now()` ; les contrôles de réservation restent à l’heure réelle. Avance réservée à N2 / N3, désactivée
  par défaut en production.
- **E-mails** : `email_outbox` dans la transaction, envoi après COMMIT (nodemailer, Mailpit en local) ; un
  échec SMTP ne peut jamais annuler une décision métier ; dédoublonnage par `dedupe_key`.
- **Occupation** (`occupancy.service.ts`) : un seul calcul (`computeOccupancy`) pour les tableaux de bord,
  `/occupancy`, D-04 et `/external/occupancy` : heures ouvertes (horaires × jours ouverts − fériés / vacances
  − blocages), heures réservées, heures réellement utilisées (appel R2 ou déclaration).
- **Éditions** : PDF générés côté serveur (pdfkit), CSV UTF-8 avec BOM et séparateur « ; ».
