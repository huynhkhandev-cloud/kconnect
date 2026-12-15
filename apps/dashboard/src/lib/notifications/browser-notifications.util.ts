const PREF_KEY = 'kc_notification_prefs';

export interface NotificationAlertPrefs {
  browserEnabled: boolean;
  soundEnabled: boolean;
}

const DEFAULT_PREFS: NotificationAlertPrefs = {
  browserEnabled: false,
  soundEnabled: true,
};

export function readNotificationAlertPrefs(): NotificationAlertPrefs {
  if (typeof window === 'undefined') {
    return DEFAULT_PREFS;
  }
  try {
    const raw = window.localStorage.getItem(PREF_KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw) as Partial<NotificationAlertPrefs>;
    return {
      browserEnabled: Boolean(parsed.browserEnabled),
      soundEnabled: parsed.soundEnabled !== undefined ? Boolean(parsed.soundEnabled) : true,
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

export function saveNotificationAlertPrefs(prefs: NotificationAlertPrefs): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(PREF_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore quota errors
  }
}

export async function requestBrowserNotificationPermission(): Promise<
  NotificationPermission | 'unsupported'
> {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') {
    return 'unsupported';
  }
  if (Notification.permission === 'granted') {
    return 'granted';
  }
  return Notification.requestPermission();
}

export function triggerNotificationAlert(title: string, body: string): void {
  const prefs = readNotificationAlertPrefs();

  if (prefs.soundEnabled) {
    playChime();
  }

  if (
    prefs.browserEnabled &&
    typeof window !== 'undefined' &&
    typeof Notification !== 'undefined' &&
    Notification.permission === 'granted' &&
    document.visibilityState !== 'visible'
  ) {
    try {
      new Notification(title, { body });
    } catch {
      // Ignore Notification constructor failures in restricted browsers
    }
  }
}

function playChime(): void {
  if (typeof window === 'undefined') return;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return;

  try {
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    gain.gain.setValueAtTime(0.05, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.18);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.18);
  } catch {
    // Ignore autoplay restrictions
  }
}
