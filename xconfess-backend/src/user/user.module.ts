import { Module, forwardRef } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CacheModule } from '@nestjs/cache-manager';
import { UserService } from './user.service';
import { UserController } from './user.controller';
import { UserPublicController } from './user-public.controller';
import { User } from './entities/user.entity';
import { EmailModule } from '../email/email.module';
import { AnonymousUser } from './entities/anonymous-user.entity';
import { AnonymousUserService } from './anonymous-user.service';
import { UserAnonymousUser } from './entities/user-anonymous-link.entity';
import { ConfessionModule } from '../confession/confession.module';
import { AuthModule } from '../auth/auth.module';
import { FeatureFlagsModule } from '../feature-flags/feature-flags.module';
import { DataExportModule } from '../data-export/data-export.module';
import { RegistrationRetentionService } from './registration-retention.service';
import { AuditLogModule } from '../audit-log/audit-log.module';
import { NotificationsModule } from '../notifications/notifications.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      User,
      AnonymousUser,
      UserAnonymousUser,
      UserProfileShareLink,
    ]),
    CacheModule.register(),
    forwardRef(() => FeatureFlagsModule),
    forwardRef(() => AuthModule),
    forwardRef(() => EmailModule),
    forwardRef(() => ConfessionModule),
    DataExportModule,
    AuditLogModule,
    NotificationsModule,
  ],
  providers: [UserService, AnonymousUserService, RegistrationRetentionService],
  controllers: [UserPublicController, UserController],
  exports: [UserService, AnonymousUserService],
})
export class UserModule {}
