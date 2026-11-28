import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import { ensureNotificationPermission, setupAutopayNotifications } from './autopayReminders';
import { fetchStockInfo } from './api';
import { fromKey, todayKey } from '../utils/autopay';
import { STOCKINFO_DISMISSED_KEY, STOCKINFO_KEY, stockInfoReminders } from '../utils/stockInfo';

// The saved feed is re-read from the server when older than this (the server
// itself re-reads its sources every 2 hours, news every 45 minutes).
export const STOCKINFO_MAX_AGE_MS = 30 * 60000;
const CHANNEL_ID = 'stockinfo';
const MAX_SCHEDULED = 12;

const readJson = async (key, fallback) => {
  try {
    return JSON.parse((await AsyncStorage.getItem(key)) || 'null') ?? fallback;
  } catch {
    return fallback;
  }
};

/** The feed as last saved on this device ({ ...data, savedAt }), or null. */
export const readSavedStockInfo = () => readJson(STOCKINFO_KEY, null);
export const readDismissed = () => readJson(STOCKINFO_DISMISSED_KEY, []);
export async function dismissAction(id) {
  const list = await readDismissed();
  const next = [...new Set([...list, id])].slice(-200);
  await AsyncStorage.setItem(STOCKINFO_DISMISSED_KEY, JSON.stringify(next)).catch(() => {});
  return next;
}

/** Fetch from the server, save on this device and re-plan the reminders. */
export async function loadStockInfo(refresh = false) {
  const data = await fetchStockInfo(refresh);
  const saved = { ...data, savedAt: new Date().toISOString() };
  await AsyncStorage.setItem(STOCKINFO_KEY, JSON.stringify(saved)).catch(() => {});
  rescheduleStockInfoReminders(data.actions || []);
  return saved;
}

let channelPromise = null;
function setupChannel() {
  if (Platform.OS !== 'android') return Promise.resolve();
  if (!channelPromise) {
    channelPromise = Notifications.setNotificationChannelAsync(CHANNEL_ID, {
      name: 'Buybacks & corporate actions',
      importance: Notifications.AndroidImportance.HIGH,
    }).catch(() => {
      channelPromise = null;
    });
  }
  return channelPromise;
}

let queue = Promise.resolve();

/** Replace the scheduled "last day to buy" reminders with a fresh set. */
export function rescheduleStockInfoReminders(actions) {
  if (Platform.OS === 'web') return Promise.resolve();
  queue = queue.then(() => rescheduleNow(actions)).catch(() => {});
  return queue;
}

async function rescheduleNow(actions) {
  try {
    await setupAutopayNotifications();
    await setupChannel();
    const scheduled = await Notifications.getAllScheduledNotificationsAsync();
    await Promise.all(scheduled.filter((n) => n.content?.data?.type === 'stockinfo').map((n) => Notifications.cancelScheduledNotificationAsync(n.identifier)));
    const wanted = stockInfoReminders(actions, todayKey());
    if (!wanted.length) return;
    if (!(await ensureNotificationPermission())) return;
    const now = Date.now();
    const pending = wanted
      .map((r) => {
        const at = fromKey(r.date);
        at.setHours(r.hour, r.minute || 0, 0, 0);
        return { ...r, at };
      })
      .filter((r) => r.at.getTime() > now)
      .sort((a, b) => a.at - b.at)
      .slice(0, MAX_SCHEDULED);
    for (const r of pending) {
      await Notifications.scheduleNotificationAsync({
        content: { title: r.title, body: r.body, data: { type: 'stockinfo', key: r.key, url: '/stock-info' } },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: r.at, channelId: CHANNEL_ID },
      });
    }
  } catch (error) {
    console.error('Failed to schedule stock info reminders', error);
  }
}
