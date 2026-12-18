import { setTimeout as delay } from 'node:timers/promises';
import { canonicalCjk, toSimplified, toTraditional } from './cjk-variants.mjs';
import { extension, LYRICS_LIMIT, mimeTypes, nonEmpty, parseMediaName, parseMediaTitle } from './media-utils.mjs';

const defaults = {
  audiusBase: 'https://api.audius.co/v1',
  deezerBase: 'https://api.deezer.com',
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
    duration: number(track.duration), live: false, preview: false, hasLyrics: false, lyricsUrl: '',
    variants: [{ id: 'original', label: '标准', url: streamUrl, mimeType: 'audio/mpeg', bitrateKbps: 320 }],
  };
}

function previewItem(fields, bitrateKbps) {
  return {
    ...fields, source: 'discover', kind: 'audio', subtitle: '', duration: 30,
    live: false, preview: true, hasLyrics: false, lyricsUrl: '',
    variants: [{
      id: 'original', label: '试听', url: fields.streamUrl, mimeType: fields.mimeType, bitrateKbps,
    }],
  };
}

function deezerItem(track) {
  const id = identifier(track?.id);
  const streamUrl = httpsOnly(track?.preview);
  if (!id || !streamUrl) return null;
  return previewItem({
    id: 'deezer:' + id, provider: 'deezer', format: 'mp3', mimeType: 'audio/mpeg',
    title: text(track.title), artist: text(track.artist?.name), album: text(track.album?.title),
    category: '流行', streamUrl,
    poster: httpsOnly(track.album?.cover_big) || httpsOnly(track.album?.cover_medium),
  }, 128);
}

