export function detectDeviceInfo(userAgent = '', clientHint = {}) {
  const ua = String(userAgent || '');

  let os = 'Unknown OS';
  let type = 'desktop';

  if (/iPhone/i.test(ua)) {
    os = 'iOS';
    type = 'mobile';
  } else if (/iPad/i.test(ua)) {
    os = 'iPadOS';
    type = 'tablet';
  } else if (/Android/i.test(ua)) {
    os = 'Android';
    type = /Mobile/i.test(ua) ? 'mobile' : 'tablet';
  } else if (/Windows/i.test(ua)) {
    os = 'Windows';
    type = 'desktop';
  } else if (/Macintosh|Mac OS X/i.test(ua)) {
    // Modern iPads report Macintosh with touch hint
    if (clientHint?.isTouch && clientHint?.maxTouchPoints > 1) {
      os = 'iPadOS';
      type = 'tablet';
    } else {
      os = 'macOS';
      type = 'desktop';
    }
  } else if (/CrOS/i.test(ua)) {
    os = 'ChromeOS';
    type = 'laptop';
  } else if (/Linux/i.test(ua)) {
    os = 'Linux';
    type = 'desktop';
  }

  let browser = 'Browser';
  if (/Edg\//i.test(ua)) {
    browser = 'Edge';
  } else if (/OPR\/|Opera/i.test(ua)) {
    browser = 'Opera';
  } else if (/Firefox\/|FxiOS/i.test(ua)) {
    browser = 'Firefox';
  } else if (/CriOS|Chrome\//i.test(ua)) {
    browser = 'Chrome';
  } else if (/Safari\//i.test(ua)) {
    browser = 'Safari';
  } else if (/curl\//i.test(ua)) {
    browser = 'curl';
    type = 'cli';
  }

  const label = os !== 'Unknown OS' ? `${os} • ${browser}` : browser;
  const defaultName =
    os === 'iOS'
      ? 'iPhone'
      : os === 'iPadOS'
        ? 'iPad'
        : os === 'Android'
          ? 'Android Device'
          : os === 'macOS'
            ? 'Mac'
            : os === 'Windows'
              ? 'Windows PC'
              : os === 'Linux'
                ? 'Linux PC'
                : os === 'ChromeOS'
                  ? 'Chromebook'
                  : 'Device';

  return {
    os,
    browser,
    type,
    label,
    defaultName,
  };
}

export function normalizeIp(rawIp = '') {
  const ip = String(rawIp || '').trim();
  if (ip.startsWith('::ffff:')) return ip.slice(7);
  if (ip === '::1') return '127.0.0.1';
  return ip;
}

export function sanitizeDeviceName(raw, fallback = 'Device', maxLength = 40) {
  const cleaned = String(raw || '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
  return cleaned || fallback;
}
