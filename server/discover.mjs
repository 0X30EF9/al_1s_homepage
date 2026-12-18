import { setTimeout as delay } from 'node:timers/promises';
import { extension, LYRICS_LIMIT, mimeTypes, nonEmpty, parseMediaName } from './media-utils.mjs';

const defaults = {
  audiusBase: 'https://api.audius.co/v1',
  radioBases: ['https://de1.api.radio-browser.info', 'https://fr1.api.radio-browser.info', 'https://at1.api.radio-browser.info'],
  lrclibBase: 'https://lrclib.net/api',
  itunesBase: 'https://itunes.apple.com',
  musicbrainzBase: 'https://musicbrainz.org/ws/2',
  coverArtBase: 'https://coverartarchive.org',
};
const userAgent = 'AL1S-Cinema/1.0 (https://al-1s.top)';
const maxJsonBytes = 2 * 1024 * 1024;
const hlsMime = 'application/vnd.apple.mpegurl';

function upstreams(options) {
  const clean = value => value.trim().replace(/\/+$/, '');
  const bases = {};
  for (const [name, fallback] of Object.entries(defaults)) {
    const env = name.replace(/[A-Z]/g, letter => '_' + letter).toUpperCase();
    const value = options[name] ?? options[env] ?? (process.env[env] || fallback);
    bases[name] = name === 'radioBases'
      ? (Array.isArray(value) ? value : value.split(',')).map(clean).filter(Boolean)
      : clean(value);
  }
  return bases;
}

// Store the promise while loading so simultaneous requests share the same work.
// Rejected lookups never turn temporary upstream failures into cached misses.
function createCache() {
  const entries = new Map();
  return async function cached(key, load) {
    const hit = entries.get(key);
    if (hit?.expires > Date.now()) return hit.promise;
    entries.delete(key);
    if (entries.size >= 200) entries.delete(entries.keys().next().value);
    const entry = { promise: Promise.resolve().then(load), expires: Infinity };
    entries.set(key, entry);
    try {
      const result = await entry.promise;
      entry.expires = Date.now() + (result === null ? 3600000 : 300000);
      return result;
    } catch (error) {
      if (entries.get(key) === entry) entries.delete(key);
      throw error;
    }
  };
}

