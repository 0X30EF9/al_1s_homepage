import { api, encode, mediaItem, mediaUrl, request } from './mediaClient';
import { fallbackItems } from '../data/fallback';

export { fallbackItems, mediaUrl };
// Keep write endpoints in the on-demand upload center chunk.
export {
  createSessionItem, verifyAdmin, saveStream, importFromUrl, updateItem, deleteItem,
  saveLyrics, fetchConnectors, saveConnector, deleteConnector, testConnector,
  browseConnector, importFromConnector, uploadFileChunked,
  lookupMetadata, enrichItem, enrichLibrary,
} from './hubApi';

export async function fetchLibrary(signal) {
  try {
    const data = await request('/library', { signal, timeout: 6000 });
    const entries = Array.isArray(data) ? data : data?.items;
    if (!Array.isArray(entries)) throw new Error('曲库格式无效');
    const items = entries.map(entry => mediaItem(entry)).filter(item => item?.streamUrl);
    if (entries.length && !items.length) throw new Error('曲库缺少可用媒体地址');
    const names = Array.isArray(data.categories)
      ? data.categories.map(category => category?.name ?? category)
      : [];
    const categories = [...new Set([...names, ...items.map(item => item.category)])]
      .filter(name => typeof name === 'string' && name.trim());
    return { items, categories, offline: false };
  } catch (error) {
    if (signal?.aborted) throw error;
    return { items: fallbackItems, categories: [], offline: true };
  }
}

export async function fetchSystemStatus(signal) {
  try {
    const data = await request('/system/status', { signal, timeout: 6000 });
    if (!data) return null;
    const jobInfo = data.transcode ?? data.transcoding ?? data.activeTranscodes ?? data.activeJobs ?? data.jobs;
    const count = jobInfo && typeof jobInfo === 'object' && !Array.isArray(jobInfo)
      ? (Number(jobInfo.active) || 0) + (Number(jobInfo.queued) || 0)
      : Array.isArray(jobInfo)
        ? jobInfo.filter(job => !/^(done|completed|ready|failed|cancelled)$/i.test(job.status || job.state)).length
        : Number(jobInfo) || 0;
    return { ...data, transcoding: count };
  } catch (error) {
    if (signal?.aborted) throw error;
    return null;
  }
}

export async function fetchLyrics(item, signal) {
  const { title = '', artist = '', album = '', duration = 0 } = item;
  let path;
  if (item.lyricsUrl || item.source === 'vault' || item.source === 'stream' || item.source === 'remote') {
    path = encode(item.id);
  } else {
    if (item.demo || item.kind !== 'audio' ||
      (item.lyrics && item.source !== 'discover' && item.source !== 'session')) return item.lyrics || '';
    path = 'search?' + new URLSearchParams({ title, artist, album, duration });
  }
  try {
    const data = await request(`${api}/lyrics/${path}`, { signal, lyrics: true });
    return typeof data === 'string' ? data : data?.syncedLyrics || data?.lyrics || data?.lrc || data?.plainLyrics || '';
  } catch (error) {
    if (error.status === 404) return '';
    throw error;
  }
}
