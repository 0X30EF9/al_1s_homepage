import { spawn } from 'node:child_process';
import { lstat, mkdir, mkdtemp, rename, rm, statfs, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { checkedDir, nonEmpty } from './media-utils.mjs';

export const PROBE_VERSION = 2;

const tiers = [
  { width: 640, height: 360, video: 420, audio: 48 },
  { width: 854, height: 480, video: 850, audio: 64 },
  { width: 1280, height: 720, video: 1800, audio: 96 },
];
const diskReserve = 512 * 1024 ** 2;
const inputOptions = [
  '-v', 'error', '-threads', '1', '-max_alloc', String(128 * 1024 ** 2), '-protocol_whitelist', 'file',
  // Never treat a renamed playlist as instructions to load other files or URLs.
  '-format_whitelist', 'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,mp3,flac,wav,ogg,aac',
];

async function checkSpace(dir, expected = 0) {
  const { bavail, bsize } = await statfs(dir);
  if (bavail * bsize < diskReserve + expected) throw new Error('Insufficient media cache space');
}

function run(binary, args, { signal, output, timeout = 12 * 60 * 60 * 1000, cwd }) {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const linux = process.platform === 'linux';
    const child = spawn(linux ? '/usr/bin/nice' : binary, linux ? ['-n', '15', binary, ...args] : args, {
      cwd, windowsHide: true, stdio: ['ignore', output ? 'pipe' : 'ignore', 'ignore'],
      signal, timeout, killSignal: 'SIGKILL',
    });
    let failure;
    function stop(error) {
      failure = error;
      child.kill('SIGKILL');
    }
    // Also guard against unknown durations and simultaneous uploads filling the disk.
    const monitor = cwd && setInterval(() => checkSpace(cwd).catch(stop), 15000);
    monitor?.unref();
    child.once('error', error => { failure = error; });
    child.stdout?.on('error', stop);
    child.stdout?.on('data', chunk => {
      try { output(chunk); } catch (error) { stop(error); }
    });
    // Wait for pipes to close before publishing results or launching the next process.
    child.once('close', code => {
      clearInterval(monitor);
      if (failure) reject(failure);
      else if (code !== 0) reject(new Error('Media process exited with code ' + code));
      else resolve();
    });
  });
}

export function repairMojibake(text) {
  if (!/[\x80-\xff]/.test(text) || /[^\x00-\xff]/.test(text)) return text;
  try {
    const decoded = new TextDecoder('gb18030', { fatal: true }).decode(Buffer.from(text, 'latin1'));
    if (!/\p{Script=Han}/u.test(decoded) || decoded.includes('\ufffd')) return text;
    // An isolated accent in a Latin word (e.g. Björk) can also form a valid
    // double-byte character with the following ASCII letter.
    if (/(?:[a-z][\xc0-\xff][a-z]|[\xc0-\xff][a-z]{2})/i.test(text) && !/[\x80-\xff]{2}/.test(text)) return text;
    return decoded;
  } catch {
    // Malformed bytes or a Node build without the GB18030 ICU data.
    return text;
  }
}

export function extractTags(streamTags, formatTags) {
  const tags = new Map();
  // A nonblank format tag wins a tie, but canonical names beat aliases
  // regardless of whether they came from the stream or the container.
  for (const source of [streamTags, formatTags]) {
    for (const [key, value] of Object.entries(source ?? {})) {
      const name = key.trim().toLowerCase().replace(/[ -]+/g, '_');
      const text = nonEmpty(value);
      if (!text || (name === 'track' && /^\d+(?:\s*(?:\/|of|\.)\s*\d+)?$/i.test(text))) continue;
      tags.set(name, value);
    }
  }
  function first(...keys) {
    for (const key of keys) {
      if (!tags.has(key)) continue;
      return repairMojibake(tags.get(key)).trim().slice(0, 512);
    }
    return '';
  }
  return {
    title: first('title', 'tit2', 'track'),
    artist: first('artist', 'tpe1', 'album_artist', 'albumartist', 'tpe2', 'performer', 'author', 'composer'),
    album: first('album', 'talb', 'album_title'),
  };
}

function parseProbeOutput(bytes) {
  const text = bytes.toString('utf8');
  if (!text.includes('\ufffd')) return JSON.parse(text);
  // Some ID3v1 tags contain raw GBK. Preserve the bytes of each invalid
  // value for repairMojibake while still decoding valid UTF-8 in other tags.
  const utf8 = new TextDecoder('utf-8', { fatal: true });
  return JSON.parse(bytes.toString('latin1'), (_, value) => {
    if (typeof value !== 'string' || !/[\x80-\xff]/.test(value) || /[^\x00-\xff]/.test(value)) return value;
    try {
      return utf8.decode(Buffer.from(value, 'latin1'));
    } catch {
      return value;
    }
  });
}