async function getJson(url, allowMissing = false) {
  const response = await fetch(url, {
    headers: { 'User-Agent': userAgent, Accept: 'application/json' },
    signal: AbortSignal.timeout(8000),
  });
  if (response.status !== 200 || !response.body) {
    await response.body?.cancel();
    if (allowMissing && response.status === 404) return null;
    throw new Error('Music service unavailable');
  }
  const chunks = [];
  let bytes = 0;
  for await (const chunk of response.body) {
    bytes += chunk.byteLength;
    if (bytes > maxJsonBytes) throw new Error('Music service response too large');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function httpsOnly(value) {
  const url = nonEmpty(value);
  if (url.length > 4096 || !/^https:\/\/[^/\\?#]/i.test(url) || /[\s\\]/.test(url)) return '';
  try {
    const parsed = new URL(url);
    return parsed.hostname && !parsed.username && !parsed.password ? url : '';
  } catch {
    return '';
  }
}

function text(value) {
  return nonEmpty(value).slice(0, 256);
}

function number(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return 0;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function identifier(value) {
  const id = typeof value === 'number' ? String(value) : text(value);
  return /^\.{1,2}$|[\ud800-\udfff]/u.test(id) ? '' : id;
}

function audiusItem(track, base) {
  const id = identifier(track?.id);
  if (!id || track.is_streamable === false) return null;
  const streamUrl = base + '/tracks/' + encodeURIComponent(id) + '/stream?app_name=AL1S_CINEMA';
  return {
    id: 'audius:' + id, source: 'discover', provider: 'audius', kind: 'audio',
    format: 'mp3', mimeType: 'audio/mpeg', title: text(track.title) || 'Untitled',
    artist: text(track.user?.name) || text(track.user?.handle), album: text(track.genre),
    subtitle: '', category: '音乐', streamUrl,
    poster: httpsOnly(track.artwork?.['480x480'] || track.artwork?.['150x150']),
    duration: number(track.duration), live: false, hasLyrics: false, lyricsUrl: '',
    variants: [{ id: 'original', label: '标准', url: streamUrl, mimeType: 'audio/mpeg', bitrateKbps: 320 }],
  };
}

function radioItem(station) {
  const id = identifier(station?.stationuuid);
  const url = httpsOnly(station?.url_resolved || station?.url);
  if (!id || !url) return null;
  const hls = Boolean(station.hls) || /\.m3u8(?:\?|$)/i.test(url);
  const mimeType = hls ? hlsMime : 'audio/mpeg';
  const tag = text(station.tags).split(',')[0].trim();
  return {
    id: 'radio:' + id, source: 'discover', provider: 'radio', kind: 'audio',
    format: hls ? 'hls' : text(station.codec).toLowerCase() || 'mp3', mimeType,
    title: text(station.name), artist: [text(station.countrycode), tag].filter(Boolean).join(' · '),
    album: '', subtitle: '', category: '电台', streamUrl: url, hlsUrl: hls ? url : '',
    poster: httpsOnly(station.favicon), duration: 0, live: true, hasLyrics: false, lyricsUrl: '',
    variants: [{ id: 'original', label: '直播', url, mimeType, bitrateKbps: number(station.bitrate) }],
  };
}

function collect(rows, map, limit) {
  if (!Array.isArray(rows)) throw new Error('Invalid discovery response');
  const items = [];
  for (const row of rows) {
    const item = map(row);
    if (item) items.push(item);
    if (items.length === limit) break;
  }
  return { items };
}

function songQuery(input) {
  const file = parseMediaName(text(input.filename));
  const raw = text(input.title) || text(input.q);
  // A synthetic extension preserves dots in a title such as "Mr. Blue Sky".
  const parsed = raw ? parseMediaName(mimeTypes.has(extension(raw)) ? raw : raw + '.mp3') : file;
  return {
    title: parsed.title || file.title,
    artist: text(input.artist) || parsed.artist || file.artist,
    album: text(input.album) || parsed.album || file.album,
    duration: number(input.duration),
  };
}

function normalized(value) {
  return text(value).normalize('NFKC').toLowerCase().replace(/[\p{P}\s]/gu, '');
}

function similarity(a, b) {
  const x = normalized(a);
  const y = normalized(b);
  if (!x || !y) return 0;
  if (x === y) return 2;
  if (Math.min(x.length, y.length) >= 2 && (x.includes(y) || y.includes(x))) return 1;
  return 0;
}

function lyricText(row) {
  const synced = nonEmpty(row?.syncedLyrics);
  const lyrics = synced || nonEmpty(row?.plainLyrics);
  return lyrics && Buffer.byteLength(lyrics) <= LYRICS_LIMIT ? { synced: Boolean(synced), text: lyrics } : null;
}

function bestLyrics(rows, song) {
  let best = null;
  let bestScore = -Infinity;
  for (const row of rows) {
    const result = lyricText(row);
    if (!result) continue;
    const title = row.trackName || row.name || row.title;
    const match = similarity(song.title, title);
    if (song.title && title && !match) continue;
    let score = match * 25 + (result.synced ? 25 : 0);
    const artist = row.artistName || row.artist;
    if (song.artist && artist) score += [-20, 12, 25][similarity(song.artist, artist)];
    if (song.duration && number(row.duration)) score += Math.abs(song.duration - row.duration) <= 12 ? 20 : -20;
    if (score > bestScore) {
      best = result;
      bestScore = score;
    }
  }
  return best;
}

async function fetchLyrics(base, song) {
  const { title, artist, album, duration } = song;
  let directError;
  if (title && artist) {
    const params = new URLSearchParams({ track_name: title, artist_name: artist });
    if (album) params.set('album_name', album);
    if (duration) params.set('duration', Math.round(duration));
    try {
      const exact = lyricText(await getJson(base + '/get?' + params, true));
      if (exact) return exact;
    } catch (error) {
      directError = error;
    }
  }
  const search = new URLSearchParams({ q: [title, artist].filter(Boolean).join(' ') });
  const rows = await getJson(base + '/search?' + search, true);
  if (rows !== null && !Array.isArray(rows)) throw new Error('Invalid lyric search response');
  const match = bestLyrics(rows ?? [], song);
  if (!match && directError) throw directError;
  return match;
}

function year(date) {
  return Number(text(date).match(/^\d{4}/)?.[0]) || 0;
}

function lrclibCandidate(row) {
  return {
    source: 'lrclib',
    title: text(row?.trackName || row?.name),
    artist: text(row?.artistName),
    album: text(row?.albumName),
    durationSec: Math.round(number(row?.duration)),
    poster: '',
    releaseYear: 0,
  };
}

function itunesCandidate(track) {
  const art = nonEmpty(track.artworkUrl100).replace(/^http:\/\//i, 'https://')
    .replace(/100x100bb\.\w+(?=[?#]|$)/i, '600x600bb.jpg');
  return {
    source: 'itunes', title: text(track.trackName), artist: text(track.artistName), album: text(track.collectionName),
    durationSec: Math.round(number(track.trackTimeMillis) / 1000), poster: httpsOnly(art), releaseYear: year(track.releaseDate),
  };
}

function musicbrainzCandidate(row, coverArtBase) {
  const credits = Array.isArray(row['artist-credit']) ? row['artist-credit'] : [];
  const artist = credits.map((credit, index) => {
    const name = text(credit?.name) || text(credit?.artist?.name) || text(credit);
    return name + (index === credits.length - 1 ? '' : credit?.joinphrase || ' & ');
  }).join('');
  const release = row.releases?.[0];
  const id = identifier(release?.id);
  return {
    source: 'musicbrainz', title: text(row.title), artist: text(artist), album: text(release?.title),
    durationSec: number(row.length) / 1000, releaseYear: year(release?.date || row['first-release-date']),
    poster: id ? coverArtBase + '/release/' + encodeURIComponent(id) + '/front-500' : '',
  };
}

function scoreCandidate(song, candidate) {
  const title = similarity(song.title, candidate.title);
  const artist = similarity(song.artist, candidate.artist);
  let score = [0, 32, 50][title] + [0, 12, 24][artist] + [0, 5, 9][similarity(song.album, candidate.album)];
  if (song.duration && candidate.durationSec) {
    const delta = Math.abs(song.duration - candidate.durationSec);
    score += delta <= 5 ? 30 : delta <= 12 ? 8 : -28;
  }
  if (song.artist && candidate.artist && !artist) score -= 24;
  return Math.max(0, Math.min(100, score));
}

// An exact title needs corroboration from the artist or a close duration.
export function canAutoApply(candidate) {
  return Boolean(candidate?.title && candidate.score >= 70);
}

function rankedCandidates(song, candidates) {
  const unique = new Map();
  for (const item of candidates) {
    if (!item.title) continue;
    const key = JSON.stringify([item.title, item.artist, item.album].map(normalized));
    item.score = scoreCandidate(song, item);
    const other = unique.get(key);
    if (!other || item.score > other.score || (item.score === other.score && !other.poster && item.poster)) {
      unique.set(key, item);
    }
  }
  return [...unique.values()].sort((a, b) => b.score - a.score).slice(0, 8);
}

export function createDiscover(options = {}) {
  const bases = upstreams(options);
  const cached = createCache();
  let nextRecordingSearch = 0;

  function searchAudius({ q, genre, limit } = {}) {
    const query = text(q);
    const params = new URLSearchParams();
    if (query) params.set('query', query);
    params.set('app_name', 'AL1S_CINEMA');
    if (!query && text(genre)) params.set('genre', text(genre));
    const url = bases.audiusBase + '/tracks/' + (query ? 'search' : 'trending') + '?' + params;
    const count = Math.min(40, Math.floor(number(limit)) || 20);
    return cached([url, count].join(':'), async () => {
      const data = await getJson(url);
      return collect(data?.data, track => audiusItem(track, bases.audiusBase), count);
    }).catch(() => ({ items: [], degraded: true }));
  }

  function searchRadio({ q, tag, country, limit } = {}) {
    const count = Math.min(40, Math.floor(number(limit)) || 24);
    const params = new URLSearchParams({ hidebroken: true, order: 'clickcount', reverse: true, limit: count * 2 });
    if (text(q)) params.set('name', text(q));
    if (text(tag)) params.set('tag', text(tag));
    if (text(country)) params.set('countrycode', text(country));
    const route = '/json/stations/search?' + params;
    return cached(route, async () => {
      for (const base of bases.radioBases) {
        try {
          return collect(await getJson(base + route), radioItem, count);
        } catch {
          // Continue to the next mirror on timeout, HTTP error or invalid payload.
        }
      }
      throw new Error('No radio mirrors available');
    }).catch(() => ({ items: [], degraded: true }));
  }

  async function lookupLyrics(input = {}) {
    const song = songQuery(input);
    if (!song.title && !song.artist) return null;
    return cached('lyrics:' + JSON.stringify(song), () => fetchLyrics(bases.lrclibBase, song)).catch(() => null);
  }

  async function recordings(term) {
    // Respect the public MusicBrainz limit. Bound the wait under concurrent load.
    if (new URL(bases.musicbrainzBase).hostname === 'musicbrainz.org') {
      const now = Date.now();
      const wait = Math.max(0, nextRecordingSearch - now);
      if (wait > 8000) throw new Error('MusicBrainz queue full');
      nextRecordingSearch = now + wait + 1000;
      if (wait) await delay(wait);
    }
    const params = new URLSearchParams({ query: term, fmt: 'json', limit: 6 });
    const data = await getJson(bases.musicbrainzBase + '/recording/?' + params);
    return data.recordings.slice(0, 6).filter(Boolean).map(row => musicbrainzCandidate(row, bases.coverArtBase));
  }

  async function itunes(term) {
    const params = new URLSearchParams({ term, entity: 'song', limit: 8, country: 'cn' });
    const data = await getJson(bases.itunesBase + '/search?' + params);
    return data.results.slice(0, 8).filter(Boolean).map(itunesCandidate);
  }

  async function lrclibMeta(term) {
    const params = new URLSearchParams({ q: term });
    const rows = await getJson(bases.lrclibBase + '/search?' + params, true);
    return (Array.isArray(rows) ? rows : []).slice(0, 12).filter(Boolean).map(lrclibCandidate);
  }

  async function lookupMetadata(input = {}) {
    const song = songQuery(input);
    const term = [song.title, song.artist, song.album].filter(Boolean).join(' ');
    if (!term) return [];
    return cached('metadata:' + JSON.stringify(song), async () => {
      const results = await Promise.allSettled([itunes(term), recordings(term)]);
      let candidates = results.flatMap(result => result.status === 'fulfilled' ? result.value : []);
      if (!candidates.length) {
        try {
          candidates = await lrclibMeta(term);
        } catch {
          if (results.some(result => result.status === 'rejected')) throw new Error('Metadata sources unavailable');
        }
      }
      if (!candidates.length && results.some(result => result.status === 'rejected')) {
        throw new Error('Metadata sources unavailable');
      }
      return rankedCandidates(song, candidates);
    }).catch(() => []);
  }

  return { searchAudius, searchRadio, lookupLyrics, lookupMetadata };
}
