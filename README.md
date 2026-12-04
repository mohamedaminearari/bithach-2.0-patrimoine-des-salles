# R13 — Patrimoine immobilier & occupation des salles

Module **R13** de la plateforme universitaire intégrée (PUI) : annuaire des salles, réservation avec
détection de conflits et priorités, arbitrage, calendrier d’occupation en temps réel, gestion de la
maintenance (signalement → intervention → réception) et API de disponibilité pour les autres modules
(R2 emploi du temps, R6 événements scientifiques).

- **Aucune double réservation possible** : verrou de ligne sur la salle (`SELECT … FOR UPDATE`) dans
  chaque transaction + contrainte d’exclusion PostgreSQL GiST sur les réservations confirmées.
- **Priorités configurables** stockées en base : une demande plus prioritaire n’écrase jamais une
  réservation existante, elle ouvre un **arbitrage** tracé et notifié.
- **Temps réel** : Socket.IO, événements émis uniquement après `COMMIT`.
- **Maintenance** : photos stockées dans RustFS (S3), salle bloquée pendant l’intervention,
  réservations impactées détectées et salles de remplacement proposées.

## Sommaire

1. [Pile technique](#pile-technique)
2. [Prérequis](#prérequis)
3. [Démarrage rapide (Docker)](#démarrage-rapide-docker)
4. [Développement local](#développement-local)
5. [Variables d’environnement](#variables-denvironnement)
6. [Base de données : migrations et données de démo](#base-de-données--migrations-et-données-de-démo)
7. [Comptes de démonstration](#comptes-de-démonstration)
8. [Documentation de l’API](#documentation-de-lapi)
9. [Tests et qualité](#tests-et-qualité)
10. [Structure du dépôt](#structure-du-dépôt)

Documentation détaillée : [architecture](docs/architecture.md) · [API](docs/api.md) ·
[base de données](docs/database.md) · [événements Socket.IO](docs/socket-events.md) ·
[scénario de démonstration](docs/demo-scenario.md).

## Pile technique

| Couche | Choix |
|---|---|
| Frontend | Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS 4, TanStack Query 5, Socket.IO client |
| Backend | Node.js 22, Express 5, TypeScript, Zod 4, `pg` (SQL natif, migrations SQL), Socket.IO 4 |
| Données | PostgreSQL 17 (source de vérité), Redis 7 (cache + adaptateur Socket.IO optionnel) |
| Fichiers | RustFS (compatible S3) via AWS SDK v3, Multer ; repli local configurable |
| Sécurité | JWT d’accès (15 min, en mémoire) + refresh token rotatif en cookie HttpOnly, bcrypt, RBAC avec périmètres |
| Outillage | npm workspaces, Vitest + Supertest (tests d’intégration sur PostgreSQL réel), ESLint, Docker Compose |

## Prérequis

- **Docker** avec Docker Compose v2 (ou Podman + podman-compose) pour le démarrage complet ;
- pour le développement hors conteneurs : **Node.js ≥ 22** et npm ≥ 10, ainsi que PostgreSQL 15+,
  Redis 7 et RustFS (les trois peuvent être lancés via Docker, voir plus bas).

## Démarrage rapide (Docker)

```bash
cp .env.example .env   # facultatif : toutes les valeurs ont un défaut de développement
docker compose up --build
```

| Service | URL |
|---|---|
| Application web | http://localhost:3000 |
| API REST + Swagger | http://localhost:4000/api/v1/docs (aussi via http://localhost:3000/api/v1/docs) |
| Console RustFS | http://localhost:9001 (identifiants `S3_ACCESS_KEY` / `S3_SECRET_KEY`) |

Au premier démarrage, le conteneur `api` :

1. applique les migrations SQL (`database/migrations`) ;
2. insère les données de démonstration **si la base est vide** et que `SEED_DEMO_DATA=true`
   (jamais lorsque `NODE_ENV=production`) ;
3. crée le bucket privé `r13-attachments` dans RustFS s’il n’existe pas.

Aucune commande d’initialisation supplémentaire n’est nécessaire. Pour repartir de zéro :
`docker compose down -v` (supprime les volumes nommés).

> Avec Podman : `podman-compose up --build -d` fonctionne avec le même fichier.

## Développement local

```bash
npm install
cp .env.example .env            # puis adapter les mots de passe / JWT_ACCESS_SECRET
docker compose up -d postgres redis rustfs
npm run db:migrate
npm run db:seed
npm run dev                     # shared (watch) + API :4000 + web :3000
```

Le navigateur ne parle qu’à Next.js : les appels `/api/v1/*` sont relayés côté serveur vers l’API
(`API_INTERNAL_URL`), ce qui garde le cookie de refresh en première partie. Socket.IO se connecte
directement à l’API (`NEXT_PUBLIC_SOCKET_URL`, par défaut le port 4000 de l’hôte courant).

Scripts utiles (racine) :

| Script | Rôle |
|---|---|
| `npm run dev` | Lance shared + API + web en mode développement |
| `npm run build` | Compile shared, API (`tsc`) et web (`next build`) |
| `npm run typecheck` / `npm run lint` | Vérifications TypeScript / ESLint |
| `npm test` | Tests d’intégration API (base `TEST_DATABASE_URL`, recréée à chaque exécution) |
| `npm run db:migrate` | Applique les migrations manquantes |
| `npm run db:seed` | Données de démo (uniquement si la base est vide) |
| `npm run db:reset` | Vide les tables métier et recharge les données de démo |
| `npm run db:schema` | Régénère `database/schema.sql` à partir des migrations |
| `npm run demo:r2` | Client R2 simulé interrogeant l’API de disponibilité |
| `npm run demo:series` | Scénario R2 → R13 → N1 : série hebdomadaire semestrielle, conflits, résolution par N1 |

## Variables d’environnement

Toutes les variables sont documentées dans [`.env.example`](.env.example). Les principales :

| Variable | Défaut | Description |
|---|---|---|
| `DATABASE_URL` | — | Connexion PostgreSQL de l’API |
| `TEST_DATABASE_URL` | `…/r13_test` | Base dédiée aux tests (son nom doit contenir `test`) |
| `REDIS_URL`, `REDIS_ENABLED` | `redis://localhost:6379`, `true` | Cache ; l’API fonctionne sans Redis |
| `SOCKET_REDIS_ADAPTER` | `false` | Diffusion Socket.IO multi-instances via Redis |
| `JWT_ACCESS_SECRET` | — | Secret HS256 (≥ 32 caractères) |
| `JWT_ACCESS_TTL_SECONDS`, `REFRESH_TOKEN_TTL_DAYS` | `900`, `7` | Durées de vie des jetons |
| `COOKIE_SECURE` | `false` | À `true` derrière HTTPS |
| `APP_TIMEZONE`, `OPENING_HOUR`, `CLOSING_HOUR`, `CLOSED_WEEKDAYS` | `Africa/Algiers`, `8`, `19`, `5` | Heures d’ouverture utilisées pour les créneaux alternatifs et les taux d’occupation |
| `STORAGE_DRIVER` | `s3` | `s3` (RustFS) ou `local` |
| `S3_ENDPOINT` / `S3_PUBLIC_ENDPOINT` | `http://localhost:9000` | Endpoint interne / endpoint utilisé pour signer les URL de téléchargement |
| `S3_ACCESS_KEY`, `S3_SECRET_KEY`, `S3_BUCKET` | — | Identifiants RustFS (jamais exposés au navigateur) |
| `STORAGE_FALLBACK_LOCAL` | `true` | Repli sur `LOCAL_STORAGE_DIR` si RustFS est injoignable au démarrage |
| `UPLOAD_MAX_BYTES`, `SIGNED_URL_TTL_SECONDS` | `5 Mo`, `300` | Taille maximale d’une pièce jointe, durée des URL signées |
| `API_INTERNAL_URL` | `http://localhost:4000` | Cible du proxy `/api/v1` de Next.js (`http://api:4000` en conteneur) |
| `SEED_DEMO_DATA` | `true` | Données de démo au démarrage du conteneur API (base vide uniquement) |

## Base de données : migrations et données de démo

- Migrations SQL versionnées dans [`database/migrations`](database/migrations), appliquées dans l’ordre
  par [`database/migrate.ts`](database/migrate.ts) (une transaction par fichier, verrou consultatif).
- [`database/schema.sql`](database/schema.sql) est un instantané consolidé (`npm run db:schema`).
- Les données de référence (catalogue d’équipements, règles de priorité par défaut) font partie des
  migrations : elles existent aussi en production.
- Les données de démonstration ([`database/seeds`](database/seeds)) sont déterministes :
  1 faculté, 4 départements, 3 bâtiments, **40 salles** (dont **2 en maintenance**), 31 comptes (dont 3 comptes de service R2, R6, N1),
  **150 réservations** sur deux semaines (cours, examens, réunions, événements, utilisation libre, dont
  une partie créée via l’API R2), **10 tickets de maintenance** couvrant les 7 statuts, un arbitrage en attente.

Détails : [docs/database.md](docs/database.md).

## Comptes de démonstration

Mot de passe commun : **`Demo-2026!`** (données de démonstration uniquement, jamais en production).

| Profil | E-mail | Périmètre |
|---|---|---|
| Étudiante | `etudiant@univ-r13.test` | Amina Benali — Informatique |
| Enseignant | `enseignant@univ-r13.test` | Karim Haddad — Informatique |
| Agent ATS (maintenance) | `ats@univ-r13.test` | Samir Boudiaf — blocs A, B, C |
| Cheffe de département | `chef.departement@univ-r13.test` | Nadia Mansouri — Informatique |
| Doyen | `doyen@univ-r13.test` | Rachid Belkacem — faculté FSEI |
| Rectorat | `rectorat@univ-r13.test` | Farida Zerrouki — université |
| Directeur de laboratoire | `directeur.labo@univ-r13.test` | Mourad Cherif — labos Informatique |

Clés API de démonstration (modules externes) :

| Client | En-tête `X-API-Key` | Types autorisés |
|---|---|---|
| R2 — Emploi du temps | `r13_R2demo01_kD8f3Lq9ZtX2mW7pV4sN` | cours, examens |
| R6 — Événements scientifiques | `r13_R6demo01_hY5cJ1rB8nQ6vT3eG0aU` | événements, réunions |
| N1 — Résolution des conflits | `r13_N1demo01_pW4xK9mR2tB7vL5nQ8jZ` | cours, examens + droit `series:resolve` (lit et résout les séries de tous les modules) |

## Documentation de l’API

- Swagger UI : `http://localhost:4000/api/v1/docs` — spécification OpenAPI 3.1 : `/api/v1/openapi.json`.
  Les corps de requête y sont générés à partir des schémas Zod réellement utilisés pour la validation.
- Guide : [docs/api.md](docs/api.md) (format des réponses, codes d’erreur, exemples `curl` pour R2/R6).

## Tests et qualité

```bash
npm test          # 53 tests d'intégration (Vitest + Supertest) sur PostgreSQL réel
npm run typecheck
npm run lint
npm run build
```

Les tests recréent la base `TEST_DATABASE_URL` puis appliquent toutes les migrations ; ils couvrent
l’authentification (rotation et détection de réutilisation des refresh tokens), le RBAC et les
périmètres, la capacité et les équipements, les conflits et alternatives, la contrainte d’exclusion,
les requêtes **concurrentes** (une seule réservation confirmée), l’arbitrage (décisions, relogement,
résolution automatique), la maintenance (photos, URL signées, blocage de salle, réservations
impactées, réception), l’API de disponibilité (clé API, idempotence) et Socket.IO (authentification,
autorisations d’abonnement, diffusion d’une réservation vers une autre session, données assainies).

## Structure du dépôt

```text
apps/web        Next.js (pages App Router, composants, hooks TanStack Query, client Socket.IO)
apps/api        Express (modules auth, users, rooms, buildings, bookings, calendar, maintenance,
                notifications, priorities, availability), temps réel, middlewares, job de rappels
packages/shared Contrats partagés : constantes, types DTO, schémas Zod, événements Socket.IO typés
database        Migrations SQL, runner, seeds de démonstration, schéma consolidé
docs            Architecture, API, base de données, événements temps réel, scénario de démo
```

## Extensions BitHack 2.0 (M6 – M9)

Migration additive `database/migrations/004_semester_series_property_contracts.sql` (aucune table existante
supprimée ni dupliquée). Sur une base déjà initialisée : `npm run db:migrate` puis, pour les données de démo
de ces modules, `npm run db:seed:extras` (idempotent).

| Module | Écrans | API |
|---|---|---|
| **M6** Séries semestrielles + QR | `/bookings/series`, `/bookings/series/new`, `/bookings/series/[id]`, `/bookings/[id]/confirmation`, `/check-in`, `/check-in/[token]` | `/api/v1/booking-series` (preview, création, validation, refus, annulation, déplacement, re-réservation d’une séance, QR de série), `/api/v1/bookings/:id/confirmation`, `/api/v1/check-in` |
| **M7** Analyse mensuelle | `/analytics/occupancy`, `/analytics/occupancy/rooms/[id]` | `/api/v1/analytics/occupancy/monthly` |
| **M8** Registre patrimonial + états des lieux | `/property`, `/property/buildings/[id]`, `/property/assessments`, `/property/assessments/[id]` | `/api/v1/property/*` |
| **M9** Contrats préventifs + coûts | `/maintenance/contracts`, `/maintenance/contracts/[id]`, `/maintenance/costs` | `/api/v1/maintenance-contracts/*` |

- **Séries** : chaque séance est une réservation ordinaire créée par le moteur existant (règles, conflits,
  priorités/arbitrage, validation, blocages de maintenance, verrou de salle). La prévisualisation est en lecture seule.
- **QR** : le code contient `<id de jeton>.<HMAC serveur>` — aucune donnée personnelle, aucun secret stocké,
  révocable ; il n’est délivré que pour une réservation confirmée. La présence s’enregistre une seule fois,
  de 30 min avant le début jusqu’à la fin de la séance.
- **Taux d’occupation** = heures réservées (confirmées, dans les heures d’ouverture) ÷ heures disponibles
  (heures d’ouverture des jours ouvrés − blocages de maintenance). L’usage constaté est un indicateur séparé,
  calculé à partir des enregistrements de présence.
- **Coûts** = dépenses enregistrées + devis approuvés des tickets réalisés sans dépense saisie (un ticket n’est
  jamais compté deux fois).
