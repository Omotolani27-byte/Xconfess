import { NotificationType } from './entities/notification.entity';
import {
  NOTIFICATION_TEMPLATE_KEYS,
  interpolateNotificationCopy,
  renderNotificationCopy,
  SUPPORTED_NOTIFICATION_LOCALES,
} from './notification-copy';

describe('notification copy rendering', () => {
  it.each(NOTIFICATION_TEMPLATE_KEYS)(
    'renders the %s notification kind in every supported locale',
    (key) => {
      for (const locale of SUPPORTED_NOTIFICATION_LOCALES) {
        const rendered = renderNotificationCopy(
          key,
          locale,
          'https://xconfess.example',
          12,
        );
        expect(rendered.subject.trim()).not.toBe('');
        expect(rendered.html).toContain(`<html lang="${locale}">`);
        expect(rendered.text).toContain(
          'https://xconfess.example/settings/notifications',
        );
      }
    },
  );

  it('escapes interpolated values and does not render private message bodies', () => {
    const rendered = renderNotificationCopy(
      NotificationType.MESSAGE_BATCH,
      'en',
      'https://xconfess.example',
      12,
    );
    const privateBody = 'PRIVATE-CIPHERTEXT <script>alert("secret")</script>';

    expect(rendered.html).toContain('12');
    expect(rendered.text).toContain('12');
    expect(rendered.html).not.toContain(privateBody);
    expect(rendered.text).not.toContain(privateBody);
    expect(rendered.html).not.toContain('<script>');
    expect(
      interpolateNotificationCopy('Hello {{value}}', { value: '<script>' }, true),
    ).toBe('Hello &lt;script&gt;');
  });

  it('rejects unknown notification kinds and unsupported locales', () => {
    expect(() =>
      renderNotificationCopy('unknown_kind' as never, 'en'),
    ).toThrow('Unsupported notification template key');
    expect(() =>
      renderNotificationCopy(NotificationType.SYSTEM, 'it'),
    ).toThrow('Unsupported notification locale');
  });
});
