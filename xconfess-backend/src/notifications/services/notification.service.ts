import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, MoreThan, In, LessThan } from 'typeorm';
import {
  Notification,
  NotificationType,
} from '../entities/notification.entity';
import { NotificationPreference } from '../entities/notification-preference.entity';
import { NOTIFICATION_QUEUE } from '../processors/notification.processor';
import { CreateNotificationDto, NotificationQueryDto } from '../dto/notification.dto';
import { Queue } from 'bullmq';
import { AppLogger } from '../../logger/logger.service';
import { ConfigService } from '@nestjs/config';
import { User } from '../../user/entities/user.entity';
import { CorrelationContext } from '../../common/correlation/correlation.context';
import {
  NotificationDeliveryOutcome,
  NotificationDeliveryState,
} from '../delivery-state';
import { getNotificationChannelPreferences } from '../notification-channel-preferences';
import {
  getNotificationRetentionClass,
  NotificationRetentionClass,
} from '../notification-retention';

const POLICY_CATEGORIES = [
  'reactions',
  'comments',
  'mentions',
  'tips',
  'reports',
  'system',
] as const;
const POLICY_CHANNELS = ['inApp', 'email', 'push'] as const;

type PolicyCategory = (typeof POLICY_CATEGORIES)[number];
type PolicyChannel = (typeof POLICY_CHANNELS)[number];

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === 'string';
}

@Injectable()
export class NotificationService {
  constructor(
    @InjectRepository(Notification)
    private notificationRepository: Repository<Notification>,
    @InjectRepository(NotificationPreference)
    private preferenceRepository: Repository<NotificationPreference>,
    @InjectRepository(User)
    private userRepository: Repository<User>,
    @InjectQueue(NOTIFICATION_QUEUE)
    private notificationQueue: Queue,
    private readonly appLogger: AppLogger,
    private readonly configService: ConfigService,
  ) {}

