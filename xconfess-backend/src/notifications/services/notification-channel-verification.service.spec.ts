import { BadRequestException } from '@nestjs/common';
import { CryptoUtil } from '../../common/crypto.util';
import { NotificationPreference } from '../entities/notification-preference.entity';
import { NotificationChannelVerification } from '../entities/notification-channel-verification.entity';
import { NotificationChannelVerificationService } from './notification-channel-verification.service';
import { User } from '../../user/entities/user.entity';

describe('NotificationChannelVerificationService', () => {
  let service: NotificationChannelVerificationService;
  let verificationRepository: {
    manager: { transaction: jest.Mock };
  };
  let verificationRepo: {
    create: jest.Mock;
    save: jest.Mock;
    update: jest.Mock;
    findOne: jest.Mock;
  };
  let preferenceRepo: {
    create: jest.Mock;
    save: jest.Mock;
    findOne: jest.Mock;
  };
  let userRepo: { findOne: jest.Mock };
  let emailService: { sendNotificationEmailVerification: jest.Mock };

  beforeEach(() => {
    verificationRepo = {
      create: jest.fn((record) => record),
      save: jest.fn((record) => Promise.resolve(record)),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
      findOne: jest.fn(),
    };
    preferenceRepo = {
      create: jest.fn((record) => record),
      save: jest.fn((record) => Promise.resolve(record)),
      findOne: jest.fn(),
    };
    userRepo = { findOne: jest.fn().mockResolvedValue({ id: 12 }) };
    const manager = {
      getRepository: jest.fn((entity) => {
        if (entity === NotificationChannelVerification) return verificationRepo;
        if (entity === NotificationPreference) return preferenceRepo;
        if (entity === User) return userRepo;
        throw new Error('Unexpected repository');
      }),
    };
    verificationRepository = {
      manager: {
        transaction: jest.fn((work) => work(manager)),
      },
    };
    emailService = {
      sendNotificationEmailVerification: jest.fn().mockResolvedValue(undefined),
    };
    service = new NotificationChannelVerificationService(
      verificationRepository as never,
      userRepo as never,
      emailService as never,
    );
  });

  it('persists only a token hash and sends a verification code without exposing it in the response', async () => {
    const response = await service.requestEmailVerification(
      12,
      ' Recipient@Example.test ',
    );

    expect(emailService.sendNotificationEmailVerification).toHaveBeenCalledWith(
      'recipient@example.test',
      expect.stringMatching(/^[a-f0-9]{64}$/),
    );
    const challenge = verificationRepo.save.mock.calls[0][0];
    expect(challenge.destinationHash).toBe(
      CryptoUtil.hash('recipient@example.test'),
    );
    expect(challenge.tokenHash).toBe(
      CryptoUtil.hash(
        emailService.sendNotificationEmailVerification.mock.calls[0][1],
      ),
    );
    expect(challenge.destinationEncrypted).not.toContain(
      'recipient@example.test',
    );
    expect(response).not.toHaveProperty('token');
    expect(response).not.toHaveProperty('email');
    expect(preferenceRepo.save).not.toHaveBeenCalled();
  });

  it('activates the verified destination and consumes the challenge atomically', async () => {
    const token = 'a'.repeat(64);
    const encrypted = CryptoUtil.encrypt('recipient@example.test');
    const verification = {
      userId: 12,
      tokenHash: CryptoUtil.hash(token),
      destinationHash: CryptoUtil.hash('recipient@example.test'),
      destinationEncrypted: encrypted.encrypted,
      destinationIv: encrypted.iv,
      destinationTag: encrypted.tag,
      expiresAt: new Date(Date.now() + 60_000),
      consumedAt: null,
    };
    verificationRepo.findOne
      .mockResolvedValueOnce(verification)
      .mockResolvedValueOnce(null);
    preferenceRepo.findOne.mockResolvedValue({
      userId: '12',
      emailAddress: 'old@example.test',
      emailAddressVerified: false,
      enableEmailNotifications: false,
    });

    await expect(service.verifyEmail(12, token)).resolves.toEqual({
      emailVerified: true,
    });
    expect(preferenceRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({
        emailAddress: 'recipient@example.test',
        emailAddressVerified: true,
      }),
    );
    expect(verificationRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({ consumedAt: expect.any(Date) }),
    );
    await expect(service.verifyEmail(12, token)).rejects.toThrow(
      BadRequestException,
    );
    expect(preferenceRepo.save).toHaveBeenCalledTimes(1);
  });

  it('rejects unknown or expired codes without changing the existing address', async () => {
    verificationRepo.findOne.mockResolvedValue(null);

    await expect(service.verifyEmail(12, 'b'.repeat(64))).rejects.toThrow(
      BadRequestException,
    );
    verificationRepo.findOne.mockResolvedValue({
      userId: 12,
      tokenHash: CryptoUtil.hash('c'.repeat(64)),
      destinationHash: CryptoUtil.hash('recipient@example.test'),
      destinationEncrypted: '',
      destinationIv: '',
      destinationTag: '',
      expiresAt: new Date(Date.now() - 1),
      consumedAt: null,
    });
    await expect(service.verifyEmail(12, 'c'.repeat(64))).rejects.toThrow(
      BadRequestException,
    );
    expect(preferenceRepo.save).not.toHaveBeenCalled();
  });

  it('does not activate any address if sending a challenge fails', async () => {
    emailService.sendNotificationEmailVerification.mockRejectedValue(
      new Error('mail provider unavailable'),
    );

    await expect(
      service.requestEmailVerification(12, 'new@example.test'),
    ).rejects.toThrow('mail provider unavailable');
    expect(preferenceRepo.save).not.toHaveBeenCalled();
  });
});
