'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  validateNotificationCopyCatalog,
  validateNotificationCopies,
} = require('../check-notification-copy');

test('covers every notification type and supported locale', () => {
  assert.deepEqual(validateNotificationCopies(), []);
});

test('fails when a required translation is missing', () => {
  const catalogs = {
    en: {
      new_message: {
        subject: 'New message',
        heading: 'New message',
        body: 'A new message arrived',
        action: 'View',
        preferencePrompt: 'Manage',
        preferenceLink: 'preferences',
        footer: 'xConfess',
      },
    },
    es: {},
  };

  assert.ok(
    validateNotificationCopyCatalog({
      notificationTypes: ['new_message'],
      eventTypes: [],
      locales: ['en', 'es'],
      catalogs,
    }).includes('es: missing notification template "new_message"'),
  );
});

test('fails when locale interpolation variables drift from the base copy', () => {
  const baseCopy = {
    subject: '{{count}} messages',
    heading: 'Messages',
    body: 'You have {{count}} unread messages',
    action: 'View',
    preferencePrompt: 'Manage',
    preferenceLink: 'preferences',
    footer: 'xConfess',
  };
  const translatedCopy = { ...baseCopy, body: 'You have unread messages' };

  assert.ok(
    validateNotificationCopyCatalog({
      notificationTypes: ['message_batch'],
      eventTypes: [],
      locales: ['en', 'es'],
      catalogs: {
        en: { message_batch: baseCopy },
        es: { message_batch: translatedCopy },
      },
    }).includes(
      'es: interpolation variables for "message_batch.body" do not match English',
    ),
  );
});
