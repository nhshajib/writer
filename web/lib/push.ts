"use client";
import { api } from "@/lib/api";

/** What this device can do with browser notifications. */
export type PushState =
  | "unavailable" // not set up on the server
  | "unsupported" // this browser can't
  | "install" // iPhone/iPad: add to Home Screen first
  | "blocked" // the person blocked notifications for this site
  | "off"
  | "on";

const SCOPE = "/app/";

function isIos(): boolean {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

function standalone(): boolean {
  return window.matchMedia?.("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
}

function supported(): boolean {
  return typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

let keyPromise: Promise<string | null> | null = null;
function serverKey(): Promise<string | null> {
  keyPromise ??= api<{ public_key: string | null }>("drips/push").then((r) => r.public_key).catch(() => {
    keyPromise = null;
    return null;
  });
  return keyPromise;
}

async function currentSubscription(): Promise<PushSubscription | null> {
  const reg = await navigator.serviceWorker.getRegistration(SCOPE);
  return reg ? await reg.pushManager.getSubscription() : null;
}

export async function pushState(): Promise<PushState> {
  if (!(await serverKey())) return "unavailable";
  if (!supported()) return isIos() && !standalone() ? "install" : "unsupported";
  if (Notification.permission === "denied") return "blocked";
  return (await currentSubscription()) ? "on" : "off";
}

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const base64 = (base64url + "=".repeat((4 - (base64url.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

function deviceName(): string {
  const ua = navigator.userAgent;
  const os = /iPhone|iPad/.test(ua) ? "iPhone or iPad" : /Android/.test(ua) ? "Android" : /Mac/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : "Computer";
  const browser = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "Browser";
  return `${browser} on ${os}`;
}

/** Asks permission (must follow a tap), subscribes this device and tells the server. */
export async function turnPushOn(): Promise<PushState> {
  const key = await serverKey();
  if (!key) return "unavailable";
  if (!supported()) return isIos() && !standalone() ? "install" : "unsupported";
  const permission = await Notification.requestPermission();
  if (permission !== "granted") return permission === "denied" ? "blocked" : "off";
  const reg = await navigator.serviceWorker.register("/sw.js", { scope: SCOPE });
  await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription()) ??
    await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) });
  const json = sub.toJSON();
  await api("drips/push/subscribe", { method: "POST", body: { endpoint: json.endpoint, keys: json.keys, device: deviceName() } });
  return "on";
}

export async function turnPushOff(): Promise<PushState> {
  const sub = await currentSubscription();
  if (sub) {
    await api("drips/push/unsubscribe", { method: "POST", body: { endpoint: sub.endpoint } }).catch(() => {});
    await sub.unsubscribe();
  }
  return "off";
}

export async function sendTestPush(): Promise<number> {
  const { sent } = await api<{ sent: number }>("drips/push/test", { method: "POST" });
  return sent;
}
