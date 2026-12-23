import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { getRepositoryToken } from '@nestjs/typeorm';
import * as nodemailer from 'nodemailer';
import { EmailNotificationService } from './email-notification.service';
import { NotificationPreference } from '../entities/notification-preference.entity';
import { Notification, NotificationType } from '../entities/notification.entity';
import { NotificationJobData } from '../notification.queue';
import { User } from '../../user/entities/user.entity';

jest.mock('nodemailer');

describe('EmailNotificationService', () => {
  let service: EmailNotificationService;
  let configService: ConfigService;
  let mockPreferenceRepository: any;
  let mockNotificationRepository: any;
  let mockUserRepository: { findOne: jest.Mock };
  let mockTransporter: any;

  beforeEach(async () => {
    mockTransporter = {
      sendMail: jest.fn().mockResolvedValue(true),
    };

    (nodemailer.createTransport as jest.Mock).mockReturnValue(mockTransporter);

    mockPreferenceRepository = {
      findOne: jest.fn(),
    };
    mockNotificationRepository = {
      findOne: jest.fn().mockResolvedValue(null),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    mockUserRepository = {
      findOne: jest.fn().mockResolvedValue({
        emailVerified: true,
        privacySettings: {},
        notificationPreferences: {},
      }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        EmailNotificationService,
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn((key: string) => {
              const config = {
                SMTP_HOST: 'smtp.test.com',
                SMTP_PORT: 587,
                SMTP_SECURE: 'false',
                SMTP_USER: 'test_user',
                SMTP_PASS: 'test_pass',
                SMTP_FROM_EMAIL: 'noreply@test.com',
                APP_URL: 'http://localhost:3000',
              };
              return config[key as keyof typeof config];
            }),
          },
        },
        {
          provide: getRepositoryToken(NotificationPreference),
          useValue: mockPreferenceRepository,
        },
        {
          provide: getRepositoryToken(Notification),
          useValue: mockNotificationRepository,
        },
        {
          provide: getRepositoryToken(User),
          useValue: mockUserRepository,
        },
      ],
    }).compile();

    service = module.get<EmailNotificationService>(EmailNotificationService);
    configService = module.get<ConfigService>(ConfigService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('sendEmail via JobData', () => {
    const jobData: NotificationJobData = {
      userId: 'user-id-123',
      type: NotificationType.NEW_MESSAGE,
      title: 'New message',
      message: 'You got a new message',
    };

    const basePreference = {
      userId: 'user-id-123',
      enableEmailNotifications: true,
      emailAddress: 'test@example.com',
      emailNewMessage: true,
      emailMessageBatch: true,
    };

    it('should not send email if preferences not found', async () => {
      mockPreferenceRepository.findOne.mockResolvedValue(null);

      await service.sendEmail(jobData);

      expect(mockTransporter.sendMail).not.toHaveBeenCalled();
    });

    it('rechecks consent and current channel preferences before a retry', async () => {
      mockPreferenceRepository.findOne.mockResolvedValue(basePreference);
      mockUserRepository.findOne.mockResolvedValue({
        emailVerified: true,
        privacySettings: { dataProcessingConsent: false },
        notificationPreferences: {},
      });

      await expect(
        service.getEmailDeliveryBlockReason(jobData),
      ).resolves.toBe('consent_withdrawn');

      mockUserRepository.findOne.mockResolvedValue({
        emailVerified: true,
        privacySettings: {},
        notificationPreferences: { messages: { email: false } },
      });
      await expect(
        service.getEmailDeliveryBlockReason(jobData),
      ).resolves.toBe('current_channel_preference_disabled');
    });

    it('should not send email if email notifications are disabled globally', async () => {
      mockPreferenceRepository.findOne.mockResolvedValue({
        ...basePreference,
        enableEmailNotifications: false,
      });

      await service.sendEmail(jobData);

      expect(mockTransporter.sendMail).not.toHaveBeenCalled();
    });

    it('should not send email if user has no email address', async () => {
      mockPreferenceRepository.findOne.mockResolvedValue({
        ...basePreference,
        emailAddress: null,
      });

      await service.sendEmail(jobData);

      expect(mockTransporter.sendMail).not.toHaveBeenCalled();
    });

    it('should not send email if NEW_MESSAGE is disabled', async () => {
      mockPreferenceRepository.findOne.mockResolvedValue({
        ...basePreference,
        emailNewMessage: false,
      });

      await service.sendEmail(jobData);

      expect(mockTransporter.sendMail).not.toHaveBeenCalled();
    });

    it('should not send email if MESSAGE_BATCH is disabled', async () => {
      mockPreferenceRepository.findOne.mockResolvedValue({
        ...basePreference,
        emailMessageBatch: false,
      });

      await service.sendEmail({
        ...jobData,
        type: NotificationType.MESSAGE_BATCH,
      });

      expect(mockTransporter.sendMail).not.toHaveBeenCalled();
    });

    it('rechecks the current category channel preference before delivery', async () => {
      mockPreferenceRepository.findOne.mockResolvedValue(basePreference);
      mockUserRepository.findOne.mockResolvedValue({
        notificationPreferences: {
          messages: { email: false },
        },
      });

      await service.sendEmail(jobData);

      expect(mockTransporter.sendMail).not.toHaveBeenCalled();
    });

    it('propagates current preference lookup failures so the job can retry', async () => {
      mockPreferenceRepository.findOne.mockResolvedValue(basePreference);
      mockUserRepository.findOne.mockRejectedValue(
        new Error('preference store unavailable'),
      );

      await expect(service.sendEmail(jobData)).rejects.toThrow(
        'preference store unavailable',
      );
      expect(mockTransporter.sendMail).not.toHaveBeenCalled();
    });

    it('should send a new message email with correct template', async () => {
      mockPreferenceRepository.findOne.mockResolvedValue(basePreference);

      await service.sendEmail(jobData);

      expect(mockTransporter.sendMail).toHaveBeenCalledTimes(1);
      const mailOptions = mockTransporter.sendMail.mock.calls[0][0];

      expect(mailOptions.to).toBe('test@example.com');
      expect(mailOptions.subject).toBe('New Message on xConfess');
      expect(mailOptions.html).toContain(
        "You've received a new anonymous message",
      );
      expect(mailOptions.html).toContain('You got a new message');
    });

    it('resolves and safely delivers the older notification-reference payload', async () => {
      mockPreferenceRepository.findOne.mockResolvedValue(basePreference);
      mockNotificationRepository.findOne.mockResolvedValue({
        id: 'notification-old',
        userId: 'user-id-123',
        type: NotificationType.NEW_MESSAGE,
        title: 'Legacy queue message',
        message: 'Resolved from the owned notification row',
        metadata: {},
        isEmailSent: false,
      });

      await service.sendEmail({
        userId: 'user-id-123',
        notificationId: 'notification-old',
      } as NotificationJobData);

      expect(mockNotificationRepository.findOne).toHaveBeenCalledWith({
        where: {
          id: 'notification-old',
          userId: 'user-id-123',
        },
      });
      expect(mockTransporter.sendMail).toHaveBeenCalledTimes(1);
      expect(mockTransporter.sendMail.mock.calls[0][0].text).toContain(
        'Resolved from the owned notification row',
      );
      expect(mockNotificationRepository.update).toHaveBeenCalledWith(
        'notification-old',
        expect.objectContaining({ isEmailSent: true }),
      );
    });

    it('should send a message batch email with correct template', async () => {
      mockPreferenceRepository.findOne.mockResolvedValue(basePreference);

      await service.sendEmail({
        ...jobData,
        type: NotificationType.MESSAGE_BATCH,
        metadata: { messageCount: 5 },
      });

      expect(mockTransporter.sendMail).toHaveBeenCalledTimes(1);
      const mailOptions = mockTransporter.sendMail.mock.calls[0][0];

      expect(mailOptions.subject).toBe('5 New Messages on xConfess');
      expect(mailOptions.html).toContain("You've received multiple messages");
      expect(mailOptions.html).toContain('5');
    });

    it('should send a generic system email with correct template', async () => {
      mockPreferenceRepository.findOne.mockResolvedValue(basePreference);

      await service.sendEmail({
        ...jobData,
        type: NotificationType.SYSTEM,
        title: 'System Alert',
        message: 'Scheduled maintenance soon.',
      });

      expect(mockTransporter.sendMail).toHaveBeenCalledTimes(1);
      const mailOptions = mockTransporter.sendMail.mock.calls[0][0];

      expect(mailOptions.subject).toBe('System Alert');
      expect(mailOptions.html).toContain('System Alert');
      expect(mailOptions.html).toContain('Scheduled maintenance soon.');
    });

    it('should bubble up generic errors when parsing or sending fails', async () => {
      mockPreferenceRepository.findOne.mockResolvedValue(basePreference);
      mockTransporter.sendMail.mockRejectedValue(new Error('SMTP Error'));

      await expect(service.sendEmail(jobData)).rejects.toThrow('SMTP Error');
    });
  });
});
