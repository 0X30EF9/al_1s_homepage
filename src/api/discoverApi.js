import { mediaItem, request } from './mediaClient';
import { isAudioFormat } from '../utils/media';

// A catalogue name sometimes occupies an otherwise empty artist or album tag.
const credit = value => typeof value === 'string' && !/^(deezer|itunes|audius|radio[ -]?browser)$/i.test(value.trim())
  ? value.trim() : '';

export function isLibraryTrack(item) {
  return item.source === 'vault' || item.source === 'remote';
}

function discoveryItem(raw, radio) {
  const streamUrl = raw.streamUrl || raw.url_resolved || raw.url || raw.originalUrl;
  if (typeof streamUrl !== 'string' || !streamUrl.trim()) return null;
  const local = !radio && isLibraryTrack(raw);
  const format = raw.format || raw.codec;
  const hls = /^(hls|m3u8)$/i.test(format) || /\.m3u8(?:[?#]|$)/i.test(streamUrl);
  return mediaItem({
    ...raw,
    id: raw.id ?? `${radio ? 'radio' : 'discover'}:${raw.stationuuid || streamUrl}`,
    source: local ? raw.source : 'discover', kind: 'audio', live: radio || !!raw.live,
    preview: !local && Boolean(raw.preview),
    streamUrl, originalUrl: local ? raw.originalUrl : streamUrl,
    format: hls ? 'hls' : isAudioFormat(format) ? format : 'audio',
    codec: isAudioFormat(raw.codec) ? raw.codec : undefined,
    title: raw.title || raw.name,
    artist: credit(raw.artist) || credit(raw.region) || credit(raw.country) || credit(raw.user?.name),
    album: credit(raw.album),
    poster: raw.poster || raw.coverUrl || raw.favicon || raw.thumb || raw.artwork?.['480x480'],
    duration: radio ? 0 : raw.duration,
  });
}

async function discover(route, filters, signal) {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(filters)) {
    if (value != null && String(value).trim()) params.set(name, String(value).trim());
  }
  const data = await request('/discover/' + route + '?' + params, { signal });
  const rows = Array.isArray(data) ? data : data?.items ?? data?.tracks ?? data?.stations ?? data?.results ?? [];
  const results = new Map();
  for (const row of rows) {
    const item = row && discoveryItem(row, route === 'radio');
    if (item) results.set(item.id, item);
  }
  return [...results.values()];
}

export const fetchDiscoverTracks = ({ q, genre, limit } = {}, signal) =>
  discover('tracks', { q, genre, limit }, signal);
export const fetchDiscoverRadio = ({ q, tag, limit } = {}, signal) =>
  discover('radio', { q, tag, limit }, signal);