// Retain only the stream indexes needed by the encoder, never arbitrary raw tags.
export async function probeMetadata(file, kind, {
  ffprobePath = process.env.FFPROBE_PATH || 'ffprobe', signal = new AbortController().signal, timeout = 5000,
} = {}) {
  const chunks = [];
  let bytes = 0;
  await run(ffprobePath, [
    ...inputOptions, '-show_entries',
    'stream=index,codec_type,codec_name,width,height,sample_rate,bit_rate,duration:' +
    'stream_disposition=attached_pic:format=duration,bit_rate:stream_tags:format_tags',
    // Keep invalid UTF-8 intact instead of substituting replacement characters.
    '-of', 'json=string_validation=ignore', file,
  ], {
    signal, timeout,
    output(chunk) {
      bytes += chunk.length;
      if (bytes > 1024 ** 2) throw new Error('Excessive probe metadata');
      chunks.push(chunk);
    },
  });
  const { format = {}, streams = [] } = parseProbeOutput(Buffer.concat(chunks));
  const audio = streams.find(s => s.codec_type === 'audio');
  const video = streams.find(s => s.codec_type === 'video' && !s.disposition?.attached_pic);
  const art = streams.find(s => s.codec_type === 'video' && s.disposition?.attached_pic);
  const main = kind === 'audio' ? audio : video;
  if (!main) throw new Error('Missing primary media stream');
  const index = stream => stream && { index: stream.index };
  return {
    ...extractTags(main.tags, format.tags), probeVersion: PROBE_VERSION,
    codec: main.codec_name, duration: Number(format.duration) || Number(main.duration) || 0,
    width: main.width || 0, height: main.height || 0, sampleRate: Number(audio?.sample_rate) || 0,
    bitrateKbps: Math.round((Number(format.bit_rate) || Number(main.bit_rate) || 0) / 1000),
    streams: { audio: index(audio), video: index(video), art: index(art) },
  };
}

// Fold adjacent peaks whenever the buffer fills. This keeps memory constant even
// for long recordings and uses actual decoded sample counts instead of tag duration.
function createWaveform() {
  const peaks = new Uint16Array(96 * 64);
  let samples = 0;
  let stride = 1;
  let trailing;
  function consume(chunk) {
    if (trailing) chunk = Buffer.concat([trailing, chunk]);
    trailing = chunk.length % 2 ? chunk.subarray(-1) : null;
    for (let offset = 0; offset + 1 < chunk.length; offset += 2) {
      if (samples === peaks.length * stride) {
        for (let i = 0; i < peaks.length / 2; i++) peaks[i] = Math.max(peaks[2 * i], peaks[2 * i + 1]);
        peaks.fill(0, peaks.length / 2);
        stride *= 2;
      }
      const i = Math.floor(samples++ / stride);
      peaks[i] = Math.max(peaks[i], Math.abs(chunk.readInt16LE(offset)));
    }
  }
  function finish() {
    if (!samples) throw new Error('No audio samples');
    const bars = Array(96).fill(0);
    for (let i = 0; i * stride < samples; i++) {
      const bar = Math.floor(96 * i * stride / samples);
      bars[bar] = Math.max(bars[bar], peaks[i]);
    }
    const max = Math.max(1, ...bars);
    return bars.map(value => Number(Math.max(0.06, value / max).toFixed(3)));
  }
  return { consume, finish };
}

async function encodeAudio(encode, audio) {
  const waveform = createWaveform();
  const map = ['-map', '0:' + audio.index, '-vn', '-threads', '1'];
  // A single decode feeds both AAC encoders and the mono waveform pipe.
  const outputs = [96, 192].flatMap(rate => [
    ...map, '-map_metadata', '-1', '-c:a', 'aac', '-ac', '2', '-b:a', rate + 'k',
    '-movflags', '+faststart', rate + 'k.m4a',
  ]);
  await encode([...outputs, ...map, '-ac', '1', '-ar', '4000', '-f', 's16le', 'pipe:1'], waveform.consume);
  return waveform.finish();
}

