import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { getQueueToken } from '@nestjs/bullmq';
import { NotificationService } from './notification.service';
import {
  Notification,
  NotificationType,
} from '../entities/notification.entity';
import { NotificationPreference } from '../entities/notification-preference.entity';
import { NOTIFICATION_QUEUE } from '../processors/notification.processor';
import { AppLogger } from '../../logger/logger.service';
import { ConfigService } from '@nestjs/config';
import { User } from '../../user/entities/user.entity';

describe('NotificationService', () => {
  let service: NotificationService;
  let queueMock: { add: jest.Mock };
  let preferenceRepoMock: {
    findOne: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
  };
  let notificationRepoMock: {
    create: jest.Mock;
    save: jest.Mock;
    findOne: jest.Mock;
    find: jest.Mock;
    delete: jest.Mock;
    count: jest.Mock;
  };
  let appLoggerMock: { incrementCounter: jest.Mock; warn: jest.Mock };
  let userRepoMock: { findOne: jest.Mock };

  beforeEach(async () => {
    queueMock = {
      add: jest.fn().mockResolvedValue({ id: 'job-123' }),
    };

    appLoggerMock = {
      incrementCounter: jest.fn(),
      warn: jest.fn(),
    };

    preferenceRepoMock = {
      findOne: jest.fn(),
      create: jest.fn().mockImplementation((p) => p),
      save: jest.fn().mockImplementation(async (p) => p),
    };

    notificationRepoMock = {
      create: jest.fn().mockImplementation((n) => ({ id: 'notif-1', ...n })),
      save: jest.fn().mockImplementation(async (n) => n),
      findOne: jest.fn().mockResolvedValue(null),
      find: jest.fn().mockResolvedValue([]),
      delete: jest.fn().mockResolvedValue({ affected: 0 }),
      count: jest.fn().mockResolvedValue(0),
    };

    userRepoMock = {
      findOne: jest.fn().mockResolvedValue(null),
      save: jest.fn().mockImplementation(async (user) => user),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        NotificationService,
        {
          provide: getRepositoryToken(Notification),
          useValue: notificationRepoMock,
        },
        {
          provide: getRepositoryToken(NotificationPreference),
          useValue: preferenceRepoMock,
        },
        {
          provide: getRepositoryToken(User),
          useValue: userRepoMock,
        },
        {
          provide: getQueueToken(NOTIFICATION_QUEUE),
          useValue: queueMock,
        },
        {
          provide: AppLogger,
          useValue: appLoggerMock,
        },
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn((key: string) =>
              key === 'ENABLE_BACKGROUND_JOBS' ? 'true' : undefined,
            ),
          },
        },
      ],
    }).compile();

    service = module.get<NotificationService>(NotificationService);
    appLoggerMock = module.get<AppLogger>(AppLogger) as any;
  });

  describe('createNotification', () => {
    it('should dispatch an email job to the queue if preferences allow it', async () => {
      // Arrange
      preferenceRepoMock.findOne.mockResolvedValue({
        userId: 'user-1',
        enableInAppNotifications: true,
        enableEmailNotifications: true,
        emailAddress: 'test@example.com',
        inAppNewMessage: true,
        emailNewMessage: true,
        enableQuietHours: false,
      });

      // Act
      await service.createNotification({
        userId: 'user-1',
        type: NotificationType.NEW_MESSAGE,
        title: 'Title',
        message: 'Message',
      });

      // Assert
      expect(queueMock.add).toHaveBeenCalledTimes(1);
      expect(queueMock.add).toHaveBeenCalledWith(
        'send-notification',
        expect.objectContaining({
          notificationId: 'notif-1',
          userId: 'user-1',
          type: NotificationType.NEW_MESSAGE,
          title: 'Title',
          message: 'Message',
        }),
        { jobId: 'email-notif-1' },
      );
    });

    it('should not dispatch an email job if email notifications are disabled', async () => {
      // Arrange
      preferenceRepoMock.findOne.mockResolvedValue({
        userId: 'user-1',
        enableInAppNotifications: true,
        enableEmailNotifications: false,
        emailAddress: 'test@example.com',
        inAppNewMessage: true,
        emailNewMessage: true,
        enableQuietHours: false,
      });

      // Act
      await service.createNotification({
        userId: 'user-1',
        type: NotificationType.NEW_MESSAGE,
        title: 'Title',
        message: 'Message',
      });

      // Assert
      expect(queueMock.add).not.toHaveBeenCalled();
    });

    it('suppresses notifications for a muted topic', async () => {
      preferenceRepoMock.findOne.mockResolvedValue({
        userId: 'user-1',
        enableInAppNotifications: true,
        enableQuietHours: false,
        topicPreferences: {
          privacy: { muted: true },
        },
      });

      const result = await service.createNotification({
        userId: 'user-1',
        type: NotificationType.SYSTEM,
        title: 'Topic update',
        message: 'A followed topic changed',
        metadata: { topic: 'privacy' },
      });

      expect(result).toBeNull();
      expect(notificationRepoMock.save).not.toHaveBeenCalled();
    });

    it('delivers a priority topic notification despite global suppression', async () => {
      preferenceRepoMock.findOne.mockResolvedValue({
        userId: 'user-1',
        enableInAppNotifications: false,
        enableEmailNotifications: false,
        enableQuietHours: true,
        quietHoursStart: '00:00:00',
        quietHoursEnd: '23:59:59',
        topicPreferences: {
          security: { priority: true },
        },
      });

      const result = await service.createNotification({
        userId: 'user-1',
        type: NotificationType.SYSTEM,
        title: 'Security update',
        message: 'A priority topic changed',
        metadata: { topic: 'security' },
      });

      expect(result).toEqual(expect.objectContaining({ id: 'notif-1' }));
      expect(notificationRepoMock.save).toHaveBeenCalled();
    });

    it('should emit queue enqueue metrics when scheduling a notification job', async () => {
      // Arrange
      preferenceRepoMock.findOne.mockResolvedValue({
        userId: 'user-1',
        enableInAppNotifications: true,
        enableEmailNotifications: true,
        emailAddress: 'test@example.com',
        inAppNewMessage: true,
        emailNewMessage: true,
        enableQuietHours: false,
      });

      // Act
      await service.createNotification({
        userId: 'user-1',
        type: NotificationType.NEW_MESSAGE,
        title: 'Title',
        message: 'Message',
      });

      // Assert
      expect(queueMock.add).toHaveBeenCalledTimes(1);
      expect(appLoggerMock.incrementCounter).toHaveBeenCalledWith(
        'notification_queue_enqueued_total',
        1,
        expect.objectContaining({
          queue: NOTIFICATION_QUEUE,
          jobName: 'send-notification',
          notificationType: NotificationType.NEW_MESSAGE,
        }),
      );
    });

    it('suppresses duplicate notifications by deterministic source key', async () => {
      const existingNotification = {
        id: 'notif-existing',
        userId: 'user-1',
        type: NotificationType.COMMENT_REPLY,
        sourceKey: 'user-1:comment_reply:42',
      };

      preferenceRepoMock.findOne.mockResolvedValue({
        userId: 'user-1',
        enableInAppNotifications: true,
        enableEmailNotifications: false,
        inAppNewMessage: true,
        enableQuietHours: false,
      });
      notificationRepoMock.findOne.mockResolvedValue(existingNotification);

      const result = await service.createNotification({
        userId: 'user-1',
        type: NotificationType.COMMENT_REPLY,
        title: 'New reply',
        message: 'A comment arrived',
        metadata: { commentId: 42 },
      });

      expect(result).toBe(existingNotification);
      expect(notificationRepoMock.findOne).toHaveBeenCalledWith({
        where: { sourceKey: 'user-1:comment_reply:42' },
      });
      expect(notificationRepoMock.create).not.toHaveBeenCalled();
      expect(notificationRepoMock.save).not.toHaveBeenCalled();
      expect(appLoggerMock.incrementCounter).toHaveBeenCalledWith(
        'notification_duplicate_suppressed_total',
        1,
        { notificationType: NotificationType.COMMENT_REPLY },
      );
    });

    it('persists sourceKey for message, comment, reaction, and explicit source events', async () => {
      preferenceRepoMock.findOne.mockResolvedValue({
        userId: 'user-1',
        enableInAppNotifications: true,
        enableEmailNotifications: false,
        inAppNewMessage: true,
        enableQuietHours: false,
      });

      await service.createNotification({
        userId: 'user-1',
        type: NotificationType.NEW_MESSAGE,
        title: 'New message',
        message: 'Hello',
        metadata: { messageId: 'message-7' },
      });

      expect(notificationRepoMock.create).toHaveBeenCalledWith(
        expect.objectContaining({
          sourceKey: 'user-1:new_message:message-7',
        }),
      );
    });

    it('returns the existing notification when concurrent sourceKey insert races hit the unique index', async () => {
      const existingNotification = {
        id: 'notif-existing',
        userId: 'user-1',
        type: NotificationType.NEW_MESSAGE,
        sourceKey: 'user-1:new_message:message-7',
      };

      preferenceRepoMock.findOne.mockResolvedValue({
        userId: 'user-1',
        enableInAppNotifications: true,
        enableEmailNotifications: false,
        inAppNewMessage: true,
        enableQuietHours: false,
      });
      notificationRepoMock.findOne
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(existingNotification);
      notificationRepoMock.save.mockRejectedValueOnce({
        code: '23505',
      });

      const result = await service.createNotification({
        userId: 'user-1',
        type: NotificationType.NEW_MESSAGE,
        title: 'New message',
        message: 'Hello',
        metadata: { messageId: 'message-7' },
      });

      expect(result).toBe(existingNotification);
      expect(notificationRepoMock.findOne).toHaveBeenLastCalledWith({
        where: { sourceKey: 'user-1:new_message:message-7' },
      });
    });
  });

  describe('updateUserPreference constraint failures', () => {
    it('surfaces database check-constraint violations without converting them to success', async () => {
      preferenceRepoMock.findOne.mockResolvedValue({
        userId: 'user-1',
        timezone: 'UTC',
      });
      preferenceRepoMock.save.mockRejectedValue({
        code: '23514',
        constraint: 'CHK_notification_preferences_timezone_valid',
      });

      await expect(
        service.updateUserPreference('user-1', { timezone: 'Not/A_Timezone' }),
      ).rejects.toMatchObject({
        code: '23514',
        constraint: 'CHK_notification_preferences_timezone_valid',
      });
    });
  });

  describe('shouldDeliverEmail', () => {
    const preference = {
      userId: '1',
      enableEmailNotifications: true,
      emailAddress: 'person@example.test',
      emailNewMessage: true,
      emailMessageBatch: true,
    };

    it('rechecks the latest category channel preference', async () => {
      preferenceRepoMock.findOne.mockResolvedValue(preference);
      userRepoMock.findOne.mockResolvedValue({
        notificationPreferences: {
          messages: { email: false },
        },
      });

      await expect(
        service.shouldDeliverEmail('1', NotificationType.NEW_MESSAGE),
      ).resolves.toBe(false);
    });

    it('propagates preference lookup errors so queued delivery can retry', async () => {
      preferenceRepoMock.findOne.mockResolvedValue(preference);
      userRepoMock.findOne.mockRejectedValue(new Error('database unavailable'));

      await expect(
        service.shouldDeliverEmail('1', NotificationType.NEW_MESSAGE),
      ).rejects.toThrow('database unavailable');
    });

    describe('clearNotificationHistory', () => {
      it('deletes only a bounded owner-scoped batch and returns a fresh unread count', async () => {
        notificationRepoMock.find.mockResolvedValue([
          { id: 'old-1' },
          { id: 'old-2' },
        ]);
        notificationRepoMock.delete.mockResolvedValue({ affected: 2 });
        notificationRepoMock.count
          .mockResolvedValueOnce(3)
          .mockResolvedValueOnce(4);

        const result = await service.clearNotificationHistory('owner-1', 90, 2);

        expect(notificationRepoMock.find).toHaveBeenCalledWith(
          expect.objectContaining({
            where: expect.objectContaining({ userId: 'owner-1' }),
            take: 2,
            order: { createdAt: 'ASC' },
          }),
        );
        const selectedTypes =
          notificationRepoMock.find.mock.calls[0][0].where.type._value;
        expect(selectedTypes).not.toContain(NotificationType.SYSTEM);
        expect(selectedTypes).toContain(NotificationType.MESSAGE_BATCH);
        expect(notificationRepoMock.delete).toHaveBeenCalledWith(
          expect.objectContaining({
            userId: 'owner-1',
            id: expect.any(Object),
          }),
        );
        expect(result).toMatchObject({
          removedCount: 2,
          unreadCount: 3,
          hasMore: true,
          retentionDays: 90,
        });
      });

      it('is safe to retry after matching notifications have already been removed', async () => {
        notificationRepoMock.find.mockResolvedValue([]);
        notificationRepoMock.count
          .mockResolvedValueOnce(0)
          .mockResolvedValueOnce(0);

        await expect(
          service.clearNotificationHistory('owner-1', 90, 50),
        ).resolves.toMatchObject({
          removedCount: 0,
          unreadCount: 0,
          hasMore: false,
        });
        expect(notificationRepoMock.delete).not.toHaveBeenCalled();
      });
    });

    describe('effective notification preferences', () => {
      it('returns channel state and verification from persisted server policy', async () => {
        preferenceRepoMock.findOne.mockResolvedValue({
          userId: '1',
          enableInAppNotifications: false,
          enableEmailNotifications: true,
          emailAddress: 'verified@example.test',
          enableQuietHours: false,
        });
        userRepoMock.findOne.mockResolvedValue({
          id: 1,
          emailVerified: false,
          notificationPreferences: {
            comments: { inApp: true, email: true, push: false },
            reaction: false,
          },
        });

        const result = await service.getEffectiveNotificationPolicy('1');

        expect(result.preferences.comments).toEqual({
          inApp: true,
          email: true,
          push: false,
        });
        expect(result.effective.categories.comments).toMatchObject({
          inApp: { enabled: false, status: 'disabled' },
          email: { enabled: false, status: 'unverified' },
          push: { enabled: false, status: 'disabled' },
        });
        expect(result.preferences.reactions).toEqual({
          inApp: false,
          email: false,
          push: false,
        });
      });

      it('persists only allowed settings on the authenticated user record', async () => {
        const user = { id: 1, notificationPreferences: { comments: { email: true } } };
        userRepoMock.findOne.mockResolvedValue(user);

        await service.updateEffectiveNotificationPreferences('1', {
          comments: { email: false },
          enableQuietHours: true,
        });

        expect(userRepoMock.save).toHaveBeenCalledWith(
          expect.objectContaining({
            id: 1,
            notificationPreferences: {
              comments: { email: false },
              enableQuietHours: true,
            },
          }),
        );
      });
    });
  });
});
