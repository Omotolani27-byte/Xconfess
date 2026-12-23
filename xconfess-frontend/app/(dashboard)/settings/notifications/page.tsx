"use client";

import React, { useEffect, useState } from 'react';
import { Bell, Mail, Smartphone, Moon, Save, Clock, RefreshCw } from 'lucide-react';
import { useGlobalToast } from '@/app/components/common/Toast';
import { normalizeApiError } from '@/app/lib/api/errors';

interface ChannelPrefs {
  inApp: boolean;
  email: boolean;
  push: boolean;
}

interface NotificationPreferences {
  reactions: ChannelPrefs;
  comments: ChannelPrefs;
  mentions: ChannelPrefs;
  tips: ChannelPrefs;
  reports: ChannelPrefs;
  system: ChannelPrefs;
  enableQuietHours: boolean;
  quietHoursStart: string | null;
  quietHoursEnd: string | null;
  timezone: string | null;
}

type CategoryKey = 'reactions' | 'comments' | 'mentions' | 'tips' | 'reports' | 'system';
type ChannelKey = 'inApp' | 'email' | 'push';
type EffectiveChannelStatus = 'enabled' | 'disabled' | 'unverified';

interface EffectiveNotificationPolicy {
  categories: Record<
    CategoryKey,
    Record<ChannelKey, { enabled: boolean; status: EffectiveChannelStatus }>
  >;
  quietHours: {
    enabled: boolean;
    start: string;
    end: string;
    timezone: string | null;
  };
}

interface EffectivePreferencesResponse {
  preferences: NotificationPreferences;
  effective: EffectiveNotificationPolicy;
}

const RETENTION_OPTIONS = [
  { value: 0, label: 'All nonessential history' },
  { value: 30, label: 'Activity older than 30 days' },
  { value: 90, label: 'Activity older than 90 days' },
  { value: 180, label: 'Activity older than 180 days' },
  { value: 365, label: 'Activity older than 365 days' },
];

const DEFAULT_PREFS: NotificationPreferences = {
  reactions: { inApp: true, email: true, push: true },
  comments: { inApp: true, email: true, push: true },
  mentions: { inApp: true, email: true, push: true },
  tips: { inApp: true, email: true, push: true },
  reports: { inApp: true, email: true, push: true },
  system: { inApp: true, email: true, push: true },
  enableQuietHours: false,
  quietHoursStart: '22:00',
  quietHoursEnd: '08:00',
  timezone: null,
};

const CATEGORIES: { key: CategoryKey; label: string; description: string }[] = [
  { key: 'reactions', label: 'Reactions', description: 'When someone reacts to your confession' },
  { key: 'comments', label: 'Comments', description: 'When someone comments on your confession' },
  { key: 'mentions', label: 'Mentions', description: 'When someone mentions you' },
  { key: 'tips', label: 'Tips', description: 'When someone sends you a tip' },
  { key: 'reports', label: 'Reports', description: 'Updates on content reports' },
  { key: 'system', label: 'System', description: 'System announcements and updates' },
];

const CHANNELS: { key: ChannelKey; label: string; icon: React.ReactNode }[] = [
  { key: 'inApp', label: 'In-App', icon: <Bell className="w-4 h-4" /> },
  { key: 'email', label: 'Email', icon: <Mail className="w-4 h-4" /> },
  { key: 'push', label: 'Push', icon: <Smartphone className="w-4 h-4" /> },
];

