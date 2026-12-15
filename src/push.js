import { API_URL } from './constants';
import fetchWithAuth from './api/fetchWithAuth';

/** Browser / phone notifications. On iPhone they work only after "Add to Home Screen". */
export const pushSupported = () => typeof window !== 'undefined'
  && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

function urlBase64ToUint8Array(base64) {
  const pad = '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = window.atob((base64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

const registration = () => navigator.serviceWorker.register('/push-sw.js');

/** Is this browser already sending notifications to this account? */
export async function pushEnabled() {
  if (!pushSupported() || Notification.permission !== 'granted') return false;
  const reg = await navigator.serviceWorker.getRegistration('/push-sw.js');
  return !!(reg && await reg.pushManager.getSubscription());
}

/** Asks for permission (must follow a click) and registers this browser. */
export async function enablePush(lang) {
  if (!pushSupported()) throw new Error('Notifications are not supported in this browser');
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new Error('Notifications are blocked for this site');
  const reg = await registration();
  await navigator.serviceWorker.ready;
  const res = await fetchWithAuth(`${API_URL}/push/key`);
  if (!res.ok) throw new Error('Failed to turn on notifications');
  const { publicKey } = await res.json();
  const sub = (await reg.pushManager.getSubscription())
    || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(publicKey) });
  const save = await fetchWithAuth(`${API_URL}/push/subscribe`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ subscription: sub.toJSON(), lang }),
  });
  if (!save.ok) throw new Error('Failed to turn on notifications');
}

export async function disablePush() {
  const reg = await navigator.serviceWorker.getRegistration('/push-sw.js');
  const sub = reg && await reg.pushManager.getSubscription();
  if (!sub) return;
  await fetchWithAuth(`${API_URL}/push/subscribe`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ endpoint: sub.endpoint }),
  }).catch(() => {});
  await sub.unsubscribe();
}
