export const hlsConfig = {
  abrEwmaDefaultEstimate: 1_200_000,
  startLevel: 0,
  capLevelToPlayerSize: true,
  maxBufferLength: 18,
  maxMaxBufferLength: 36,
  enableWorker: true,
};

export function isAudioFormat(format) {
  return /^(mp3|wav|m4a|flac|aac|ogg|opus|alac)$/i.test(format);
}

export function isAudioFilename(filename) {
  return isAudioFormat(filename?.match(/\.([a-z0-9]+)$/i)?.[1]);
}

export function parseFilenameMeta(filename) {
  const base = (filename || '').split(/[\\/]/).pop().trim();
  const stem = isAudioFilename(base) ? base.slice(0, base.lastIndexOf('.')).trim() : base;
  // Only split spaced dashes so names like Jay-Z and song titles with hyphens survive.
  const name = stem.replace(/^\d{1,3}[.．、](?:\s+|(?=[^\s\d]))/, '');
  const suffix = name.match(/《([^《》]+)》$/);
  const body = suffix ? name.slice(0, suffix.index).trim() : name;
  const parts = body.split(/\s+[-–—－]\s+/);
  const artist = parts.length > 1 ? parts.shift() : '';
  const album = suffix && body ? suffix[1].trim() : parts.length > 1 ? parts.shift() : '';
  return { title: parts.join(' - ') || name, artist, album };
}

export function artistAlbum({ artist, album }) {
  return [artist?.trim(), album?.trim()].filter(Boolean).join(' · ');
}

export function isDemo(item) {
  return item?.id === 'local:teleop-demo' ||
    (item?.sizeBytes === 4241717 && /teleop-demo\.mp4(?:$|[?#])/i.test(item.fileName || item.streamUrl));
}

export function timecode(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00';
  const parts = [Math.floor(seconds / 60) % 60, Math.floor(seconds % 60)];
  if (seconds >= 3600) parts.unshift(Math.floor(seconds / 3600));
  return parts.map(n => String(n).padStart(2, '0')).join(':');
}

export function fileSize(bytes) {
  if (!bytes) return '';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(units.length - 1, Math.max(0, Math.floor(Math.log(bytes) / Math.log(1024))));
  return (bytes / 1024 ** i).toFixed(i > 1 ? 1 : 0) + ' ' + units[i];
}

export function isHls(item) {
  return /^hls$/i.test(item?.format) || /\.m3u8(?:[?#]|$)/i.test(item?.streamUrl);
}

export function formatLabel(item) {
  if (isHls(item)) return 'HLS';
  return (item.format || item.kind || 'media').toUpperCase();
}