  async enqueueNotification(
    type: string,
    payload: any,
    jobId?: string,
  ): Promise<NotificationDeliveryOutcome> {
    if (this.configService.get<string>('ENABLE_BACKGROUND_JOBS') !== 'true') {
      const requestId =
        payload?.requestId || payload?.messageId || jobId || 'unknown';
      this.appLogger.warn(
        `[BackgroundJobDisabled] Enqueue skipped for queue "${NOTIFICATION_QUEUE}": type=${type} requestId=${requestId} jobId=${jobId || 'none'}`,
        'NotificationService',
      );
      this.appLogger.incrementCounter('notification_delivery_skipped_total', 1, {
        queue: NOTIFICATION_QUEUE,
        notificationType: type,
        reason: 'background_jobs_disabled',
      });
      return {
        state: NotificationDeliveryState.SKIPPED,
        reason: 'background_jobs_disabled',
        queue: NOTIFICATION_QUEUE,
        jobId,
      };
    }

    const userId = payload?.userId || payload?.recipientId;
    const actorId =
      payload?.actorId ||
      payload?.senderId ||
      payload?.initiatorId ||
      payload?.metadata?.actorId ||
      payload?.metadata?.senderId;

    if (userId && actorId) {
      const recipientNum = parseInt(String(userId), 10);
      const actorNum = parseInt(String(actorId), 10);

      if (!isNaN(recipientNum) && !isNaN(actorNum) && recipientNum !== actorNum) {
        try {
          const recipient = await this.userRepository.findOne({ where: { id: recipientNum } });
          const actor = await this.userRepository.findOne({ where: { id: actorNum } });

          // Precedence: Block > Mute > Allow
          const isBlocked =
            Boolean(recipient?.isUserBlocked(actorNum)) ||
            Boolean(actor?.isUserBlocked(recipientNum));

          if (isBlocked) {
            this.appLogger.warn(
              `enqueueNotification skipped (actor blocked): type=${type} recipient=${recipientNum} actor=${actorNum}`,
              'NotificationService',
            );
            this.appLogger.incrementCounter('notification_delivery_skipped_total', 1, {
              queue: NOTIFICATION_QUEUE,
              notificationType: type,
              reason: 'actor_blocked',
            });
            return {
              state: NotificationDeliveryState.SKIPPED,
              reason: 'actor_blocked',
              queue: NOTIFICATION_QUEUE,
              jobId,
            };
          }

          const isMuted = Boolean(recipient?.isUserMuted(actorNum));
          if (isMuted) {
            this.appLogger.warn(
              `enqueueNotification skipped (actor muted): type=${type} recipient=${recipientNum} actor=${actorNum}`,
              'NotificationService',
            );
            this.appLogger.incrementCounter('notification_delivery_skipped_total', 1, {
              queue: NOTIFICATION_QUEUE,
              notificationType: type,
              reason: 'actor_muted',
            });
            return {
              state: NotificationDeliveryState.SKIPPED,
              reason: 'actor_muted',
              queue: NOTIFICATION_QUEUE,
              jobId,
            };
          }
        } catch (err) {
          this.appLogger.warn(
            `Failed to evaluate block/mute precedence in enqueueNotification: ${err}`,
            'NotificationService',
          );
        }
      }
    }

    if (userId) {
      const canDeliver = await this.shouldDeliverEmail(
        userId,
        type,
        payload?.metadata?.topic,
      );
      if (!canDeliver) {
        this.appLogger.warn(
          `enqueueNotification skipped (email preference disabled): type=${type} userId=${userId}`,
          'NotificationService',
        );
        this.appLogger.incrementCounter('notification_delivery_skipped_total', 1, {
          queue: NOTIFICATION_QUEUE,
          notificationType: type,
          reason: 'email_preference_disabled',
        });
        return {
          state: NotificationDeliveryState.SKIPPED,
          reason: 'email_preference_disabled',
          queue: NOTIFICATION_QUEUE,
          jobId,
        };
      }
    }

    await this.notificationQueue.add(
      'send-notification',
      {
        ...payload,
        type,
        correlationId: CorrelationContext.getOrGenerateRequestId(),
      },
      { jobId },
    );

    this.appLogger.incrementCounter('notification_queue_enqueued_total', 1, {
      queue: NOTIFICATION_QUEUE,
      jobName: 'send-notification',
      notificationType: type,
    });

    return {
      state: NotificationDeliveryState.QUEUED,
      queue: NOTIFICATION_QUEUE,
      jobName: 'send-notification',
      jobId,
    };
  }

  /**
   * Check whether a user should receive a realtime (in-app/WebSocket) notification.
   * Pulls fresh preferences from DB to avoid stale cached decisions.
   */
  async shouldDeliverRealtime(
    userId: string,
    type: string,
    topic?: string,
  ): Promise<boolean> {
    try {
      const preference = await this.getUserPreference(userId);
      const topicPreference = await this.getTopicPreferenceForUser(
        userId,
        topic,
        preference,
      );
      if (topicPreference?.muted) return false;
      if (topicPreference?.priority) return true;

      if (!preference.enableInAppNotifications) return false;

      const channelPrefs = await this.getUserChannelPreferences(
        userId,
        type as NotificationType,
      );
      if (channelPrefs && !channelPrefs.inApp) return false;

      if (await this.isQuietHoursForUser(userId, preference)) return false;

      return true;
    } catch {
      return false;
    }
  }