export default function NotificationSettingsPage() {
  const [preferences, setPreferences] = useState<NotificationPreferences>(DEFAULT_PREFS);
  const [confirmedEffective, setConfirmedEffective] =
    useState<EffectiveNotificationPolicy | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [cleanupDays, setCleanupDays] = useState(90);
  const [cleaning, setCleaning] = useState(false);
  const [confirmingCleanup, setConfirmingCleanup] = useState(false);
  const [cleanupMessage, setCleanupMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const toast = useGlobalToast();

  const loadPreferences = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch('/api/notifications/preferences/effective', { credentials: 'include' });
      if (!response.ok) {
        const error = await normalizeApiError(response);
        throw new Error(error.message);
      }
      const data = await response.json() as EffectivePreferencesResponse;
      setPreferences(data.preferences);
      setConfirmedEffective(data.effective);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load notification preferences');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { loadPreferences(); }, [loadPreferences]);

  const toggleChannel = (category: CategoryKey, channel: ChannelKey) => {
    setPreferences((prev) => ({
      ...prev,
      [category]: {
        ...prev[category],
        [channel]: !prev[category][channel],
      },
    }));
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const body = {
        reactions: preferences.reactions,
        comments: preferences.comments,
        mentions: preferences.mentions,
        tips: preferences.tips,
        reports: preferences.reports,
        system: preferences.system,
        enableQuietHours: preferences.enableQuietHours,
        quietHoursStart: preferences.quietHoursStart,
        quietHoursEnd: preferences.quietHoursEnd,
        timezone: preferences.timezone,
      };

      const response = await fetch('/api/notifications/preferences/effective', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(body),
      });

      if (!response.ok) {
        const error = await normalizeApiError(response);
        throw new Error(error.message);
      }
      const confirmed = await response.json() as EffectivePreferencesResponse;
      setPreferences(confirmed.preferences);
      setConfirmedEffective(confirmed.effective);
      toast.success('Notification preferences saved');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to save preferences');
    } finally {
      setSaving(false);
    }
  };

  const handleClearHistory = async () => {
    setCleaning(true);
    setCleanupMessage(null);
    try {
      const response = await fetch(
        `/api/notifications/history?retentionDays=${cleanupDays}&limit=50`,
        { method: 'DELETE', credentials: 'include' },
      );
      if (!response.ok) {
        const error = await normalizeApiError(response);
        throw new Error(error.message);
      }
      const result = await response.json() as {
        removedCount: number;
        unreadCount: number;
        hasMore: boolean;
      };
      setCleanupMessage(
        `${result.removedCount} notifications cleared. ${result.unreadCount} unread remain.${
          result.hasMore ? ' More eligible history remains; clear again to process the next batch.' : ''
        }`,
      );
      setConfirmingCleanup(false);
    } catch (error) {
      setCleanupMessage(
        error instanceof Error ? error.message : 'Failed to clear notification history',
      );
    } finally {
      setCleaning(false);
    }
  };

  const describeStatus = (status: EffectiveChannelStatus) => {
    if (status === 'unverified') return 'unverified';
    return status === 'enabled' ? 'on' : 'off';
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-purple-600" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="max-w-2xl mx-auto p-6">
        <div className="bg-red-900/20 border border-red-800 rounded-xl p-6 text-center">
          <p className="text-red-200 mb-4">{error}</p>
          <button onClick={loadPreferences} className="px-4 py-2 bg-red-600 hover:bg-red-700 rounded-lg text-white">
            Retry
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-4xl mx-auto p-6">
      <div className="mb-8">
        <h1 className="text-3xl font-bold text-white flex items-center gap-3">
          <Bell className="w-8 h-8 text-purple-500" />
          Notification Preferences
        </h1>
        <p className="text-gray-400 mt-2">
          Control which notifications you receive and how they are delivered
        </p>
      </div>

      {confirmedEffective && (
        <section
          aria-labelledby="effective-notifications-heading"
          className="bg-zinc-900 rounded-xl border border-zinc-800 p-6 mb-6"
        >
          <h2 id="effective-notifications-heading" className="text-lg font-semibold text-white">
            Effective delivery
          </h2>
          <p className="text-sm text-gray-400 mt-1">
            Confirmed server policy; pending edits are not reflected here.
          </p>
          <ul className="mt-4 space-y-3">
            {CATEGORIES.map((category) => {
              const channels = confirmedEffective.categories[category.key];
              const delivery = CHANNELS.map((channel) => {
                const state = channels[channel.key];
                return `${channel.label} ${describeStatus(state.status)}`;
              }).join(', ');
              return (
                <li key={category.key} className="flex items-center justify-between gap-4 text-sm">
                  <span className="text-gray-200">
                    <strong>{category.label}:</strong> {delivery}
                  </span>
                  <a
                    className="shrink-0 text-purple-300 underline underline-offset-2"
                    href={`#category-${category.key}`}
                    aria-label={`Edit ${category.label} notification settings`}
                  >
                    Edit
                  </a>
                </li>
              );
            })}
            <li className="flex items-center justify-between gap-4 text-sm">
              <span className="text-gray-200">
                <strong>Quiet hours:</strong>{' '}
                {confirmedEffective.quietHours.enabled
                  ? `On, ${confirmedEffective.quietHours.start}–${confirmedEffective.quietHours.end}`
                  : 'Off'}
              </span>
              <a
                className="shrink-0 text-purple-300 underline underline-offset-2"
                href="#quiet-hours"
                aria-label="Edit quiet hours settings"
              >
                Edit
              </a>
            </li>
          </ul>
        </section>
      )}

      {/* Category × Channel Matrix */}
      <div className="bg-zinc-900 rounded-xl border border-zinc-800 overflow-hidden mb-6">
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="border-b border-zinc-800">
                <th className="text-left p-4 text-gray-400 font-medium">Category</th>
                {CHANNELS.map((ch) => (
                  <th key={ch.key} className="p-4 text-gray-400 font-medium text-center">
                    <div className="flex items-center justify-center gap-1">
                      {ch.icon}
                      <span className="hidden sm:inline">{ch.label}</span>
                    </div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {CATEGORIES.map((cat) => (
                <tr id={`category-${cat.key}`} key={cat.key} className="border-b border-zinc-800 last:border-0 hover:bg-zinc-800/50">
                  <td className="p-4">
                    <p className="text-white font-medium">{cat.label}</p>
                    <p className="text-gray-500 text-sm">{cat.description}</p>
                  </td>
                  {CHANNELS.map((ch) => (
                    <td key={ch.key} className="p-4 text-center">
                      <button
                        type="button"
                        onClick={() => toggleChannel(cat.key, ch.key)}
                        aria-label={`${cat.label} ${ch.label}`}
                        aria-pressed={preferences[cat.key][ch.key]}
                        className={`w-10 h-6 rounded-full transition-colors relative ${
                          preferences[cat.key][ch.key] ? 'bg-purple-600' : 'bg-zinc-700'
                        }`}
                      >
                        <span
                          className={`absolute top-0.5 w-5 h-5 bg-white rounded-full shadow transition-transform ${
                            preferences[cat.key][ch.key] ? 'translate-x-[18px]' : 'translate-x-0.5'
                          }`}
                        />
                      </button>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Quiet Hours */}
      <div id="quiet-hours" className="bg-zinc-900 rounded-xl border border-zinc-800 p-6 mb-6">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-3">
            <Moon className="w-6 h-6 text-indigo-400" />
            <div>
              <h2 className="text-lg font-semibold text-white">Quiet Hours</h2>
              <p className="text-sm text-gray-400">Suppress notifications during specified hours</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setPreferences((p) => ({ ...p, enableQuietHours: !p.enableQuietHours }))}
            aria-label="Quiet hours"
            aria-pressed={preferences.enableQuietHours}
            className={`w-12 h-7 rounded-full transition-colors relative ${
              preferences.enableQuietHours ? 'bg-purple-600' : 'bg-zinc-700'
            }`}
          >
            <span
              className={`absolute top-0.5 w-6 h-6 bg-white rounded-full shadow transition-transform ${
                preferences.enableQuietHours ? 'translate-x-[22px]' : 'translate-x-0.5'
              }`}
            />
          </button>
        </div>

        {preferences.enableQuietHours && (
          <div className="flex flex-wrap gap-4 mt-4">
            <div className="flex items-center gap-2">
              <Clock className="w-4 h-4 text-gray-400" />
              <label htmlFor="quiet-hours-start" className="text-sm text-gray-300">From:</label>
              <input
                id="quiet-hours-start"
                type="time"
                value={preferences.quietHoursStart || '22:00'}
                onChange={(e) => setPreferences((p) => ({ ...p, quietHoursStart: e.target.value }))}
                className="bg-zinc-800 border border-zinc-700 rounded-lg px-3 py-2 text-white text-sm"
              />
            </div>
            <div className="flex items-center gap-2">
              <Clock className="w-4 h-4 text-gray-400" />
              <label htmlFor="quiet-hours-end" className="text-sm text-gray-300">To:</label>
              <input
                id="quiet-hours-end"
                type="time"
                value={preferences.quietHoursEnd || '08:00'}
                onChange={(e) => setPreferences((p) => ({ ...p, quietHoursEnd: e.target.value }))}
                className="bg-zinc-800 border border-zinc-700 rounded-lg px-3 py-2 text-white text-sm"
              />
            </div>
          </div>
        )}
      </div>

      <section aria-labelledby="notification-history-heading" className="bg-zinc-900 rounded-xl border border-zinc-800 p-6 mb-6">
        <h2 id="notification-history-heading" className="text-lg font-semibold text-white">
          Notification history
        </h2>
        <p className="text-sm text-gray-400 mt-1">
          Clear only your older activity notifications. System notices and audit records are retained.
          Each action processes at most 50 notifications.
        </p>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <label htmlFor="notification-retention" className="text-sm text-gray-300">
            Remove:
          </label>
          <select
            id="notification-retention"
            value={cleanupDays}
            onChange={(event) => setCleanupDays(Number(event.target.value))}
            className="bg-zinc-800 border border-zinc-700 rounded-lg px-3 py-2 text-white"
          >
            {RETENTION_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => setConfirmingCleanup(true)}
            disabled={cleaning || confirmingCleanup}
            className="px-4 py-2 bg-zinc-700 hover:bg-zinc-600 disabled:opacity-50 rounded-lg text-white"
          >
            Clear history
          </button>
          {confirmingCleanup && (
            <div className="w-full" role="group" aria-label="Confirm notification history cleanup">
              <p className="text-sm text-amber-200">
                This permanently removes the selected activity history in batches of 50.
              </p>
              <button
                type="button"
                onClick={handleClearHistory}
                disabled={cleaning}
                className="mt-2 mr-2 px-4 py-2 bg-red-700 hover:bg-red-600 disabled:opacity-50 rounded-lg text-white"
              >
                {cleaning ? 'Clearing…' : 'Confirm clear history'}
              </button>
              <button
                type="button"
                onClick={() => setConfirmingCleanup(false)}
                disabled={cleaning}
                className="mt-2 px-4 py-2 bg-zinc-700 hover:bg-zinc-600 disabled:opacity-50 rounded-lg text-white"
              >
                Cancel
              </button>
            </div>
          )}
        </div>
        {cleanupMessage && <p role="status" className="mt-3 text-sm text-gray-300">{cleanupMessage}</p>}
      </section>

      {/* Save Button */}
      <button
        onClick={handleSave}
        disabled={saving}
        className="w-full flex items-center justify-center gap-2 px-6 py-3 bg-purple-600 hover:bg-purple-700 disabled:opacity-50 rounded-xl text-white font-medium transition-colors"
      >
        {saving ? (
          <>
            <RefreshCw className="w-5 h-5 animate-spin" />
            Saving...
          </>
        ) : (
          <>
            <Save className="w-5 h-5" />
            Save Preferences
          </>
        )}
      </button>
    </div>
  );
}
