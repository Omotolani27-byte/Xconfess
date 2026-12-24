import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomBytes } from 'crypto';
import { IsNull, Repository } from 'typeorm';
import { CryptoUtil } from '../../common/crypto.util';
import { EmailService } from '../../email/email.service';
import { User } from '../../user/entities/user.entity';
import { NotificationPreference } from '../entities/notification-preference.entity';
import { NotificationChannelVerification } from '../entities/notification-channel-verification.entity';

const VERIFICATION_TTL_MS = 15 * 60 * 1000;

@Injectable()
export class NotificationChannelVerificationService {
  constructor(
    @InjectRepository(NotificationChannelVerification)
    private readonly verificationRepository: Repository<NotificationChannelVerification>,
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    private readonly emailService: EmailService,
  ) {}

  async requestEmailVerification(
    userId: number,
    email: string,
  ): Promise<{ message: string }> {
    const normalizedEmail = email.trim().toLowerCase();
    const token = randomBytes(32).toString('hex');
    const encryptedDestination = CryptoUtil.encrypt(normalizedEmail);
    const now = new Date();

    await this.verificationRepository.manager.transaction(async (manager) => {
      const repository = manager.getRepository(NotificationChannelVerification);
      await repository.update(
        { userId, consumedAt: IsNull() },
        { consumedAt: now },
      );
      await repository.save(
        repository.create({
          userId,
          channel: 'email',
          destinationHash: CryptoUtil.hash(normalizedEmail),
          destinationEncrypted: encryptedDestination.encrypted,
          destinationIv: encryptedDestination.iv,
          destinationTag: encryptedDestination.tag,
          tokenHash: CryptoUtil.hash(token),
          expiresAt: new Date(now.getTime() + VERIFICATION_TTL_MS),
          consumedAt: null,
        }),
      );
    });

    await this.emailService.sendNotificationEmailVerification(
      normalizedEmail,
      token,
    );

    return {
      message:
        'If the address is reachable, a verification code has been sent.',
    };
  }

  async verifyEmail(
    userId: number,
    token: string,
  ): Promise<{ emailVerified: true }> {
    const now = new Date();
    await this.verificationRepository.manager.transaction(async (manager) => {
      const verificationRepository = manager.getRepository(
        NotificationChannelVerification,
      );
      const verification = await verificationRepository.findOne({
        where: {
          userId,
          tokenHash: CryptoUtil.hash(token),
          consumedAt: IsNull(),
        },
        lock: { mode: 'pessimistic_write' },
      });
      if (!verification || verification.expiresAt.getTime() <= now.getTime()) {
        throw new BadRequestException(
          'Verification code is invalid or expired',
        );
      }

      const user = await manager.getRepository(User).findOne({
        where: { id: userId },
      });
      if (!user) {
        throw new NotFoundException('User not found');
      }

      const destination = CryptoUtil.decrypt(
        verification.destinationEncrypted,
        verification.destinationIv,
        verification.destinationTag,
      );
      if (CryptoUtil.hash(destination) !== verification.destinationHash) {
        throw new BadRequestException(
          'Verification code is invalid or expired',
        );
      }

      const preferenceRepository = manager.getRepository(
        NotificationPreference,
      );
      let preference = await preferenceRepository.findOne({
        where: { userId: String(userId) },
      });
      if (!preference) {
        preference = preferenceRepository.create({ userId: String(userId) });
      }
      preference.emailAddress = destination;
      preference.emailAddressVerified = true;
      verification.consumedAt = now;

      await preferenceRepository.save(preference);
      await verificationRepository.save(verification);
      await verificationRepository.update(
        { userId, consumedAt: IsNull() },
        { consumedAt: now },
      );
    });

    return { emailVerified: true };
  }
}
