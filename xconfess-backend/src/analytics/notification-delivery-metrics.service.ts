import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { NotificationDeliveryAggregate } from './entities/notification-delivery-aggregate.entity';
import { ANALYTICS_PRIVACY } from './analytics.constants';

export const NOTIFICATION_DELIVERY_OUTCOMES = [
  'queued',
  'sent',
  'skipped',
  'retried',
  'failed',
] as const;

export type NotificationDeliveryMetricOutcome =
  (typeof NOTIFICATION_DELIVERY_OUTCOMES)[number];

export const MAX_NOTIFICATION_DELIVERY_WINDOW_DAYS = 90;

interface DailyNotificationDeliveryRow {
  date: string;
  queued: string | number;
  sent: string | number;
  skipped: string | number;
  retried: string | number;
  failed: string | number;
  total: string | number;
}

export interface NotificationDeliveryTrendBucket {
  date: string;
  suppressed: boolean;
  queued: number | null;
  sent: number | null;
  skipped: number | null;
  retried: number | null;
  failed: number | null;
}

@Injectable()
export class NotificationDeliveryMetricsService {
  constructor(
    @InjectRepository(NotificationDeliveryAggregate)
    private readonly aggregateRepository: Repository<NotificationDeliveryAggregate>,
  ) {}

  async recordOutcome(outcome: NotificationDeliveryMetricOutcome): Promise<void> {
    if (!NOTIFICATION_DELIVERY_OUTCOMES.includes(outcome)) {
      throw new BadRequestException('Unsupported notification delivery outcome');
    }

    const now = new Date();
    const bucketStart = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
    );
    await this.aggregateRepository.query(
      `INSERT INTO "notification_delivery_aggregates"
        ("bucket_start", "outcome", "event_count")
       VALUES ($1, $2, 1)
       ON CONFLICT ("bucket_start", "outcome")
       DO UPDATE SET "event_count" =
         "notification_delivery_aggregates"."event_count" + 1`,
      [bucketStart, outcome],
    );
  }

  async getDailyTrends(
    days: number,
    now = new Date(),
  ): Promise<{
    periodDays: number;
    bucketUnit: 'day';
    minimumCohortSize: number;
    buckets: NotificationDeliveryTrendBucket[];
  }> {
    if (
      !Number.isInteger(days) ||
      days < 1 ||
      days > MAX_NOTIFICATION_DELIVERY_WINDOW_DAYS
    ) {
      throw new BadRequestException(
        `days must be an integer between 1 and ${MAX_NOTIFICATION_DELIVERY_WINDOW_DAYS}`,
      );
    }

    const endAt = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1),
    );
    const startAt = new Date(endAt.getTime() - days * 24 * 60 * 60 * 1000);
    const rows = (await this.aggregateRepository.query(
      `SELECT
         to_char("bucket_start" AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS "date",
         SUM("event_count") FILTER (WHERE "outcome" = 'queued') AS "queued",
         SUM("event_count") FILTER (WHERE "outcome" = 'sent') AS "sent",
         SUM("event_count") FILTER (WHERE "outcome" = 'skipped') AS "skipped",
         SUM("event_count") FILTER (WHERE "outcome" = 'retried') AS "retried",
         SUM("event_count") FILTER (WHERE "outcome" = 'failed') AS "failed",
         SUM("event_count") AS "total"
       FROM "notification_delivery_aggregates"
       WHERE "bucket_start" >= $1 AND "bucket_start" < $2
       GROUP BY to_char("bucket_start" AT TIME ZONE 'UTC', 'YYYY-MM-DD')
       ORDER BY "date" ASC`,
      [startAt, endAt],
    )) as DailyNotificationDeliveryRow[];

    return {
      periodDays: days,
      bucketUnit: 'day',
      minimumCohortSize: ANALYTICS_PRIVACY.MIN_COHORT_SIZE,
      buckets: rows.map((row) => {
        const total = Number(row.total);
        const smallBucket = total < ANALYTICS_PRIVACY.MIN_COHORT_SIZE;
        const count = (value: string | number): number | null => {
          const parsed = Number(value ?? 0);
          return parsed >= ANALYTICS_PRIVACY.MIN_COHORT_SIZE ? parsed : null;
        };
        return {
          date: row.date,
          suppressed: smallBucket,
          queued: smallBucket ? null : count(row.queued),
          sent: smallBucket ? null : count(row.sent),
          skipped: smallBucket ? null : count(row.skipped),
          retried: smallBucket ? null : count(row.retried),
          failed: smallBucket ? null : count(row.failed),
        };
      }),
    };
  }
}
