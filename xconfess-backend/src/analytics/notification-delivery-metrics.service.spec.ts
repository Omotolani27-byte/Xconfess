import { getRepositoryToken } from '@nestjs/typeorm';
import { Test } from '@nestjs/testing';
import { NotificationDeliveryAggregate } from './entities/notification-delivery-aggregate.entity';
import { NotificationDeliveryMetricsService } from './notification-delivery-metrics.service';

describe('NotificationDeliveryMetricsService', () => {
  let service: NotificationDeliveryMetricsService;
  let aggregateRepository: { query: jest.Mock };

  beforeEach(async () => {
    aggregateRepository = { query: jest.fn() };
    const moduleRef = await Test.createTestingModule({
      providers: [
        NotificationDeliveryMetricsService,
        {
          provide: getRepositoryToken(NotificationDeliveryAggregate),
          useValue: aggregateRepository,
        },
      ],
    }).compile();
    service = moduleRef.get(NotificationDeliveryMetricsService);
  });

  it('stores only a daily bucket and an allowlisted outcome with an atomic increment', async () => {
    await service.recordOutcome('queued');

    const [query, parameters] = aggregateRepository.query.mock.calls[0];
    expect(query).toContain('ON CONFLICT ("bucket_start", "outcome")');
    expect(query).toContain('"event_count" + 1');
    expect(parameters[0]).toBeInstanceOf(Date);
    expect(parameters[0].toISOString()).toMatch(/T00:00:00\.000Z$/);
    expect(parameters[1]).toBe('queued');
    expect(parameters).toHaveLength(2);
  });

  it('returns capped daily aggregates and suppresses small buckets and outcome cells', async () => {
    aggregateRepository.query.mockResolvedValue([
      {
        date: '2026-12-21',
        queued: '8',
        sent: '5',
        skipped: '0',
        retried: '1',
        failed: '1',
        total: '16',
      },
      {
        date: '2026-12-22',
        queued: '2',
        sent: '2',
        skipped: '0',
        retried: '0',
        failed: '0',
        total: '4',
      },
    ]);

    const result = await service.getDailyTrends(
      30,
      new Date('2026-12-22T12:00:00.000Z'),
    );

    expect(result).toEqual({
      periodDays: 30,
      bucketUnit: 'day',
      minimumCohortSize: 5,
      buckets: [
        {
          date: '2026-12-21',
          suppressed: false,
          queued: 8,
          sent: 5,
          skipped: null,
          retried: null,
          failed: null,
        },
        {
          date: '2026-12-22',
          suppressed: true,
          queued: null,
          sent: null,
          skipped: null,
          retried: null,
          failed: null,
        },
      ],
    });

    const [query, parameters] = aggregateRepository.query.mock.calls[0];
    expect(query).toContain('FROM "notification_delivery_aggregates"');
    expect(query).not.toMatch(/recipient|email|message|content|user_id/i);
    expect(parameters).toHaveLength(2);
    expect(parameters[1].getTime() - parameters[0].getTime()).toBe(
      30 * 24 * 60 * 60 * 1000,
    );
    expect(Object.keys(result.buckets[0])).toEqual([
      'date',
      'suppressed',
      'queued',
      'sent',
      'skipped',
      'retried',
      'failed',
    ]);
  });

  it.each([0, -1, 91, 1.5, Number.NaN])(
    'rejects invalid or oversized windows (%s days)',
    async (days) => {
      await expect(service.getDailyTrends(days)).rejects.toThrow(
        'days must be an integer between 1 and 90',
      );
      expect(aggregateRepository.query).not.toHaveBeenCalled();
    },
  );

  it('propagates aggregate persistence failures so callers can observe them', async () => {
    aggregateRepository.query.mockRejectedValue(new Error('database unavailable'));

    await expect(service.recordOutcome('failed')).rejects.toThrow(
      'database unavailable',
    );
  });
});
