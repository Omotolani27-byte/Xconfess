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

## Notification history retention

The user endpoint `DELETE /notifications/history` clears at most one bounded
batch of the authenticated user's old **activity** notifications. Activity
includes new-message, message-batch, mention, and comment-reply notifications.
System notifications are protected and are never selected. Audit events are
stored separately and this endpoint does not access or delete them.

`retentionDays` accepts `0`, `30`, `90`, `180`, or `365`; omission defaults to
90 days. `0` clears all eligible history. `limit` accepts 1–100 and defaults
to 50. The response includes `removedCount`, a fresh owner-scoped `unreadCount`,
and `hasMore` so clients can repeat the request until the bounded cleanup is
complete. Repeating a completed batch is safe and removes zero additional
rows. A delete is restricted by authenticated `userId`, selected IDs, activity
type, and age cutoff.

## Effective delivery preferences

`GET /notifications/preferences/effective` returns saved settings and their
effective channel state. `PUT` accepts the same editable preference fields and
returns the server-confirmed saved state. Channel values report `enabled`,
`disabled`, or `unverified`; email requires current email preference, a
configured address, and a verified account. Push is reported as unverified
until a push delivery provider is configured. The settings page keeps its
summary based on the last server response, not unsaved local edits.

## Operator retry safety

The admin DLQ retry endpoint is restricted to authenticated administrators.
Retries use a stable replay job ID, validate the notification event shape,
reject permanent delivery failures, and re-check current consent, email
verification, topic mute, channel preference, and delivery state before
enqueueing. Repeated operator requests are deduplicated against both recorded
replay state and the main queue. A retry that is no longer permitted remains
in the DLQ. Audit records include outcomes and operation metadata only; they
omit notification content, recipient address, and raw failure text.

Notification events are versioned in synthetic fixtures under
`xconfess-backend/test/fixtures/notifications/events/` and
`xconfess-frontend/tests/fixtures/notifications/events/`. Producers may add
optional fields without a version bump. Removing or changing a required field
requires a new fixture version and a transition in which consumers support
both versions before the old shape is retired. Backend consumers retain
support for v0 `{ userId, notificationId }` jobs by resolving the notification
only when both identifiers match the caller's owned row; new jobs use the
complete v1 event shape.