async function encodeVideo(encode, dir, video, audio, renditions) {
  const master = ['#EXTM3U', '#EXT-X-VERSION:6', '#EXT-X-INDEPENDENT-SEGMENTS'];
  // Sequential passes cap decoder/encoder memory. At 24 fps a 48-frame GOP
  // divides each four-second segment exactly, including for variable-rate inputs.
  for (const tier of renditions) {
    const { width, height } = tier;
    const label = height + 'p';
    const kbps = tier.video + (audio ? tier.audio : 0);
    const audioArgs = audio ? [
      '-map', '0:' + audio.index, '-c:a', 'aac', '-ac', '2', '-ar', '48000', '-b:a', tier.audio + 'k',
    ] : ['-an'];
    await encode([
      '-map', '0:' + video.index, ...audioArgs, '-map_metadata', '-1',
      '-vf', 'fps=24,scale=' + width + ':' + height + ':force_original_aspect_ratio=decrease,' +
        'pad=' + width + ':' + height + ':(ow-iw)/2:(oh-ih)/2,setsar=1',
      '-c:v', 'libx264', '-threads', '1', '-preset', 'veryfast', '-profile:v', 'main', '-pix_fmt', 'yuv420p',
      '-b:v', tier.video + 'k', '-maxrate', tier.video + 'k', '-bufsize', (tier.video * 2) + 'k',
      '-g', '48', '-sc_threshold', '0', '-f', 'hls', '-hls_time', '4', '-hls_playlist_type', 'vod',
      '-hls_flags', 'independent_segments', '-hls_segment_filename', label + '-%05d.ts', label + '.m3u8',
    ]);
    master.push('#EXT-X-STREAM-INF:BANDWIDTH=' + kbps * 1150 + ',AVERAGE-BANDWIDTH=' + kbps * 1000 +
      ',RESOLUTION=' + width + 'x' + height, label + '.m3u8');
  }
  await writeFile(path.join(dir, 'master.m3u8'), master.join('\n') + '\n');
}

async function thumbnail(encode, stream, audioOnly, duration, dir, target) {
  if (!stream) return false;
  try {
    const seek = audioOnly ? [] : ['-ss', String(Math.min(3, duration * 0.2))];
    const scale = audioOnly ? '512:512:force_original_aspect_ratio=decrease' : '640:-2';
    await encode([
      '-map', '0:' + stream.index, '-frames:v', '1', '-an', '-vf', 'scale=' + scale,
      '-c:v', 'libwebp', '-threads', '1', '-quality', audioOnly ? '78' : '76', 'cover.webp',
    ], undefined, seek);
    await rename(path.join(dir, 'cover.webp'), target);
    return true;
  } catch {
    return false; // Artwork failures must not prevent playback.
  }
}

