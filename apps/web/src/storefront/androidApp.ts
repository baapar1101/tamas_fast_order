/** Public release information only. Never include signing keys or FCM credentials. */
export const ANDROID_APP = {
  version: '1.1.1',
  url: '/downloads/tamas-market-1.1.1.apk',
  filename: 'tamas-market-1.1.1.apk',
  bytes: 63_013_157,
  sha256: '4e19eeada7841c388ed603c98248428d70699aa8abfc6cd033d014d0e73a4e6d',
  minimumAndroid: 7,
} as const;

export const ANDROID_SUGGESTION_KEY = `tamas.android-install.${ANDROID_APP.version}.dismissed-until`;
export const ANDROID_SUGGESTION_DELAY = 7 * 24 * 60 * 60 * 1000;

export function isAndroidSuggestionDismissed(value: string | null, now = Date.now()): boolean {
  const until = Number(value);
  return Number.isFinite(until) && until > now && until <= now + ANDROID_SUGGESTION_DELAY;
}

export function isAndroidBrowser(userAgent: string): boolean {
  return /Android/i.test(userAgent);
}

export function isAppleDevice(userAgent: string, platform = ''): boolean {
  // iPad's desktop mode identifies itself as a Mac. AppleWebKit alone is also
  // used by Android/Windows browsers and must not hide their download links.
  return /iPhone|iPad|iPod|Macintosh|Mac OS X/i.test(userAgent)
    || /^(Mac|iPhone|iPad|iPod)/i.test(platform);
}
