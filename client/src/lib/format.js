export function formatBytes(bytes, decimals = null) {
  const num = Number(bytes);
  if (!Number.isFinite(num) || num <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const exp = Math.min(units.length - 1, Math.floor(Math.log(num) / Math.log(1024)));
  const val = num / 1024 ** exp;
  if (decimals !== null) return `${val.toFixed(decimals)} ${units[exp]}`;
  if (exp === 0) return `${Math.round(val)} B`;
  return `${val >= 100 ? val.toFixed(0) : val >= 10 ? val.toFixed(1) : val.toFixed(2)} ${units[exp]}`;
}

export function formatSpeed(bytesPerSec) {
  const bps = Number(bytesPerSec);
  if (!Number.isFinite(bps) || bps <= 0) return '0.0 MB/s';
  const mbps = bps / (1024 * 1024);
  if (mbps >= 1) {
    return `${mbps >= 100 ? mbps.toFixed(0) : mbps >= 10 ? mbps.toFixed(1) : mbps.toFixed(2)} MB/s`;
  }
  const kbps = bps / 1024;
  if (kbps >= 1) {
    return `${kbps.toFixed(0)} KB/s`;
  }
  return `${Math.round(bps)} B/s`;
}

export function formatEta(seconds) {
  const sec = Number(seconds);
  if (!Number.isFinite(sec) || sec < 0) return '—';
  if (sec < 1) return '< 1s';
  if (sec < 60) return `${Math.ceil(sec)}s`;
  const mins = Math.floor(sec / 60);
  const remSec = Math.round(sec % 60);
  if (mins < 60) return `${mins}m ${remSec}s`;
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  return `${hrs}h ${remMins}m`;
}

export function formatRelativeTime(isoString) {
  if (!isoString) return '—';
  const time = Date.parse(isoString);
  if (Number.isNaN(time)) return '—';
  const diffSec = Math.floor((Date.now() - time) / 1000);
  if (diffSec < 10) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return new Date(time).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  });
}

export function formatClockTime(isoString) {
  if (!isoString) return '';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function shortenHash(hash) {
  if (!hash || typeof hash !== 'string') return '';
  if (hash.length <= 16) return hash;
  return `${hash.slice(0, 8)}…${hash.slice(-6)}`;
}

export function formatRoomCode(code) {
  const clean = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (clean.length === 6) return `${clean.slice(0, 3)}-${clean.slice(3)}`;
  return clean;
}

export function getFileCategory(filename = '', mimeType = '') {
  const lower = String(filename).toLowerCase();
  const ext = lower.includes('.') ? lower.slice(lower.lastIndexOf('.')) : '';
  const mime = String(mimeType).toLowerCase();

  if (
    mime.startsWith('video/') ||
    ['.mp4', '.mkv', '.mov', '.avi', '.webm', '.m4v', '.wmv', '.flv'].includes(ext)
  ) {
    return 'video';
  }
  if (
    mime.startsWith('image/') ||
    ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.heic', '.heif', '.bmp', '.svg', '.raw', '.dng'].includes(ext)
  ) {
    return 'image';
  }
  if (
    mime.startsWith('audio/') ||
    ['.mp3', '.wav', '.flac', '.m4a', '.ogg', '.aac', '.opus'].includes(ext)
  ) {
    return 'audio';
  }
  if (
    ['.zip', '.rar', '.7z', '.tar', '.gz', '.bz2', '.xz', '.iso', '.dmg'].includes(ext)
  ) {
    return 'archive';
  }
  if (
    mime === 'application/pdf' ||
    ['.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.txt', '.md', '.csv', '.rtf'].includes(ext)
  ) {
    return 'document';
  }
  if (
    ['.js', '.jsx', '.mjs', '.cjs', '.json', '.html', '.css', '.py', '.java', '.cpp', '.c', '.go', '.rs', '.sh', '.sql', '.xml', '.yml', '.yaml'].includes(ext)
  ) {
    return 'code';
  }
  if (['.apk', '.exe', '.msi', '.deb', '.rpm', '.appimage', '.pkg'].includes(ext)) {
    return 'app';
  }
  return 'file';
}

export async function copyToClipboard(text) {
  if (!text) return false;
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below (important for HTTP LAN IPs like http://172.20.10.3:3000!)
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}
