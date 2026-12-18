import { useEffect, useRef } from 'react';

// Media events do not bubble. Capturing them lets the same listener follow the
// active element through a lazy cinema mount or a CORS fallback remount.
export function observeTransport(transportRef, callback) {
  const controller = new AbortController();
  const { signal } = controller;
  function sync(event) {
    const media = transportRef.current?.element;
    if (!media) return;
    const pending = event?.type === 'roomseek';
    if (event && !pending && media !== event.target) return;
    callback(media, pending ? event.detail : media.currentTime, event?.type);
  }
  for (const event of ['timeupdate', 'seeked', 'durationchange', 'loadedmetadata', 'ratechange', 'playing', 'pause']) {
    document.addEventListener(event, sync, { capture: true, signal });
  }
  window.addEventListener('roomseek', sync, { signal });
  sync();
  return () => controller.abort();
}

export default function useMediaSession(current, playing, transportRef, onNext, onPrev) {
  const session = typeof navigator !== 'undefined' && navigator.mediaSession;
  const active = !!current;
  const { title, artist, album, duration, live } = current || {};
  const poster = current?.poster || current?.artwork || current?.coverUrl;
  const navigation = useRef({});
  useEffect(() => { navigation.current = { onNext, onPrev }; }, [onNext, onPrev]);

  useEffect(() => {
    if (!session || !active || !window.MediaMetadata) return;
    const details = { title: title || '', artist: artist || '', album: album || '' };
    try {
      const artwork = poster ? [{ src: new URL(poster, document.baseURI).href }] : [];
      session.metadata = new window.MediaMetadata({ ...details, artwork });
    } catch {
      session.metadata = new window.MediaMetadata(details);
    }
    return () => { session.metadata = null; };
  }, [session, active, title, artist, album, poster]);

  useEffect(() => {
    if (session) session.playbackState = active ? (playing ? 'playing' : 'paused') : 'none';
  }, [session, active, playing]);

  useEffect(() => {
    if (!session || !active) return;
    const actions = {
      play: () => transportRef.current?.play(),
      pause: () => transportRef.current?.pause(),
      previoustrack: () => navigation.current.onPrev?.(),
      nexttrack: () => navigation.current.onNext?.(),
      seekto: ({ seekTime }) => {
        if (Number.isFinite(seekTime)) transportRef.current?.seek(seekTime);
      },
    };
    function install(enabled) {
      for (const [key, handler] of Object.entries(actions)) {
        try { session.setActionHandler(key, enabled ? handler : null); }
        catch { /* Individual actions vary across OS versions. */ }
      }
    }
    install(true);
    return () => {
      install(false);
      session.playbackState = 'none';
    };
  }, [session, active, transportRef]);

  useEffect(() => {
    if (!session?.setPositionState || !active || live) return;
    let last = -1;
    const stop = observeTransport(transportRef, (media, seconds, event) => {
      const total = media.duration || duration;
      if (!Number.isFinite(total) || total <= 0 || !Number.isFinite(seconds)) return;
      // The OS interpolates the playhead. Publish once per second while playing
      // and immediately after user seeks, metadata or speed changes.
      if (event === 'timeupdate' && Math.floor(seconds) === last) return;
      last = Math.floor(seconds);
      session.setPositionState({
        duration: total, playbackRate: media.playbackRate || 1,
        position: Math.max(0, Math.min(seconds, total)),
      });
    });
    return () => { stop(); session.setPositionState(); };
  }, [session, active, current?.id, live, duration, transportRef]);
}
