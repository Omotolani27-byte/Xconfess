const fs = require('node:fs');
const path = require('node:path');

const REQUIRED_FIELDS = [
  'subject',
  'heading',
  'body',
  'action',
  'preferencePrompt',
  'preferenceLink',
  'footer',
];

function extractEnumValues(source, enumName) {
  const enumMatch = source.match(
    new RegExp(`export enum ${enumName}\\s*\\{([\\s\\S]*?)\\}`),
  );
  if (!enumMatch) {
    throw new Error(`Could not find ${enumName} in notification entity`);
  }
  return [...enumMatch[1].matchAll(/=\s*['"]([^'"]+)['"]/g)].map(
    (match) => match[1],
  );
}

function extractStringArray(source, name) {
  const arrayMatch = source.match(
    new RegExp(`${name}\\s*=\\s*\\[([\\s\\S]*?)\\]\\s*as const`),
  );
  if (!arrayMatch) {
    throw new Error(`Could not find ${name} in notification-copy.ts`);
  }
  return [...arrayMatch[1].matchAll(/['"]([^'"]+)['"]/g)].map(
    (match) => match[1],
  );
}

function extractCaseValues(source) {
  return [...source.matchAll(/case\s+['"]([^'"]+)['"]\s*:/g)].map(
    (match) => match[1],
  );
}

function templateVariables(value) {
  return [...value.matchAll(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g)]
    .map((match) => match[1])
    .sort();
}

function validateNotificationCopyCatalog({
  notificationTypes,
  eventTypes,
  locales,
  catalogs,
}) {
  const errors = [];
  const requiredKeys = [...new Set([...notificationTypes, ...eventTypes])];
  const english = catalogs.en;

  for (const locale of locales) {
    const catalog = catalogs[locale];
    if (!catalog || typeof catalog !== 'object') {
      errors.push(`${locale}: catalog is missing`);
      continue;
    }

    for (const key of requiredKeys) {
      const copy = catalog[key];
      if (!copy || typeof copy !== 'object') {
        errors.push(`${locale}: missing notification template "${key}"`);
        continue;
      }

      for (const field of REQUIRED_FIELDS) {
        if (typeof copy[field] !== 'string' || copy[field].trim() === '') {
          errors.push(`${locale}: missing ${field} for "${key}"`);
          continue;
        }
        if (english?.[key]?.[field]) {
          const expected = templateVariables(english[key][field]).join(',');
          const actual = templateVariables(copy[field]).join(',');
          if (actual !== expected) {
            errors.push(
              `${locale}: interpolation variables for "${key}.${field}" do not match English`,
            );
          }
        }
      }
    }

    for (const key of Object.keys(catalog)) {
      if (!requiredKeys.includes(key)) {
        errors.push(`${locale}: unexpected notification template "${key}"`);
      }
    }
  }

  return errors;
}

function validateNotificationCopies(root = path.resolve(__dirname, '..')) {
  const notificationDirectory = path.join(
    root,
    'xconfess-backend/src/notifications',
  );
  const entitySource = fs.readFileSync(
    path.join(notificationDirectory, 'entities/notification.entity.ts'),
    'utf8',
  );
  const copySource = fs.readFileSync(
    path.join(notificationDirectory, 'notification-copy.ts'),
    'utf8',
  );
  const dispatcherSource = fs.readFileSync(
    path.join(
      notificationDirectory,
      'services/outbox-dispatcher.service.ts',
    ),
    'utf8',
  );
  const notificationTypes = extractEnumValues(entitySource, 'NotificationType');
  const declaredEventTypes = extractStringArray(
    copySource,
    'OUTBOX_NOTIFICATION_EVENT_TYPES',
  );
  const dispatchedEventTypes = extractCaseValues(dispatcherSource);
  const undeclaredEvents = dispatchedEventTypes.filter(
    (eventType) => !declaredEventTypes.includes(eventType),
  );
  const staleEvents = declaredEventTypes.filter(
    (eventType) => !dispatchedEventTypes.includes(eventType),
  );
  const locales = extractStringArray(
    copySource,
    'SUPPORTED_NOTIFICATION_LOCALES',
  );
  const catalogs = {};

  for (const locale of locales) {
    const localePath = path.join(
      notificationDirectory,
      'copy/locales',
      `${locale}.json`,
    );
    if (!fs.existsSync(localePath)) {
      catalogs[locale] = null;
      continue;
    }
    catalogs[locale] = JSON.parse(fs.readFileSync(localePath, 'utf8'));
  }

  const errors = validateNotificationCopyCatalog({
    notificationTypes,
    eventTypes: dispatchedEventTypes,
    locales,
    catalogs,
  });
  for (const eventType of undeclaredEvents) {
    errors.push(`notification-copy.ts is missing dispatched event "${eventType}"`);
  }
  for (const eventType of staleEvents) {
    errors.push(`notification-copy.ts declares unused event "${eventType}"`);
  }
  return errors;
}

if (require.main === module) {
  const errors = validateNotificationCopies();
  if (errors.length > 0) {
    console.error('Notification copy validation failed:');
    for (const error of errors) {
      console.error(`- ${error}`);
    }
    process.exitCode = 1;
  } else {
    console.log('Notification copy covers all kinds and supported locales.');
  }
}

module.exports = {
  validateNotificationCopyCatalog,
  validateNotificationCopies,
};