  /**
   * Check whether a user should receive an email notification.
   * Pulls fresh preferences from DB to avoid stale cached decisions.
   */
  async shouldDeliverEmail(
    userId: string,
    type: string,
    topic?: string,
  ): Promise<boolean> {
    const preference = await this.getUserPreference(userId);
    const topicPreference = await this.getTopicPreferenceForUser(
      userId,
      topic,
      preference,
    );
    if (topicPreference?.muted) return false;
    if (topicPreference?.priority) return true;

    if (!preference.enableEmailNotifications || !preference.emailAddress) {
      return false;
    }

    if (
      type === NotificationType.NEW_MESSAGE &&
      !preference.emailNewMessage
    ) {
      return false;
    }
    if (
      type === NotificationType.MESSAGE_BATCH &&
      !preference.emailMessageBatch
    ) {
      return false;
    }

    const channelPrefs = await this.getUserChannelPreferences(
      userId,
      type as NotificationType,
    );
    if (channelPrefs && !channelPrefs.email) return false;

    return true;
  }

  async createNotification(
    dto: CreateNotificationDto,
  ): Promise<Notification | null> {
    const actorId = dto.metadata?.actorId || dto.metadata?.senderId;
    if (dto.userId && actorId) {
      const recipientNum = parseInt(String(dto.userId), 10);
      const actorNum = parseInt(String(actorId), 10);
      if (!isNaN(recipientNum) && !isNaN(actorNum) && recipientNum !== actorNum) {
        try {
          const recipient = await this.userRepository.findOne({ where: { id: recipientNum } });
          const actor = await this.userRepository.findOne({ where: { id: actorNum } });
          if (
            recipient?.isUserBlocked(actorNum) ||
            actor?.isUserBlocked(recipientNum) ||
            recipient?.isUserMuted(actorNum)
          ) {
            return null;
          }
        } catch {
          // Gracefully continue
        }
      }
    }

    const preference = await this.getUserPreference(dto.userId);
    const topicPreference = await this.getTopicPreferenceForUser(
      dto.userId,
      dto.metadata?.topic,
      preference,
    );
    if (topicPreference?.muted) return null;

    // Check if user wants this type of notification (NotificationPreference table)
    if (
      !topicPreference?.priority &&
      !this.shouldSendNotification(preference, dto.type)
    ) {
      return null;
    }

    // Check user-level notification preferences (category × channel matrix)
    const channelPrefs = await this.getUserChannelPreferences(dto.userId, dto.type);
    if (!topicPreference?.priority && channelPrefs && !channelPrefs.inApp) {
      return null;
    }

    // Check if we're in quiet hours (check both preference systems)
    if (
      !topicPreference?.priority &&
      (await this.isQuietHoursForUser(dto.userId, preference))
    ) {
      return null;
    }

    const sourceKey = dto.sourceKey ?? this.buildSourceKey(dto);
    if (sourceKey) {
      const existing = await this.notificationRepository.findOne({
        where: { sourceKey },
      });
      if (existing) {
        this.appLogger.incrementCounter('notification_duplicate_suppressed_total', 1, {
          notificationType: dto.type,
        });
        return existing;
      }
    }

    const notification = this.notificationRepository.create({
      ...dto,
      sourceKey: sourceKey ?? undefined,
    });
    try {
      await this.notificationRepository.save(notification);
    } catch (error) {
      if (sourceKey && this.isUniqueViolation(error)) {
        const existing = await this.notificationRepository.findOne({
          where: { sourceKey },
        });
        if (existing) {
          this.appLogger.incrementCounter(
            'notification_duplicate_suppressed_total',
            1,
            { notificationType: dto.type },
          );
          return existing;
        }
      }
      throw error;
    }

    // Queue for email notification if enabled and background jobs are active
    if (
      preference.enableEmailNotifications &&
      this.shouldSendEmail(preference, dto.type) &&
      (channelPrefs ? channelPrefs.email : true) &&
      this.configService.get<string>('ENABLE_BACKGROUND_JOBS') === 'true'
    ) {
      await this.notificationQueue.add(
        'send-notification',
        {
          notificationId: notification.id,
          userId: dto.userId,
          type: dto.type,
          title: dto.title,
          message: dto.message,
          metadata: dto.metadata,
        },
        { jobId: `email-${notification.id}` },
      );

      this.appLogger.incrementCounter('notification_queue_enqueued_total', 1, {
        queue: NOTIFICATION_QUEUE,
        jobName: 'send-notification',
        notificationType: dto.type,
      });
    } else if (this.configService.get<string>('ENABLE_BACKGROUND_JOBS') !== 'true') {
      this.appLogger.warn(
        `[BackgroundJobDisabled] Email enqueue skipped for notification ${notification.id}: type=${dto.type} userId=${dto.userId}`,
        'NotificationService',
      );
      this.appLogger.incrementCounter('notification_delivery_skipped_total', 1, {
        queue: NOTIFICATION_QUEUE,
        notificationType: dto.type,
        reason: 'background_jobs_disabled',
      });
    }

    return notification;
  }

