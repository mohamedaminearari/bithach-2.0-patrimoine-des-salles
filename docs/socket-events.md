# Événements temps réel (Socket.IO)

Contrat typé dans [`packages/shared/src/socket-events.ts`](../packages/shared/src/socket-events.ts),
partagé par le serveur (`apps/api/src/realtime`) et le client (`apps/web/src/lib/socket.ts`).

## Connexion

- URL : API (`http://localhost:4000`, chemin `/socket.io`), transports WebSocket puis polling.
- Authentification au handshake : `auth: { token: <JWT d’accès> }`. Le jeton est vérifié et
  l’utilisateur rechargé depuis PostgreSQL ; en cas d’expiration, le client rafraîchit sa session
  puis se reconnecte.
- À la connexion, le socket rejoint automatiquement `user:{userId}`.

## Salons logiques

| Salon | Contenu | Autorisation |
|---|---|---|
| `room:{roomId}` | Occupation d’une salle | tout utilisateur authentifié (salle existante) |
| `building:{buildingId}` | Occupation d’un bâtiment | tout utilisateur authentifié (bâtiment existant) |
| `department:{departmentId}` | Réservations liées au département | membres du département, doyen de la faculté, ATS, rectorat |
| `user:{userId}` | Notifications personnelles | rejoint automatiquement, jamais sur demande |
| `booking:{bookingId}` | Suivi d’une réservation | demandeur, gestionnaires de la salle, arbitres |

Le client ne rejoint jamais un salon directement : chaque demande est validée (Zod) puis autorisée
côté serveur. Au-delà de 60 abonnements, les demandes sont refusées.

## Client → serveur

Chaque événement accepte un accusé `(res: { ok: boolean, error?: { code, message } }) => void`.

| Événement | Charge utile |
|---|---|
| `calendar:subscribe` | `{ scope: 'room' \| 'building' \| 'department', id }` |
| `calendar:unsubscribe` | idem |
| `booking:watch` | `{ bookingId }` |
| `booking:unwatch` | `{ bookingId }` |
| `notification:mark_read` | `{ notificationId }` (uniquement ses propres notifications) |

## Serveur → client

Les événements sont émis **après le commit** de la transaction correspondante.

| Événement | Charge utile | Destinataires |
|---|---|---|
| `booking:created` | `{ event: CalendarEvent, previousStatus, actorId }` | `room`, `building`, `department`, `booking`, `user` du demandeur |
| `booking:confirmed` | idem | idem |
| `booking:updated` | idem (déplacement, signalement maintenance, mise en arbitrage) | idem + ancienne salle lors d’un déplacement |
| `booking:cancelled` | idem (annulation ou refus) | idem |
| `booking:arbitration_required` | `{ arbitrationId, bookingId, roomId, buildingId, bookingType, startsAt, endsAt, decision: null }` | salons d’occupation de la salle |
| `booking:arbitration_resolved` | idem avec `decision` | salons d’occupation + personnes concernées |
| `calendar:room_updated` | `{ roomId, buildingId, status, reason }` | `room`, `building`, `department` |
| `maintenance:room_blocked` | `{ roomId, buildingId, blockId, ticketId, ticketNumber, startsAt, endsAt, affectedBookingIds }` | `room`, `building`, `department` |
| `maintenance:room_released` | `{ roomId, buildingId, ticketId, ticketNumber }` | `room`, `building`, `department` |
| `maintenance:ticket_updated` | `{ ticketId, ticketNumber, roomId, buildingId, status, progressPercent }` | `room`, `building`, déclarant, agent assigné |
| `notification:new` | `Notification` | `user:{destinataire}` |

`CalendarEvent` est une projection **assainie** : identifiant, salle, bâtiment, département, intitulé,
type, statut, horaires, indicateur de maintenance. Elle ne contient ni motif, ni e-mail, ni identité
du demandeur (`organizerName: null`) : les détails restent accessibles via l’API REST selon les droits.

## Côté interface

- `SocketProvider` : connexion authentifiée, toasts des notifications, invalidation des requêtes
  TanStack Query (`bookings`, `dashboard`, `maintenance`, `rooms`).
- `useCalendarRealtime(channels)` : abonnement aux salons de la vue courante (salle, bâtiment ou tous
  les bâtiments), réabonnement automatique à la reconnexion, rafraîchissement du calendrier et
  surbrillance des créneaux modifiés.
- Fiche réservation : `booking:watch` pour suivre les changements de statut en direct.

## Plusieurs instances

Avec `SOCKET_REDIS_ADAPTER=true`, `@socket.io/redis-adapter` propage les émissions entre instances
de l’API via Redis pub/sub.
