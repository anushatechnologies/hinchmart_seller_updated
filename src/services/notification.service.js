import { db } from '../mock/db';
import { delay, USE_MOCK_API } from './api';

export const notificationService = {
  async getNotifications() {
    if (!USE_MOCK_API) {
      // Only return user-stored notifications in live mode; avoid leaking mock seed alerts
      if (typeof localStorage === 'undefined') return [];
      try {
        const stored = localStorage.getItem('hinchmart_notifications');
        return stored ? JSON.parse(stored) : [];
      } catch (_) {
        return [];
      }
    }
    await delay(150);
    return db.getNotifications();
  },

  async markAsRead(id) {
    if (!USE_MOCK_API) {
      const current = await this.getNotifications();
      const updated = current.map((n) => (n.id === id ? { ...n, read: true } : n));
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('hinchmart_notifications', JSON.stringify(updated));
      }
      return updated;
    }
    await delay(100);
    return db.markNotificationRead(id);
  },

  async markAllAsRead() {
    if (!USE_MOCK_API) {
      const current = await this.getNotifications();
      const updated = current.map((n) => ({ ...n, read: true }));
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('hinchmart_notifications', JSON.stringify(updated));
      }
      return updated;
    }
    await delay(150);
    return db.markAllNotificationsRead();
  },
};