  private buildSourceKey(dto: CreateNotificationDto): string | null {
    const metadata = dto.metadata || {};
    const sourceId =
      metadata.sourceEventId ||
      metadata.messageId ||
      metadata.commentId ||
      metadata.reactionId;

    if (!sourceId) {
      return null;
    }

    return `${dto.userId}:${dto.type}:${String(sourceId)}`;
  }

  private isUniqueViolation(error: unknown): boolean {
    if (!error || typeof error !== 'object') {
      return false;
    }

    const driverError = (error as { driverError?: { code?: string } })
      .driverError;
    const code = (error as { code?: string }).code || driverError?.code;
    return code === '23505';
  }

  async createMessageNotification(
    userId: string,
    senderId: string,
    messageId: string,
    messagePreview: string,
  ): Promise<void> {
    const preference = await this.getUserPreference(userId);

    // Check for recent notifications to determine if we should batch
    const recentNotifications = await this.getRecentMessageNotifications(
      userId,
      preference.batchWindowMinutes,
    );

    if (recentNotifications.length >= preference.batchThreshold - 1) {
      // Create batch notification
      await this.createBatchNotification(
        userId,
        recentNotifications,
        messageId,
      );
    } else {
      // Create individual notification
      await this.createNotification({
        type: NotificationType.NEW_MESSAGE,
        userId,
        title: 'New Message',
        message: messagePreview,
        metadata: {
          messageId,
          senderId,
        },
      });
    }
  }

  private async createBatchNotification(
    userId: string,
    recentNotifications: Notification[],
    newMessageId: string,
  ): Promise<void> {
    const messageIds = [
      ...recentNotifications.map((n) => n.metadata?.messageId).filter(Boolean),
      newMessageId,
    ];

    const count = messageIds.length;

    // Create batch notification
    await this.createNotification({
      type: NotificationType.MESSAGE_BATCH,
      userId,
      title: `${count} New Messages`,
      message: `You have ${count} unread messages`,
      metadata: {
        messageCount: count,
        messageIds,
      },
    });

    // Mark individual notifications as read to avoid duplicates
    await this.notificationRepository.update(
      recentNotifications.map((n) => n.id),
      { isRead: true, readAt: new Date() },
    );
  }

  async getUserNotifications(
    userId: string,
    query: NotificationQueryDto,
  ): Promise<{
    notifications: Notification[];
    total: number;
    unreadCount: number;
  }> {
    const { page, limit, unreadOnly } = query;
    const pageNum = page && page > 0 ? page : 1;
    const limitNum = limit && limit > 0 ? limit : 20;
    const skip = (pageNum - 1) * limitNum;

    const whereClause: any = { userId };
    if (unreadOnly) {
      whereClause.isRead = false;
    }

    const [notifications, total] =
      await this.notificationRepository.findAndCount({
        where: whereClause,
        order: { createdAt: 'DESC' },
        skip,
        take: limitNum,
      });

    const unreadCount = await this.notificationRepository.count({
      where: { userId, isRead: false },
    });

    return { notifications, total, unreadCount };
  }

  async markAsRead(
    notificationId: string,
    userId: string,
  ): Promise<Notification> {
    const notification = await this.notificationRepository.findOne({
      where: { id: notificationId, userId },
    });

    if (!notification) {
      throw new NotFoundException('Notification not found');
    }

    notification.isRead = true;
    notification.readAt = new Date();
    return this.notificationRepository.save(notification);
  }