function itunesArtwork(url) {
  return httpsOnly(nonEmpty(url).replace(/^http:\/\//i, 'https://')
    .replace(/100x100bb\.\w+(?=[?#]|$)/i, '600x600bb.jpg'));
}

function itunesTrackItem(track) {
  const id = identifier(track?.trackId);
  const streamUrl = httpsOnly(track?.previewUrl);
  if (!id || !streamUrl) return null;
  return previewItem({
    id: 'itunes:' + id, provider: 'itunes', format: 'm4a', mimeType: 'audio/mp4',
    title: text(track.trackName), artist: text(track.artistName), album: text(track.collectionName),
    category: text(track.primaryGenreName) || '流行', streamUrl, poster: itunesArtwork(track.artworkUrl100),
  }, 256);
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
  const stem = mimeTypes.has(extension(raw)) ? raw.slice(0, raw.lastIndexOf('.')).trim() : raw;
  const parsed = stem ? parseMediaTitle(stem) : file;
  return {
    title: parsed.title || file.title,
    artist: text(input.artist) || parsed.artist || file.artist,
    album: text(input.album) || parsed.album || file.album,
    duration: number(input.duration),
  };
}

function compact(value) {
  return value.toLowerCase().replace(/[\p{P}\s]/gu, '');
}

function normalized(value) {
  return compact(canonicalCjk(text(value)));
}

function originalScript(value) {
  return compact(text(value).normalize('NFKC'));
}

function exactScriptMatch(a, b) {
  return originalScript(a) === originalScript(b);
}

// Audius trending accepts its own genre names. The pop catalogs use text search.
const audiusGenres = new Map([
  'Electronic', 'Rock', 'Metal', 'Alternative', 'Hip-Hop/Rap', 'Experimental', 'Punk', 'Folk',
  'Pop', 'Ambient', 'Soundtrack', 'World', 'Jazz', 'Acoustic', 'Funk', 'R&B/Soul', 'Devotional',
  'Classical', 'Reggae', 'Country', 'Blues', 'Kids', 'Latin', 'Lo-Fi', 'Hyperpop', 'Dancehall',
  'Podcasts', 'Spoken Word', 'Comedy', 'Audiobooks',
  'Techno', 'Trap', 'House', 'Tech House', 'Deep House', 'Disco', 'Electro', 'Jungle',
  'Progressive House', 'Hardstyle', 'Glitch Hop', 'Trance', 'Future Bass', 'Future House',
  'Tropical House', 'Downtempo', 'Drum & Bass', 'Dubstep', 'Jersey Club', 'Vaporwave', 'Moombahton',
].map(genre => [normalized(genre), genre]));
const genreAliases = new Map([
  ['hiphop', 'Hip-Hop/Rap'], ['rap', 'Hip-Hop/Rap'], ['rb', 'R&B/Soul'],
  ['流行', 'Pop'], ['摇滚', 'Rock'], ['爵士', 'Jazz'], ['古典', 'Classical'], ['电子', 'Electronic'],
]);

function genreSearch(genre) {
  const key = normalized(genre);
  if (!key || key === '热门' || key === 'all') return null;
  if (['华语', '华语流行', 'mandopop'].includes(key)) {
    return { deezer: 'Mandopop', itunes: '华语流行' };
  }
  const audius = audiusGenres.get(key) || genreAliases.get(key);
  return { audius, deezer: audius || genre, itunes: audius || genre };
}

function trackRelevance(item, title, artist, { key, terms, script }) {
  if (!key) return 0;
  // A search such as "周杰伦 晴天" can span several fields in either order.
  if (title && artist && (title + artist === key || artist + title === key)) {
    const name = originalScript(item.title);
    const credit = originalScript(item.artist);
    return 110 + (name + credit === script || credit + name === script ? 4 : 0);
  }
  if (title === key) return 100 + (originalScript(item.title) === script ? 4 : 0);
  if (artist === key) return 94 + (originalScript(item.artist) === script ? 2 : 0);
  if (title.includes(key)) return 68 + (originalScript(item.title).includes(script) ? 4 : 0);
  if (artist.includes(key)) return 62 + (originalScript(item.artist).includes(script) ? 2 : 0);
  if (terms.length > 1 && terms.every(term => title.includes(term) || artist.includes(term))) return 80;
  const album = normalized(item.album);
  if (album.includes(key)) return 46;
  const filename = normalized(item.filename);
  if (filename.includes(key)) return 34;
  if (terms.length > 1 && terms.every(term =>
    [title, artist, album, filename].some(field => field.includes(term)))) return 28;
  return 0;
}

function mergeTracks(q, localItems, feeds, limit) {
  const query = {
    script: originalScript(q), key: normalized(q), terms: canonicalCjk(q).toLowerCase().split(/[\p{P}\s]+/u).filter(Boolean),
  };
  const unique = new Map();
  function add(item, local) {
    const title = normalized(item.title);
    const artist = normalized(item.artist);
    const relevance = q ? trackRelevance(item, title, artist, query) : 0;
    if (local && !relevance) return;
    const key = title ? JSON.stringify([title, artist]) : item.id;
    // Duplicate selection is independent of the order in which providers respond.
    const priority = local ? 3 : !item.preview ? 2 : item.poster ? 1 : 0;
    const score = relevance + (item.preview ? 0 : 12);
    const other = unique.get(key);
    if (other && (other.priority > priority || (other.priority === priority && other.score >= score))) return;
    unique.set(key, { item, local, priority, score });
  }

  if (q) {
    for (const item of localItems) {
      if (item.kind === 'audio') add(item, true);
    }
  }
  // Map replacement preserves chart position when a later feed has the full song.
  const longest = Math.max(0, ...feeds.map(feed => feed.length));
  for (let index = 0; index < longest; index++) {
    for (const feed of feeds) {
      if (feed[index]) add(feed[index], false);
    }
  }
  const matches = [...unique.values()];
  if (q) matches.sort((a, b) => b.local - a.local || b.score - a.score);
  return matches.slice(0, limit).map(({ local, item }) => local ? { ...item, preview: false } : item);
}

function similarity(a, b) {
  const x = normalized(a);
  const y = normalized(b);
  if (!x || !y) return 0;
  if (x === y) return 2;
  return x.includes(y) || y.includes(x) ? 1 : 0;
}

function fieldScore(song, candidate) {
  const title = similarity(song.title, candidate.title);
  const artist = similarity(song.artist, candidate.artist);
  const album = similarity(song.album, candidate.album);
  let score = [0, 32, 50][title] + [0, 12, 24][artist] + [0, 5, 9][album];
  if (title === 2 && exactScriptMatch(song.title, candidate.title)) score += 4;
  if (artist === 2 && exactScriptMatch(song.artist, candidate.artist)) score += 2;
  if (song.artist && candidate.artist && !artist) score -= 24;
  return { score, titleMatch: title !== 0 };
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
    const candidate = lrclibCandidate(row);
    const fields = fieldScore(song, candidate);
    if (song.title && candidate.title && !fields.titleMatch) continue;
    let score = fields.score + (result.synced ? 25 : 0);
    if (song.duration && number(row.duration)) score += Math.abs(song.duration - row.duration) <= 12 ? 20 : -20;
    if (score > bestScore) {
      best = result;
      bestScore = score;
    }
  }
  return best;
}

async function searchLrclib(base, term) {
  const rows = await getJson(base + '/search?' + new URLSearchParams({ q: term }), true);
  if (rows !== null && !Array.isArray(rows)) throw new Error('Invalid lyric search response');
  return rows ?? [];
}

function* lyricQueries(term) {
  yield term;
  const traditional = toTraditional(term);
  if (traditional !== term) yield traditional;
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
  for (const query of lyricQueries([title, artist].filter(Boolean).join(' '))) {
    const match = bestLyrics(await searchLrclib(base, query), song);
    if (match) return match;
  }
  if (directError) throw directError;
  return null;
}

function year(date) {
  return Number(text(date).match(/^\d{4}/)?.[0]) || 0;
}

function lrclibCandidate(row) {
  return {
    source: 'lrclib',
    title: text(row?.trackName || row?.name || row?.title),
    artist: text(row?.artistName || row?.artist),
    album: text(row?.albumName || row?.album),
    durationSec: Math.round(number(row?.duration)),
    poster: '',
    releaseYear: 0,
  };
}

function itunesCandidate(track) {
  return {
    source: 'itunes', title: text(track.trackName), artist: text(track.artistName), album: text(track.collectionName),
    durationSec: Math.round(number(track.trackTimeMillis) / 1000), poster: itunesArtwork(track.artworkUrl100),
    releaseYear: year(track.releaseDate),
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
  let { score } = fieldScore(song, candidate);
  if (song.duration && candidate.durationSec) {
    const delta = Math.abs(song.duration - candidate.durationSec);
    score += delta <= 5 ? 30 : delta <= 12 ? 8 : -28;
  }
  return score;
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
    const score = scoreCandidate(song, item);
    const other = unique.get(key);
    if (!other || score > other.score || (score === other.score && !other.poster && item.poster)) {
      unique.set(key, { ...item, score });
    }
  }
  // Rank before clamping so a script preference still breaks ties above 100.
  return [...unique.values()].sort((a, b) => b.score - a.score).slice(0, 8)
    .map(item => ({ ...item, score: Math.max(0, Math.min(100, item.score)) }));
}

function luceneClause(field, value) {
  const forms = new Set([value, toTraditional(value), toSimplified(value)]);
  const terms = [...forms].map(form => {
    const escaped = form.replace(/[+\-!(){}\[\]^"~*?:\\/&|]/g, '\\$&');
    return field + ':"' + escaped + '"';
  });
  return terms.length === 1 ? terms[0] : '(' + terms.join(' OR ') + ')';
}

function recordingQuery({ title, artist, album }) {
  const clauses = [];
  if (title) clauses.push(luceneClause('recording', title));
  if (artist) clauses.push(luceneClause('artist', artist));
  if (!title && album) clauses.push(luceneClause('release', album));
  return clauses.join(' AND ');
}

export function createDiscover(options = {}) {
  const bases = upstreams(options);
  const cached = createCache();
  let nextRecordingSearch = 0;

  // Cache successful provider pages independently. A library edit or a failed
  // provider must never be hidden behind a cached aggregate response.
  function trackPage(url, limit, mapper, field = 'data') {
    return cached('tracks:' + limit + ':' + url, async () => {
      const data = await getJson(url);
      return collect(data?.[field], mapper, limit).items;
    });
  }

  function audiusTracks(query, genre, limit) {
    const params = new URLSearchParams();
    if (query) params.set('query', query);
    params.set('app_name', 'AL1S_CINEMA');
    if (!query && genre) params.set('genre', genre);
    const url = bases.audiusBase + '/tracks/' + (query ? 'search' : 'trending') + '?' + params;
    return trackPage(url, limit, track => audiusItem(track, bases.audiusBase));
  }

  function searchAudius({ q, genre, limit } = {}) {
    const count = Math.min(40, Math.floor(number(limit)) || 20);
    return audiusTracks(text(q), text(genre), count)
      .then(items => ({ items })).catch(() => ({ items: [], degraded: true }));
  }

  function deezerTracks(q, limit) {
    const route = q ? '/search?' + new URLSearchParams({ q, limit }) : '/chart/0/tracks?limit=' + limit;
    return trackPage(bases.deezerBase + route, limit, deezerItem);
  }

  function itunesUrl(term, limit) {
    return bases.itunesBase + '/search?' + new URLSearchParams({ term, entity: 'song', country: 'cn', limit });
  }

  function itunesTracks(term) {
    return trackPage(itunesUrl(term, 16), 16, itunesTrackItem, 'results');
  }

  function trackRequests(q, genre) {
    if (q) return [deezerTracks(q, 16), itunesTracks(q), audiusTracks(q, '', 12)];
    const terms = genreSearch(genre);
    if (!terms) return [deezerTracks('', 14), audiusTracks('', '', 14)];
    const requests = [deezerTracks(terms.deezer, 16), itunesTracks(terms.itunes)];
    if (terms.audius) requests.push(audiusTracks('', terms.audius, 14));
    else requests.push(audiusTracks(terms.itunes || genre, '', 14));
    return requests;
  }

  async function searchTracks({ q, genre, limit, localItems = [] } = {}) {
    const query = text(q);
    const count = Math.min(40, Math.floor(number(limit)) || 24);
    const results = await Promise.allSettled(trackRequests(query, text(genre)));
    const feeds = results.filter(result => result.status === 'fulfilled').map(result => result.value);
    const items = mergeTracks(query, localItems, feeds, count);
    return feeds.length ? { items } : { items, degraded: true };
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

  async function recordings(song) {
    // Respect the public MusicBrainz limit. Bound the wait under concurrent load.
    if (new URL(bases.musicbrainzBase).hostname === 'musicbrainz.org') {
      const now = Date.now();
      const wait = Math.max(0, nextRecordingSearch - now);
      if (wait > 8000) throw new Error('MusicBrainz queue full');
      nextRecordingSearch = now + wait + 1000;
      if (wait) await delay(wait);
    }
    const params = new URLSearchParams({ query: recordingQuery(song), fmt: 'json', limit: 6 });
    const data = await getJson(bases.musicbrainzBase + '/recording/?' + params);
    return data.recordings.slice(0, 6).filter(Boolean).map(row => musicbrainzCandidate(row, bases.coverArtBase));
  }

  async function itunes(term) {
    const data = await getJson(itunesUrl(term, 8));
    return data.results.slice(0, 8).filter(Boolean).map(itunesCandidate);
  }

  async function lrclibMeta(term) {
    const rows = await searchLrclib(bases.lrclibBase, term);
    return rows.slice(0, 12).map(lrclibCandidate).filter(row => row.title);
  }

  async function lookupMetadata(input = {}) {
    const song = songQuery(input);
    const term = [song.title, song.artist, song.album].filter(Boolean).join(' ');
    if (!term) return [];
    return cached('metadata:' + JSON.stringify(song), async () => {
      const results = await Promise.allSettled([itunes(term), recordings(song)]);
      const candidates = results.flatMap(result => result.status === 'fulfilled' ? result.value : []);
      const primary = rankedCandidates(song, candidates);
      if (primary.some(canAutoApply)) return primary;
      try {
        for (const query of lyricQueries(term)) {
          const extra = await lrclibMeta(query);
          if (extra.length) return rankedCandidates(song, [...candidates, ...extra]);
        }
      } catch (error) {
        if (!primary.length) throw error;
      }
      if (!primary.length && results.some(result => result.status === 'rejected')) {
        throw new Error('Metadata sources unavailable');
      }
      return primary;
    }).catch(() => []);
  }

  return { searchTracks, searchAudius, searchRadio, lookupLyrics, lookupMetadata };
}
