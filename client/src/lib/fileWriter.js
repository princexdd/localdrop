import { WEBRTC_DEFAULTS } from '@shared/constants.js';

export function detectReceiverCapabilities() {
  const hasSaveFilePicker =
    typeof window !== 'undefined' && typeof window.showSaveFilePicker === 'function';
  const hasDirectoryPicker =
    typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function';
  const isSecure = typeof window !== 'undefined' ? Boolean(window.isSecureContext) : false;

  const supportsDirectDiskWrite = isSecure && (hasSaveFilePicker || hasDirectoryPicker);

  return {
    hasSaveFilePicker: isSecure && hasSaveFilePicker,
    hasDirectoryPicker: isSecure && hasDirectoryPicker,
    supportsDirectDiskWrite,
    isSecureContext: isSecure,
    safeMemoryFallbackBytes: WEBRTC_DEFAULTS.SAFE_MEMORY_FALLBACK_BYTES,
    modeLabel: supportsDirectDiskWrite
      ? 'Direct Disk Stream (File System Access API)'
      : 'Browser Memory Fallback (no FS Access API)',
  };
}

function sanitizeDownloadName(name) {
  return String(name || 'download')
    .replace(/\\/g, '/')
    .split('/')
    .pop()
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[<>:"/\\|?*]/g, '_')
    .trim() || 'download';
}

async function getUniqueFileHandle(dirHandle, desiredName) {
  const safe = sanitizeDownloadName(desiredName);
  const dot = safe.lastIndexOf('.');
  const base = dot > 0 ? safe.slice(0, dot) : safe;
  const ext = dot > 0 ? safe.slice(dot) : '';

  let candidate = safe;
  for (let i = 1; i <= 500; i += 1) {
    try {
      await dirHandle.getFileHandle(candidate, { create: false });
      candidate = `${base} (${i})${ext}`;
    } catch {
      return dirHandle.getFileHandle(candidate, { create: true });
    }
  }
  return dirHandle.getFileHandle(`${base}-${Date.now()}${ext}`, { create: true });
}

/**
 * Must be called directly inside the receiver's click handler (user gesture)
 * when accepting an incoming transfer request.
 */
export async function prepareReceiverHandles(files) {
  const caps = detectReceiverCapabilities();

  if (caps.hasDirectoryPicker && files.length > 1) {
    const dirHandle = await window.showDirectoryPicker({ mode: 'readwrite' });
    return {
      mode: 'fs-directory',
      dirHandle,
      fileHandle: null,
    };
  }

  if (caps.hasSaveFilePicker && files.length === 1) {
    const f = files[0];
    const safe = sanitizeDownloadName(f.name);
    const fileHandle = await window.showSaveFilePicker({
      suggestedName: safe,
    });
    return {
      mode: 'fs-file',
      dirHandle: null,
      fileHandle,
    };
  }

  return {
    mode: 'memory-fallback',
    dirHandle: null,
    fileHandle: null,
  };
}

/**
 * Opens a streaming writer for a single incoming file.
 * - Direct disk mode: writes each chunk immediately via FileSystemWritableFileStream (near-zero RAM).
 * - Fallback mode: collects chunks up to SAFE_MEMORY_FALLBACK_BYTES, then refuses instead of crashing the tab.
 */
export async function openIncomingFileWriter({ fileMeta, prepared }) {
  const safeName = sanitizeDownloadName(fileMeta.name);

  if (prepared?.mode === 'fs-file' && prepared.fileHandle) {
    const writable = await prepared.fileHandle.createWritable();
    return {
      mode: 'fs-file',
      writeChunk: (chunk) => writable.write(chunk),
      close: () => writable.close(),
      abort: () => writable.abort().catch(() => {}),
    };
  }

  if (prepared?.mode === 'fs-directory' && prepared.dirHandle) {
    const handle = await getUniqueFileHandle(prepared.dirHandle, safeName);
    const writable = await handle.createWritable();
    return {
      mode: 'fs-directory',
      writeChunk: (chunk) => writable.write(chunk),
      close: () => writable.close(),
      abort: () => writable.abort().catch(() => {}),
    };
  }

  // Fallback for iPhone Safari / Firefox / non-secure contexts
  const chunks = [];
  let collectedBytes = 0;

  if (fileMeta.size > WEBRTC_DEFAULTS.SAFE_MEMORY_FALLBACK_BYTES) {
    throw new Error(
      `This browser cannot stream files larger than ${Math.round(
        WEBRTC_DEFAULTS.SAFE_MEMORY_FALLBACK_BYTES / (1024 * 1024)
      )} MB directly to disk without buffering them into RAM. Use Chrome/Edge on desktop for multi-GB files.`
    );
  }

  return {
    mode: 'memory-fallback',
    writeChunk: async (chunk) => {
      const byteLength = chunk.byteLength || chunk.length || 0;
      collectedBytes += byteLength;
      if (collectedBytes > WEBRTC_DEFAULTS.SAFE_MEMORY_FALLBACK_BYTES) {
        chunks.length = 0;
        throw new Error(
          'Browser memory safety limit reached. Transfer stopped to prevent crashing this tab.'
        );
      }
      chunks.push(chunk);
    },
    close: async () => {
      const blob = new Blob(chunks, {
        type: fileMeta.mimeType || 'application/octet-stream',
      });
      chunks.length = 0;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = safeName;
      a.rel = 'noopener';
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      setTimeout(() => {
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
      }, 2000);
    },
    abort: async () => {
      chunks.length = 0;
    },
  };
}