  async markAllAsRead(userId: string): Promise<void> {
    await this.notificationRepository.update(
      { userId, isRead: false },
      { isRead: true, readAt: new Date() },
    );
  }

  async clearNotificationHistory(
    userId: string,
    retentionDays: number,
    batchSize: number,
  ): Promise<{
    removedCount: number;
    unreadCount: number;
    hasMore: boolean;
    retentionDays: number;
  }> {
    const activityTypes = Object.values(NotificationType).filter(
      (type) =>
        getNotificationRetentionClass(type) ===
        NotificationRetentionClass.ACTIVITY,
    );
    const cutoff = new Date(
      Date.now() - retentionDays * 24 * 60 * 60 * 1000,
    );
    const criteria = {
      userId,
      type: In(activityTypes),
      createdAt: LessThan(cutoff),
    };
    const candidates = await this.notificationRepository.find({
      where: criteria,
      select: ['id'],
      order: { createdAt: 'ASC' },
      take: batchSize,
    });

    let removedCount = 0;
    if (candidates.length > 0) {
      const result = await this.notificationRepository.delete({
        ...criteria,
        id: In(candidates.map(({ id }) => id)),
      });
      removedCount = result.affected ?? 0;
    }

    const [unreadCount, remainingCount] = await Promise.all([
      this.notificationRepository.count({
        where: { userId, isRead: false },
      }),
      this.notificationRepository.count({ where: criteria }),
    ]);

    return {
      removedCount,
      unreadCount,
      hasMore: remainingCount > 0,
      retentionDays,
    };
  }

  async getUserPreference(userId: string): Promise<NotificationPreference> {
    let preference = await this.preferenceRepository.findOne({
      where: { userId },
    });

    if (!preference) {
      preference = this.preferenceRepository.create({ userId });
      await this.preferenceRepository.save(preference);
    }

    return preference;
  }

  async updateUserPreference(
    userId: string,
    updates: Partial<NotificationPreference>,
  ): Promise<NotificationPreference> {
    const preference = await this.getUserPreference(userId);
    Object.assign(preference, updates);
    return this.preferenceRepository.save(preference);
  }

  async getEffectiveNotificationPolicy(userId: string) {
    const [preference, user] = await Promise.all([
      this.getUserPreference(userId),
      this.userRepository.findOne({ where: { id: Number(userId) } }),
    ]);
    const stored = user?.notificationPreferences || {};
    const preferences = {
      reactions: this.readCategoryPreferences(
        stored.reactions ?? stored.reaction,
      ),
      comments: this.readCategoryPreferences(
        stored.comments ?? stored.comment,
      ),
      mentions: this.readCategoryPreferences(
        stored.mentions ?? stored.mention,
      ),
      tips: this.readCategoryPreferences(stored.tips ?? stored.tip),
      reports: this.readCategoryPreferences(
        stored.reports ?? stored.moderation,
      ),
      system: this.readCategoryPreferences(stored.system),
      enableQuietHours:
        typeof stored.enableQuietHours === 'boolean'
          ? stored.enableQuietHours
          : preference.enableQuietHours,
      quietHoursStart:
        typeof stored.quietHoursStart === 'string'
          ? stored.quietHoursStart.slice(0, 5)
          : preference.quietHoursStart?.slice(0, 5) ?? '22:00',
      quietHoursEnd:
        typeof stored.quietHoursEnd === 'string'
          ? stored.quietHoursEnd.slice(0, 5)
          : preference.quietHoursEnd?.slice(0, 5) ?? '08:00',
      timezone:
        typeof stored.timezone === 'string'
          ? stored.timezone
          : preference.timezone ?? null,
    };

    const effectiveCategories = Object.fromEntries(
      POLICY_CATEGORIES.map((category) => {
        const categoryPreferences = preferences[category];
        const channels = Object.fromEntries(
          POLICY_CHANNELS.map((channel) => {
            const requested = categoryPreferences[channel];
            if (!requested) {
              return [channel, { enabled: false, status: 'disabled' }];
            }
            if (channel === 'inApp') {
              const enabled = preference.enableInAppNotifications;
              return [
                channel,
                {
                  enabled,
                  status: enabled ? 'enabled' : 'disabled',
                },
              ];
            }
            if (channel === 'email') {
              if (!preference.enableEmailNotifications) {
                return [channel, { enabled: false, status: 'disabled' }];
              }
              if (!preference.emailAddress) {
                return [channel, { enabled: false, status: 'disabled' }];
              }
              if (!user?.emailVerified) {
                return [
                  channel,
                  { enabled: false, status: 'unverified' },
                ];
              }
              return [channel, { enabled: true, status: 'enabled' }];
            }
            return [channel, { enabled: false, status: 'unverified' }];
          }),
        );
        return [category, channels];
      }),
    );

    return {
      preferences,
      effective: {
        categories: effectiveCategories,
        quietHours: {
          enabled: preferences.enableQuietHours,
          start: preferences.quietHoursStart,
          end: preferences.quietHoursEnd,
          timezone: preferences.timezone,
        },
      },
    };
  }

