import { NotificationType } from './entities/notification.entity';

export const SUPPORTED_NOTIFICATION_LOCALES = [
  'en',
  'es',
  'fr',
  'de',
  'ar',
] as const;

export type NotificationCopyLocale =
  (typeof SUPPORTED_NOTIFICATION_LOCALES)[number];

export const OUTBOX_NOTIFICATION_EVENT_TYPES = [
  'message_notification',
  'reply_notification',
  'comment_notification',
  'reaction_notification',
  'reaction_update',
  'report_notification',
] as const;

export type NotificationTemplateKey =
  | NotificationType
  | (typeof OUTBOX_NOTIFICATION_EVENT_TYPES)[number];

export const NOTIFICATION_TEMPLATE_KEYS: readonly NotificationTemplateKey[] = [
  ...Object.values(NotificationType),
  ...OUTBOX_NOTIFICATION_EVENT_TYPES,
];

export function resolveNotificationTemplateKey(
  notificationType: string,
): NotificationTemplateKey {
  const key = NOTIFICATION_TEMPLATE_KEYS.find(
    (candidate) => candidate === notificationType,
  );
  if (!key) {
    throw new Error(
      `Unsupported notification template key: ${notificationType}`,
    );
  }
  return key;
}

export interface NotificationTemplateCopy {
  subject: string;
  heading: string;
  body: string;
  action: string;
  preferencePrompt: string;
  preferenceLink: string;
  footer: string;
}

type NotificationCopyCatalog = Record<
  NotificationTemplateKey,
  NotificationTemplateCopy
>;

const catalogs: Record<NotificationCopyLocale, NotificationCopyCatalog> = {
  en: require('./copy/locales/en.json') as NotificationCopyCatalog,
  es: require('./copy/locales/es.json') as NotificationCopyCatalog,
  fr: require('./copy/locales/fr.json') as NotificationCopyCatalog,
  de: require('./copy/locales/de.json') as NotificationCopyCatalog,
  ar: require('./copy/locales/ar.json') as NotificationCopyCatalog,
};

const REQUIRED_COPY_FIELDS: readonly (keyof NotificationTemplateCopy)[] = [
  'subject',
  'heading',
  'body',
  'action',
  'preferencePrompt',
  'preferenceLink',
  'footer',
];

export interface RenderedNotificationCopy {
  subject: string;
  html: string;
  text: string;
}

export function getNotificationTemplateCopy(
  key: NotificationTemplateKey,
  locale: string = 'en',
): NotificationTemplateCopy {
  if (!NOTIFICATION_TEMPLATE_KEYS.includes(key)) {
    throw new Error(`Unsupported notification template key: ${key}`);
  }
  if (
    !SUPPORTED_NOTIFICATION_LOCALES.includes(
      locale as NotificationCopyLocale,
    )
  ) {
    throw new Error(`Unsupported notification locale: ${locale}`);
  }
  const copy =
    catalogs[locale as NotificationCopyLocale]?.[key];
  if (!copy) {
    throw new Error(
      `Missing notification copy for ${key} in locale ${locale}`,
    );
  }
  for (const field of REQUIRED_COPY_FIELDS) {
    if (typeof copy[field] !== 'string' || copy[field].trim().length === 0) {
      throw new Error(
        `Missing notification copy field ${field} for ${key} in locale ${locale}`,
      );
    }
  }
  return copy;
}

export function renderNotificationCopy(
  key: NotificationTemplateKey,
  locale: string = 'en',
  appUrl = '',
  messageCount = 0,
): RenderedNotificationCopy {
  const copy = getNotificationTemplateCopy(key, locale);
  const safeCount =
    Number.isSafeInteger(messageCount) && messageCount >= 0
      ? messageCount
      : 0;
  const messagePath =
    key === NotificationType.NEW_MESSAGE ||
    key === NotificationType.MESSAGE_BATCH ||
    key === 'message_notification' ||
    key === 'reply_notification';
  const baseUrl = appUrl.replace(/\/+$/, '');
  const actionUrl = escapeHtml(
    `${baseUrl}${messagePath ? '/messages' : '/notifications'}`,
  );
  const values = { count: safeCount };
  const htmlValue = (value: string) =>
    interpolateNotificationCopy(value, values, true);
  const textValue = (value: string) =>
    interpolateNotificationCopy(value, values, false);

  return {
    subject: textValue(copy.subject),
    html: `
      <!DOCTYPE html>
      <html lang="${escapeHtml(locale)}">
        <head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
        <body style="font-family:Arial,sans-serif;line-height:1.6;color:#333">
          <main style="max-width:600px;margin:0 auto;padding:24px">
            <h1>${htmlValue(copy.heading)}</h1>
            <p>${htmlValue(copy.body)}</p>
            <p><a href="${actionUrl}">${htmlValue(copy.action)}</a></p>
            <p>${htmlValue(copy.preferencePrompt)}
              <a href="${escapeHtml(`${baseUrl}/settings/notifications`)}">${htmlValue(copy.preferenceLink)}</a>
            </p>
            <footer>${htmlValue(copy.footer)}</footer>
          </main>
        </body>
      </html>
    `,
    text: [
      copy.heading,
      textValue(copy.body),
      `${copy.action}: ${baseUrl}${messagePath ? '/messages' : '/notifications'}`,
      `${copy.preferencePrompt} ${copy.preferenceLink}: ${baseUrl}/settings/notifications`,
      copy.footer,
    ].join('\n\n'),
  };
}

export function escapeHtml(value: string): string {
  const entities: Record<string, string> = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#039;',
  };
  return value.replace(/[&<>"']/g, (character) => entities[character]);
}

export function interpolateNotificationCopy(
  template: string,
  values: Readonly<Record<string, string | number>>,
  escapeValues: boolean,
): string {
  return template.replace(
    /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g,
    (_match, variable: string) => {
      if (!Object.prototype.hasOwnProperty.call(values, variable)) {
        throw new Error(`Missing notification template value: ${variable}`);
      }
      const value = String(values[variable]);
      return escapeValues ? escapeHtml(value) : value;
    },
  );
}