async function transcode(job, result, config, signal) {
  const { cacheDir, ffmpegPath, ffprobePath } = config;
  const { file, kind, hash } = job;
  if (!/^[0-9a-f]{32}$/.test(hash) || !(await lstat(file)).isFile()) throw new Error('Invalid media input');
  const { streams, ...fields } = job.prepared ?? await probeMetadata(file, kind, {
    ffprobePath, signal, timeout: 60000,
  });
  const { audio, video, art } = streams;
  Object.assign(result, fields);
  const audioOnly = kind === 'audio';
  const renditions = tiers.filter(tier => tier.height < 720 || fields.height >= 600);
  const kbps = audioOnly ? 288 : renditions.reduce((sum, t) => sum + t.video + t.audio, 0);
  await checkSpace(cacheDir, kbps * 1000 / 8 * fields.duration * 1.25);

  const root = await checkedDir(cacheDir, audioOnly ? 'audio' : 'hls');
  const thumbs = await checkedDir(cacheDir, 'thumbs');
  const dir = await mkdtemp(path.join(root, '.work-'));
  const encode = (outputArgs, output, seek = []) => run(ffmpegPath, [
    '-nostdin', '-filter_threads', '1', ...inputOptions,
    // Limit reference-frame memory on video decoders, without limiting album art or audio probes.
    ...(audioOnly ? [] : ['-max_pixels', String(4096 * 4096)]),
    ...seek, '-i', file, ...outputArgs,
  ], { signal, cwd: dir, output });
  try {
    result.hasThumb = await thumbnail(encode, audioOnly ? art : video, audioOnly, fields.duration,
      dir, path.join(thumbs, hash + '.webp'));
    if (audioOnly) result.waveform = await encodeAudio(encode, audio);
    else await encodeVideo(encode, dir, video, audio, renditions);
    signal.throwIfAborted();
    const target = path.join(root, hash);
    try {
      await rename(dir, target);
    } catch (error) {
      // A previous crash between the cache and catalog commits can leave an orphan.
      if (!['ENOTEMPTY', 'EEXIST', 'EPERM'].includes(error.code)) throw error;
      await checkedDir(root, hash);
      await rm(target, { recursive: true });
      await rename(dir, target);
    }
    result.hasAudio = audioOnly;
    result.hasHls = !audioOnly;
    result.transcodeStatus = 'ready';
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export function createTranscoder({ cacheDir, ffmpegPath = 'ffmpeg', ffprobePath = 'ffprobe', onResult }) {
  const config = { cacheDir: path.resolve(cacheDir), ffmpegPath, ffprobePath };
  const startup = new AbortController();
  let available = false;
  let canProbe = false;
  let closed = false;
  const ready = (async () => {
    if (!ffprobePath) return false;
    try {
      // Metadata still works on a probe-only host.
      const check = { signal: startup.signal, timeout: 5000, output: () => {} };
      await run(ffprobePath, ['-version'], check);
      canProbe = true;
      if (!ffmpegPath) return false;
      await run(ffmpegPath, ['-version'], check);
      await Promise.all(['audio', 'hls', 'thumbs'].map(name =>
        mkdir(path.join(config.cacheDir, name), { recursive: true })));
      available = !closed;
      return available;
    } catch {
      return false;
    }
  })();

  // Serialize short upload probes separately from long-running encodes. No
  // catalog lock is held here. A failed quick probe can retry in the worker.
  let probing = Promise.resolve();
  function probeUpload(file, kind) {
    const task = probing.then(async () => {
      await ready;
      if (!canProbe || closed) return null;
      return probeMetadata(file, kind, { ffprobePath, signal: startup.signal });
    }).catch(() => null);
    probing = task;
    return task;
  }

  const music = new Map();
  const videos = new Map();
  const failedRefreshes = new Set();
  let active;
  let worker;
  let completed = 0;
  let failed = 0;

  async function drain() {
    while (!closed && (music.size || videos.size)) {
      const queue = music.size ? music : videos;
      const job = queue.values().next().value;
      queue.delete(job.filename);
      const controller = new AbortController();
      active = { job, controller };
      const result = job.refresh ? { ...job.refresh } : {
        transcodeStatus: 'failed', hasAudio: false, hasHls: false, hasThumb: false,
      };
      try {
        try {
          if (job.refresh) {
            // Upgrade old metadata in place without touching playable renditions.
            if (!(await lstat(job.file)).isFile()) throw new Error('Invalid media input');
            const { streams, ...fields } = await probeMetadata(job.file, job.kind, {
              ffprobePath, signal: controller.signal, timeout: 60000,
            });
            Object.assign(result, fields);
          } else {
            await transcode(job, result, config, controller.signal);
          }
        } catch (error) {
          if (controller.signal.aborted) continue;
          console.warn('Media processing failed:', error.message);
          if (job.refresh) {
            // Keep the old version usable. Retry after restart, not on every poll.
            failedRefreshes.add(job.hash);
            continue;
          }
        }
        if (controller.signal.aborted) continue;
        result.probeVersion = PROBE_VERSION;
        await onResult(job, result);
        if (job.refresh) continue;
        if (result.transcodeStatus === 'ready') completed++;
        else failed++;
      } catch (error) {
        failed++;
        console.error('Media catalog callback failed:', error.message);
      } finally {
        active = undefined;
      }
    }
    worker = undefined;
  }

  function cancel(filename) {
    music.delete(filename);
    videos.delete(filename);
    if (active?.job.filename === filename) active.controller.abort();
  }

  function enqueue(job) {
    if (closed || (job.refresh ? !canProbe || failedRefreshes.has(job.hash) : !available)) return 'skipped';
    if (active?.job.filename === job.filename && !active.controller.signal.aborted &&
        active.job.hash === job.hash) return 'processing';
    const queue = job.kind === 'audio' ? music : videos;
    if (queue.get(job.filename)?.hash === job.hash) return 'queued';
    cancel(job.filename);
    queue.set(job.filename, job);
    worker ??= Promise.resolve().then(drain);
    return 'queued';
  }

  async function close() {
    closed = true;
    startup.abort();
    music.clear();
    videos.clear();
    active?.controller.abort();
    await Promise.all([ready, probing, worker]);
  }

  return {
    ready, get available() { return available; }, probeUpload, enqueue, cancel, close,
    stats: () => ({ active: active ? 1 : 0, queued: music.size + videos.size, completed, failed }),
  };
}