  async updateEffectiveNotificationPreferences(
    userId: string,
    updates: unknown,
  ): Promise<void> {
    if (!isRecord(updates)) {
      throw new BadRequestException('Notification preferences must be an object');
    }

    const user = await this.userRepository.findOne({
      where: { id: Number(userId) },
    });
    if (!user) throw new NotFoundException('User not found');

    const patch: Record<string, unknown> = {};
    for (const category of POLICY_CATEGORIES) {
      if (updates[category] === undefined) continue;
      if (!isRecord(updates[category])) {
        throw new BadRequestException(
          `Notification preference "${category}" must be an object`,
        );
      }
      const channels: Record<string, boolean> = {};
      for (const channel of POLICY_CHANNELS) {
        const value = updates[category][channel];
        if (value !== undefined) {
          if (typeof value !== 'boolean') {
            throw new BadRequestException(
              `Notification preference "${category}.${channel}" must be a boolean`,
            );
          }
          channels[channel] = value;
        }
      }
      patch[category] = {
        ...(isRecord(user.notificationPreferences?.[category])
          ? user.notificationPreferences[category]
          : {}),
        ...channels,
      };
    }

    for (const field of [
      'enableQuietHours',
      'quietHoursStart',
      'quietHoursEnd',
      'timezone',
    ] as const) {
      if (updates[field] === undefined) continue;
      const valid =
        field === 'enableQuietHours'
          ? typeof updates[field] === 'boolean'
          : updates[field] === null || typeof updates[field] === 'string';
      if (!valid) {
        throw new BadRequestException(
          `Notification preference "${field}" is invalid`,
        );
      }
      patch[field] = updates[field];
    }

    user.notificationPreferences = {
      ...(user.notificationPreferences || {}),
      ...patch,
    };
    await this.userRepository.save(user);

    const preferenceUpdates: Partial<NotificationPreference> = {};
    if (typeof patch.enableQuietHours === 'boolean') {
      preferenceUpdates.enableQuietHours = patch.enableQuietHours;
    }
    const quietHoursStart = patch.quietHoursStart;
    if (isNullableString(quietHoursStart)) {
      preferenceUpdates.quietHoursStart = quietHoursStart;
    }
    const quietHoursEnd = patch.quietHoursEnd;
    if (isNullableString(quietHoursEnd)) {
      preferenceUpdates.quietHoursEnd = quietHoursEnd;
    }
    const timezone = patch.timezone;
    if (isNullableString(timezone)) {
      preferenceUpdates.timezone = timezone;
    }
    if (Object.keys(preferenceUpdates).length > 0) {
      await this.updateUserPreference(userId, preferenceUpdates);
    }
  }

