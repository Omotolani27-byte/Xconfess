# Notification Delivery Reliability

Issue #1695 defines notification delivery as an observable state machine rather
than a best-effort side effect.

## Delivery States

```mermaid
stateDiagram-v2
  [*] --> created: notification row saved
  created --> skipped: user preference, quiet hours, or jobs disabled
  created --> queued: BullMQ job accepted
  queued --> sent: worker delivered email/push
  queued --> retried: transient worker failure
  retried --> sent: retry succeeds
  retried --> dead_lettered: attempts exhausted
  queued --> failed: terminal worker failure
```

State meanings:

- `created`: the in-app notification exists and can be synced after reconnect.
- `queued`: Redis/BullMQ accepted async delivery.
- `sent`: the worker completed delivery.
- `skipped`: delivery was intentionally not enqueued, for example
  `ENABLE_BACKGROUND_JOBS=false` or channel preferences disabled.
- `failed`: processing failed and may be retried.
- `retried`: BullMQ scheduled another attempt.
- `dead-lettered`: attempts are exhausted and the DLQ admin endpoint can inspect
  or replay the job.

## Preference integrity constraints

The notification-preference migration validates existing records before adding
database checks. Invalid timezone names, malformed topic-policy JSON, and
unsupported digest channels are reported as field-level counts without
including preference values. Correct any reported records and retry the
migration. Database constraints then protect writes from concurrent
application paths, in addition to DTO validation.

The migration can be rolled back: its constraints and helper functions are
removed, while preference and digest data remain unchanged.

## Disabled Background Jobs

When `ENABLE_BACKGROUND_JOBS` is anything other than `"true"`, Redis-backed
delivery is disabled by design. The app still creates in-app notifications, logs
explicit skipped delivery, increments `notification_delivery_skipped_total`, and
marks outbox dispatches `SKIPPED` instead of pretending they were delivered.

Sample readiness excerpt:

```json
{
  "backgroundJobMode": "disabled",
  "subsystems": [
    { "name": "redis", "status": "disabled" },
    { "name": "queues", "status": "disabled" }
  ]
}
```

## Idempotency

Notification rows use a nullable `sourceKey` generated from
`userId:type:sourceId`, where `sourceId` comes from `sourceEventId`,
`messageId`, `commentId`, or `reactionId`. The database has a partial unique
index on non-null source keys, and the service returns the existing notification
when a duplicate source event is replayed.

## Preference Preview and Quiet Hours

`POST /api/users/notification-preferences/preview` evaluates the authenticated
user's saved settings merged with the submitted draft. The request requires an
explicit ISO-8601 `previewAt`, so the same input produces the same result. The
response lists representative notification types, configured topic overrides,
effective in-app/email/push outcomes, and validation issues. Preview does not
save preferences, create notifications, or enqueue work. It never accepts a
user ID and never returns channel addresses.

Quiet-hour boundaries use the stored IANA timezone and are evaluated against
the actual instant, not the backend host timezone. A boundary in a spring
forward gap moves to the first valid local minute after the gap. If a boundary
occurs twice during a fall back transition, the earlier instant is selected.
Quiet-hour checks do not create delayed or recurring queue jobs: current
preferences are checked at delivery time, and changing a timezone therefore
does not create duplicate scheduled jobs or a catch-up burst.

Enabled quiet hours require valid, different local start/end times and a valid
IANA timezone. A priority topic may bypass quiet hours, but cannot bypass email
verification; a muted topic remains suppressed.

## Verified Channels

Email destinations must be verified before delivery can be enabled. The
authenticated verification request creates a single-use challenge that expires
after 15 minutes. Only a hash of the challenge token is stored; the destination
is encrypted until confirmation. Confirmation and activation of that address
are committed together. Replayed, expired, or invalid tokens do not change the
previous destination or delivery preferences. Email preference updates reject
activation while the destination is unverified.

Push delivery is not currently configured. The API rejects enabling push
without a verified device endpoint, and the preview identifies that combination
instead of treating it as deliverable.

## Owner-Scoped Delivery Receipts

`GET /api/notifications/:id/delivery-status` returns only the authenticated
owner's email receipt:

```json
{ "state": "queued", "updatedAt": "2026-12-22T12:00:00.000Z" }
```

Stable states are `queued`, `delivered`, `failed` (retries exhausted),
`suppressed` (a current preference prevented delivery), and `not_requested`.
Provider credentials, raw provider responses, and destination addresses are
never included. Receipt fields live on the notification row and have the same
retention as that row; there is no independent receipt retention period.

## Reconnect Sync

The notification gateway joins authenticated clients to `user:<id>` only. On
connect and subscription confirmation it emits `notifications:sync` with the
latest unread notifications and unread count, so a websocket reconnect does not
depend on replaying every missed socket event.

## Diagnostics

Failed async jobs are visible through the existing admin DLQ endpoints:

- `GET /admin/notifications/dlq`
- `POST /admin/notifications/dlq/:jobId/replay`

Outbox rows now distinguish `PENDING`, `PROCESSING`, `COMPLETED`, `SKIPPED`,
and `FAILED`.

## Aggregate delivery trends

Operators with the `VIEW_ANALYTICS` capability can read
`GET /analytics/notifications/delivery?days=30`. The optional `days` value must
be an integer from 1 through 90; results are daily UTC buckets and contain no
message content, email addresses, account identifiers, or per-account history.

The endpoint reads only the aggregate counter table. Delivery enqueue,
successful send, intentional skip, retry, and terminal enqueue/worker failures
increment daily outcome counters; raw notification payloads are not retained
for this report. Buckets with fewer than five outcome events are fully
suppressed, and individual outcome counts below five are returned as `null`.
The response contains at most 90 buckets.

## Notification copy and locales

Email notification templates are keyed by the notification enum and the
outbox-delivered notification event types in
`xconfess-backend/src/notifications/notification-copy.ts`. Each supported
locale has a complete catalog under `xconfess-backend/src/notifications/copy/locales/`.
The backend test command runs `scripts/check-notification-copy.js`, which
fails for missing/empty translations, missing dispatched event templates, or
interpolation-variable drift from English. Template interpolation is escaped
for HTML, and message bodies are deliberately not template variables.
