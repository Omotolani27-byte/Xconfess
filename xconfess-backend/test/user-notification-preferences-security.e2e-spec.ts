import {
  INestApplication,
  NotFoundException,
  UnauthorizedException,
  ValidationPipe,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { JwtAuthGuard } from '../src/auth/jwt-auth.guard';
import { StepUpGuard } from '../src/auth/guards/step-up.guard';
import { NotificationService } from '../src/notifications/services/notification.service';
import { UserController } from '../src/user/user.controller';
import { UserService } from '../src/user/user.service';

describe('User notification preferences security (e2e)', () => {
  let app: INestApplication;
  const notificationService = {
    getDeliveryPreferences: jest.fn(),
    updateDeliveryPreferences: jest.fn(),
    previewPolicy: jest.fn(),
  };
  const authenticatedUserGuard = {
    canActivate: (context: {
      switchToHttp: () => {
        getRequest: () => {
          headers: Record<string, string | undefined>;
          user?: { id: number };
        };
      };
    }) => {
      const req = context.switchToHttp().getRequest();
      if (req.headers.authorization !== 'Bearer valid-test-token') {
        throw new UnauthorizedException();
      }
      req.user = { id: 1 };
      return true;
    },
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [UserController],
      providers: [
        { provide: UserService, useValue: {} },
        { provide: NotificationService, useValue: notificationService },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue(authenticatedUserGuard)
      .overrideGuard(StepUpGuard)
      .useValue({ canActivate: () => true })
      .compile();

    app = module.createNestApplication();
    app.useGlobalPipes(new ValidationPipe());
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('requires authentication before returning preferences', async () => {
    await request(app.getHttpServer())
      .get('/users/notification-preferences')
      .expect(401);

    notificationService.getDeliveryPreferences.mockResolvedValue({});
    await request(app.getHttpServer())
      .get('/users/notification-preferences')
      .set('Authorization', 'Bearer valid-test-token')
      .expect(200);
    expect(notificationService.getDeliveryPreferences).toHaveBeenCalledWith(
      '1',
    );
  });

  it('returns not found without exposing another account when owner lookup fails', async () => {
    notificationService.getDeliveryPreferences.mockRejectedValue(
      new NotFoundException('User not found'),
    );

    await request(app.getHttpServer())
      .get('/users/notification-preferences')
      .set('Authorization', 'Bearer valid-test-token')
      .expect(404);
  });

  it('always updates preferences for the authenticated owner', async () => {
    notificationService.updateDeliveryPreferences.mockResolvedValue({
      system: { inApp: true, email: false, push: false },
    });

    await request(app.getHttpServer())
      .patch('/users/notification-preferences')
      .set('Authorization', 'Bearer valid-test-token')
      .send({
        userId: 2,
        system: { inApp: true, email: false, push: false },
      })
      .expect(200);

    expect(notificationService.updateDeliveryPreferences).toHaveBeenCalledWith(
      '1',
      expect.objectContaining({
        system: { inApp: true, email: false, push: false },
      }),
    );
  });

  it('previews only the authenticated user policy even if another ID is supplied', async () => {
    const preview = { valid: true, issues: [], events: [] };
    notificationService.previewPolicy.mockResolvedValue(preview);

    await request(app.getHttpServer())
      .post('/users/notification-preferences/preview')
      .set('Authorization', 'Bearer valid-test-token')
      .send({
        userId: 2,
        previewAt: '2026-12-22T12:00:00.000Z',
        preferences: {},
      })
      .expect(201)
      .expect((response) => expect(response.body).toEqual(preview));

    expect(notificationService.previewPolicy).toHaveBeenCalledWith(
      '1',
      expect.objectContaining({
        previewAt: '2026-12-22T12:00:00.000Z',
      }),
    );
  });
});
