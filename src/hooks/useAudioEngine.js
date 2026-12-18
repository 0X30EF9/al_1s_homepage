import { useEffect, useMemo, useRef, useState } from 'react';
import { hlsConfig } from '../utils/media';
import { audioOptions } from '../utils/quality';
import useAudioGraph from './useAudioGraph';

const hlsMime = 'application/vnd.apple.mpegurl';

export default function useAudioEngine(audioRef, item, playRequest) {
  const session = useRef(null);
  const [preference, setQuality] = useState('192');
  const [nativeUrl, setNativeUrl] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const options = useMemo(() => audioOptions(item), [item]);
  const selected = options.find(option => option.id === preference)
    || options.find(option => option.id === '192') || options[0];
  const url = selected?.url;
  const id = item?.id;
  const demo = !!item?.demo;
  const isHls = /\.m3u8(?:[?#]|$)/i.test(url) || selected?.codec === 'HLS'
    || (selected?.id === 'original' && item.format === 'hls');
  // A MediaElementSource permanently routes its element through Web Audio.
  // Remount just the <audio> for a restricted origin so it remains audible.
  const plain = !!url && nativeUrl === url;
  const elementKey = plain ? 'native' : 'graph';
  const { activate, ...graph } = useAudioGraph(audioRef, !plain);

  useEffect(() => {
    const audio = audioRef.current;
    const previous = session.current;
    const changed = !previous || previous.id !== id || previous.playRequest !== playRequest;
    setError('');
    setLoading(false);
    if (!url || !audio) {
      session.current = null;
      return;
    }

    const controller = new AbortController();
    const { signal } = controller;
    const state = {
      id, playRequest, play, pause, seek,
      wanted: changed ? playRequest > 0 : previous.wanted,
      position: changed ? 0 : previous.position,
    };
    session.current = state;
    let attached = false;
    let preparing = false;
    let failed = false;
    let objectUrl;
    let hls;

    if (previous?.settings) Object.assign(audio, previous.settings);
    if (plain) audio.removeAttribute('crossorigin');
    else audio.crossOrigin = 'anonymous';

    function seek(seconds) {
      if (!Number.isFinite(seconds)) return;
      const limit = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : Infinity;
      state.position = Math.max(0, Math.min(limit, seconds));
      // With preload=none this is just a pending seek. Reapply after metadata
      // even on engines which silently discard seeks on an empty element.
      try { audio.currentTime = state.position; } catch { /* Wait for metadata. */ }
    }

    function fail(message) {
      if (signal.aborted || failed) return;
      failed = true;
      state.wanted = false;
      audio.pause();
      hls?.stopLoad();
      setLoading(false);
      setError(message);
    }

    function mediaError(code) {
      if (!code || signal.aborted || failed) return;
      // Some browsers reject play() before dispatching the corresponding
      // MediaError. Retry remote URLs only once, without the anonymous fetch.
      if (!plain && !demo && !hls && [2, 4].includes(code) &&
          (item.source === 'stream' || item.source === 'discover' ||
            new URL(url, window.location.href).origin !== window.location.origin)) {
        failed = true;
        setNativeUrl(url);
        return;
      }
      fail('音频加载失败');
    }

    function start() {
      if (!state.wanted || signal.aborted || failed) return;
      audio.play().catch(reason => {
        if (signal.aborted || failed || reason.name === 'AbortError') return;
        if (audio.error || reason.name === 'NotSupportedError') return mediaError(audio.error?.code || 4);
        if (reason.name === 'NotAllowedError') {
          state.wanted = false;
          setLoading(false);
          setError('请点按播放');
        } else fail('无法播放');
      });
    }

    async function prepare() {
      preparing = true;
      try {
        if (demo) {
          const { renderDemo } = await import('../data/renderDemo');
          if (signal.aborted) return;
          const blob = await renderDemo(item, signal);
          if (signal.aborted) return;
          objectUrl = URL.createObjectURL(blob);
        } else if (isHls && !plain) {
          const { default: Hls } = await import('hls.js');
          if (signal.aborted || !state.wanted) return;
          if (Hls.isSupported()) {
            hls = new Hls(hlsConfig);
            hls.on(Hls.Events.MEDIA_ATTACHED, () => { attached = true; start(); });
            hls.on(Hls.Events.ERROR, (_, data) => {
              if (data.fatal) fail('音频连接失败');
            });
            hls.loadSource(url);
            hls.attachMedia(audio);
            return;
          }
          if (!audio.canPlayType(hlsMime)) return fail('不支持 HLS 音频');
        }
        audio.src = objectUrl || url;
        attached = true;
        start();
      } catch {
        fail('无法加载音频');
      } finally {
        preparing = false;
      }
    }

    function play() {
      state.wanted = true;
      activate();
      if (failed) return setAttempt(value => value + 1);
      setError('');
      if (audio.paused) setLoading(true);
      if (attached) start();
      else if (!preparing && !hls) prepare();
    }

    function pause() {
      state.wanted = false;
      audio.pause();
      setLoading(false);
    }

    const ready = () => setLoading(false);
    const handlers = {
      loadedmetadata() { if (state.position > 0) seek(state.position); },
      waiting() { if (state.wanted) setLoading(true); },
      playing: ready,
      canplay: ready,
      pause() {
        if (attached && audio.paused && !audio.error) state.wanted = false;
        if (!state.wanted) ready();
      },
      ended() { if (audio.ended) state.wanted = false; },
      error() { mediaError(audio.error?.code); },
    };
    for (const [event, listener] of Object.entries(handlers)) {
      audio.addEventListener(event, listener, { signal });
    }
    if (state.position > 0) seek(state.position);
    if (state.wanted) play();

    return () => {
      controller.abort();
      if (audio.readyState) state.position = audio.ended ? 0 : audio.currentTime;
      state.settings = {
        volume: audio.volume, muted: audio.muted,
        defaultPlaybackRate: audio.playbackRate, playbackRate: audio.playbackRate,
      };
      audio.pause();
      hls?.destroy();
      audio.removeAttribute('src');
      audio.load();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [audioRef, id, playRequest, url, plain, demo, isHls, attempt]);

  const play = () => session.current?.play();
  const pause = () => session.current?.pause();
  return {
    ...graph, elementKey, options, quality: selected?.id, setQuality, error, loading,
    play, pause, retry: play, togglePlay: () => session.current?.wanted ? pause() : play(),
    seek: seconds => session.current?.seek(seconds),
  };
}
