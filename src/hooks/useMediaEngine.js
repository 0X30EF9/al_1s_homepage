import { useEffect, useRef, useState } from 'react';
import { isHls as detectHls, hlsConfig } from '../utils/media';

const nativeHls = 'application/vnd.apple.mpegurl';

function readPosition(key) {
  try {
    return Number(localStorage.getItem(key)) || 0;
  } catch {
    return 0;
  }
}

export default function useMediaEngine(videoRef, item, playRequest) {
  const id = item?.id;
  const url = item?.streamUrl;
  const isHls = detectHls(item);
  const hintedLive = !!item?.live;
  const instance = useRef(null);
  const [levels, setLevels] = useState([]);
  const [quality, selectQuality] = useState(-1);
  const [live, setLive] = useState(hintedLive);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const [resumeTime, setResumeTime] = useState(0);
  const [retryRequest, setRetryRequest] = useState(null);

  function setQuality(index) {
    const hls = instance.current;
    if (!hls || (index !== -1 && !hls.levels[index])) return;
    hls.nextLevel = index;
    selectQuality(index);
  }

  useEffect(() => {
    if (!resumeTime) return;
    const timer = setTimeout(() => setResumeTime(0), 6000);
    return () => clearTimeout(timer);
  }, [resumeTime]);

  useEffect(() => {
    const video = videoRef.current;
    setError(null);
    const requested = playRequest > 0 || retryRequest?.id === id;
    setLoading(!!url && requested);
    setLive(hintedLive);
    setLevels([]);
    selectQuality(-1);
    setResumeTime(0);
    if (!video || !url || !requested) return;

    const key = `al-1s:position:${id}`;
    const events = new AbortController();
    const { signal } = events;
    let hls;
    let failed = false;
    let isLive = hintedLive;
    let restored = false;
    let lastWrite = 0;
    let reconnect;
    let networkRetried = false;
    let mediaRetried = false;
    let shouldPlay = true;

    function fail(message) {
      if (signal.aborted || failed) return;
      failed = true;
      clearTimeout(reconnect);
      video.pause();
      hls?.stopLoad();
      setLoading(false);
      setError(message);
    }

    function play() {
      if (!shouldPlay || failed || signal.aborted) return;
      video.play().catch((reason) => {
        if (signal.aborted) return;
        // Autoplay may require a second gesture, and switching tracks aborts pending plays.
        if (reason.name === 'NotAllowedError' || reason.name === 'AbortError') return;
        if (!video.error) fail('无法开始播放');
      });
    }

    function restore() {
      if (restored || isLive || !video.readyState || !Number.isFinite(video.duration) || video.duration <= 0) return;
      restored = true;
      const time = readPosition(key);
      if (time > 3 && time < video.duration * 0.95) {
        video.currentTime = time;
        setResumeTime(time);
      }
    }

    function save() {
      if (!restored || isLive || !video.readyState || !Number.isFinite(video.duration)) return;
      const time = video.currentTime;
      lastWrite = performance.now();
      try {
        if (video.ended || time <= 3 || time >= video.duration * 0.95) localStorage.removeItem(key);
        else localStorage.setItem(key, String(time));
      } catch {
        // Blocked or full local storage must not interrupt playback.
      }
    }

    function recoverMedia() {
      if (mediaRetried) return fail('视频解码失败');
      mediaRetried = true;
      setLoading(true);
      const position = video.currentTime;
      hls.recoverMediaError();
      if (!hls.loadingEnabled) hls.startLoad(isLive ? -1 : position);
    }

    function onError() {
      if (!video.error || failed) return;
      if (hls) return recoverMedia();
      const messages = {
        2: '网络中断',
        3: '视频解码失败',
        4: '播放源或格式不可用',
      };
      fail(messages[video.error.code] || '视频加载失败');
    }

    const ready = () => setLoading(false);
    const listeners = {
      error: onError,
      durationchange: restore,
      loadedmetadata() {
        if (!hls && video.duration === Infinity) {
          isLive = true;
          setLive(true);
        }
        restore();
        if (video.paused) ready();
      },
      playing: ready,
      canplay: ready,
      waiting() { if (!failed) setLoading(true); },
      play() { shouldPlay = true; },
      pause() {
        if (!video.error && video.readyState) shouldPlay = false;
        ready();
        save();
      },
      timeupdate() { if (performance.now() - lastWrite >= 2000) save(); },
      seeked: save,
      ended: save,
    };
    for (const [event, listener] of Object.entries(listeners)) {
      video.addEventListener(event, listener, { signal });
    }
    window.addEventListener('pagehide', save, { signal });

    function attachNative() {
      video.src = url;
      play();
    }

    function attachHls({ default: Hls }) {
      if (signal.aborted) return;
      if (!Hls.isSupported()) {
        if (video.canPlayType(nativeHls)) return attachNative();
        return fail('不支持 HLS 播放');
      }
      hls = new Hls(hlsConfig);
      instance.current = hls;
      const updateLevels = () => {
        setLevels(hls.levels.map(({ height, bitrate }, index) => ({ index, height, bitrate })));
        selectQuality(hls.manualLevel);
      };
      hls.on(Hls.Events.MEDIA_ATTACHED, play);
      hls.on(Hls.Events.MANIFEST_PARSED, updateLevels);
      hls.on(Hls.Events.LEVELS_UPDATED, updateLevels);
      hls.on(Hls.Events.LEVEL_LOADED, (_, { details }) => {
        isLive = details.live;
        setLive(isLive);
      });
      hls.on(Hls.Events.ERROR, (_, data) => {
        if (!data.fatal || failed || signal.aborted) return;
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR) return recoverMedia();
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
          const status = data.response?.code;
          if (networkRetried || [401, 403, 404, 410].includes(status)) {
            return fail('视频连接失败');
          }
          networkRetried = true;
          setLoading(true);
          reconnect = setTimeout(() => {
            // startLoad alone cannot reload an unavailable master manifest.
            if (!hls.levels.length) hls.loadSource(url);
            else hls.startLoad(isLive ? -1 : video.currentTime);
          }, 800);
          return;
        }
        fail('视频播放失败');
      });
      hls.loadSource(url);
      hls.attachMedia(video);
    }

    if (isHls) {
      import('hls.js').then(attachHls).catch(() => {
        if (signal.aborted) return;
        if (!hls && video.canPlayType(nativeHls)) attachNative();
        else fail('播放器加载失败');
      });
    } else {
      attachNative();
    }

    return () => {
      events.abort();
      clearTimeout(reconnect);
      save();
      video.defaultPlaybackRate = video.playbackRate;
      video.pause();
      instance.current = null;
      hls?.destroy();
      video.removeAttribute('src');
      video.load();
    };
  }, [videoRef, id, url, isHls, hintedLive, playRequest, retryRequest]);

  return {
    levels, quality, setQuality, live, error, loading, isHls, resumeTime,
    retry: () => setRetryRequest({ id }),
    dismissResume: () => setResumeTime(0),
  };
}