  private readCategoryPreferences(value: unknown): Record<PolicyChannel, boolean> {
    const saved = isRecord(value) ? value : {};
    return Object.fromEntries(
      POLICY_CHANNELS.map((channel) => [
        channel,
        typeof value === 'boolean'
          ? value
          : typeof saved[channel] === 'boolean'
            ? saved[channel]
            : true,
      ]),
    ) as Record<PolicyChannel, boolean>;
  }

  private async getRecentMessageNotifications(
    userId: string,
    windowMinutes: number,
  ): Promise<Notification[]> {
    const windowStart = new Date(Date.now() - windowMinutes * 60 * 1000);

    return this.notificationRepository.find({
      where: {
        userId,
        type: NotificationType.NEW_MESSAGE,
        createdAt: MoreThan(windowStart),
        isRead: false,
      },
      order: { createdAt: 'DESC' },
    });
  }

  private async getUserChannelPreferences(
    userId: string,
    type: NotificationType,
  ): Promise<{ inApp: boolean; email: boolean; push: boolean } | null> {
    const user = await this.userRepository.findOne({
      where: { id: Number(userId) },
    });
    if (!user) return null;

    return getNotificationChannelPreferences(user.notificationPreferences, type);
  }

  private shouldSendNotification(
    preference: NotificationPreference,
    type: NotificationType,
  ): boolean {
    if (!preference.enableInAppNotifications) return false;

    switch (type) {
      case NotificationType.NEW_MESSAGE:
        return preference.inAppNewMessage;
      case NotificationType.MESSAGE_BATCH:
        return preference.inAppMessageBatch;
      default:
        return true;
    }
  }

  private async getTopicPreferenceForUser(
    userId: string,
    topic: string | undefined,
    preference: NotificationPreference,
  ): Promise<{ muted?: boolean; priority?: boolean } | undefined> {
    if (!topic) return undefined;

    const legacyPreference = preference.topicPreferences?.[topic];
    const user = await this.userRepository.findOne({
      where: { id: Number(userId) },
    });
    const userPreference =
      user?.notificationPreferences?.topicPreferences?.[topic];

    if (!legacyPreference && !userPreference) return undefined;
    return {
      muted: Boolean(legacyPreference?.muted || userPreference?.muted),
      priority: Boolean(
        legacyPreference?.priority || userPreference?.priority,
      ),
    };
  }

  private shouldSendEmail(
    preference: NotificationPreference,
    type: NotificationType,
  ): boolean {
    if (!preference.enableEmailNotifications || !preference.emailAddress)
      return false;

    switch (type) {
      case NotificationType.NEW_MESSAGE:
        return preference.emailNewMessage;
      case NotificationType.MESSAGE_BATCH:
        return preference.emailMessageBatch;
      default:
        return false;
    }
  }

  private async isQuietHoursForUser(
    userId: string,
    fallback?: NotificationPreference,
  ): Promise<boolean> {
    const user = await this.userRepository.findOne({
      where: { id: Number(userId) },
    });
    const prefs = user?.notificationPreferences || {};
    const enabled =
      typeof prefs.enableQuietHours === 'boolean'
        ? prefs.enableQuietHours
        : fallback?.enableQuietHours;
    if (!enabled) return false;

    const quietStart: string | null =
      typeof prefs.quietHoursStart === 'string'
        ? prefs.quietHoursStart
        : fallback?.quietHoursStart ?? null;
    const quietEnd: string | null =
      typeof prefs.quietHoursEnd === 'string'
        ? prefs.quietHoursEnd
        : fallback?.quietHoursEnd ?? null;
    if (!quietStart || !quietEnd) return false;

    const now = new Date();
    const currentTime = now.toTimeString().slice(0, 8);
    return currentTime >= quietStart && currentTime <= quietEnd;
  }
}
