import { mediaItem, mediaUrl, request } from './mediaClient';
import { fallbackItems } from '../data/fallback';

export { fallbackItems, mediaUrl };
// Keep write endpoints in the on-demand upload center chunk.
export {
  createSessionItem, verifyAdmin, saveStream, importFromUrl, updateItem, deleteItem,
  saveLyrics, fetchConnectors, saveConnector, deleteConnector, testConnector,
  browseConnector, importFromConnector, uploadFileChunked,
} from './hubApi';

export async function fetchLibrary(signal) {
  try {
    const data = await request('/library', { signal, timeout: 6000 });
    const entries = Array.isArray(data) ? data : data?.items;
    if (!Array.isArray(entries)) throw new Error('曲库格式无效');
    const items = entries.map(mediaItem).filter(item => item?.streamUrl);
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
    return {
      ...data,
      ffmpegReady: Boolean(data.ffmpegReady ?? data.ffmpegAvailable ?? data.ffmpeg?.available ??
        data.ffmpeg?.ready ?? data.ffmpeg === true),
      transcoding: count,
      bandwidthMbps: Number(data.bandwidthMbps ?? data.bandwidth?.mbps) || 3,
    };
  } catch (error) {
    if (signal?.aborted) throw error;
    return null;
  }
}

export async function fetchLyrics(item, signal) {
  if (typeof item.lyrics === 'string' && item.lyrics) return item.lyrics;
  if (!item.lyricsUrl) return '';
  const data = await request(mediaUrl(item.lyricsUrl), { signal, lyrics: true });
  return typeof data === 'string' ? data : data?.lyrics ?? data?.lrc ?? '';
}
