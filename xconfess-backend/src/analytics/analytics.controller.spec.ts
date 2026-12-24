import { Test, TestingModule } from '@nestjs/testing';
import { AnalyticsController } from './analytics.controller';
import { AnalyticsService } from './analytics.service';
import { NotificationDeliveryMetricsService } from './notification-delivery-metrics.service';
import { CAPABILITY_METADATA_KEY } from '../auth/capabilities/require-capability.decorator';
import { CAPABILITY_VIEW_ANALYTICS } from '../auth/capabilities/capability.constants';
import { CapabilityGuard } from '../auth/capabilities/capability.guard';
import { Reflector } from '@nestjs/core';
import { ExecutionContext } from '@nestjs/common';

describe('AnalyticsController', () => {
  let controller: AnalyticsController;
  let deliveryMetrics: { getDailyTrends: jest.Mock };

  beforeEach(async () => {
    deliveryMetrics = {
      getDailyTrends: jest.fn().mockResolvedValue({ buckets: [] }),
    };
    const module: TestingModule = await Test.createTestingModule({
      controllers: [AnalyticsController],
      providers: [
        { provide: AnalyticsService, useValue: {} },
        {
          provide: NotificationDeliveryMetricsService,
          useValue: deliveryMetrics,
        },
      ],
    }).compile();

    controller = module.get<AnalyticsController>(AnalyticsController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it('requires analytics capability and forwards the bounded window to aggregates', async () => {
    const metadata = Reflect.getMetadata(
      CAPABILITY_METADATA_KEY,
      AnalyticsController.prototype.getNotificationDeliveryTrends,
    );
    expect(metadata.capabilities).toEqual([CAPABILITY_VIEW_ANALYTICS]);

    await controller.getNotificationDeliveryTrends(90);

    expect(deliveryMetrics.getDailyTrends).toHaveBeenCalledWith(90);
  });

  it('denies ordinary accounts and allows operators with analytics capability', () => {
    const handler = AnalyticsController.prototype.getNotificationDeliveryTrends;
    const guard = new CapabilityGuard(new Reflector());
    const makeContext = (role: string) =>
      ({
        getHandler: () => handler,
        getClass: () => AnalyticsController,
        switchToHttp: () => ({ getRequest: () => ({ user: { role } }) }),
      }) as unknown as ExecutionContext;

    expect(() => guard.canActivate(makeContext('user'))).toThrow(
      'Insufficient permissions',
    );
    expect(guard.canActivate(makeContext('admin'))).toBe(true);
  });
});
