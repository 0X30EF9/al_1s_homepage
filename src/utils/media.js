export const hlsConfig = {
  abrEwmaDefaultEstimate: 1_200_000,
  startLevel: 0,
  capLevelToPlayerSize: true,
  maxBufferLength: 18,
  maxMaxBufferLength: 36,
  enableWorker: true,
};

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
  if (isHls(item)) return 'HLS · ABR';
  return (item.format || item.kind || 'media').toUpperCase();
}
