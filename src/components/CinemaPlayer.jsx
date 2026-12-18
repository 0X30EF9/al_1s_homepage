import { useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import useAmbilight from '../hooks/useAmbilight';
import useMediaEngine from '../hooks/useMediaEngine';
import teleop from '../assets/teleop.webp';
import { isDemo, timecode } from '../utils/media';
import Icon from './Icon';
import Scrubber from './Scrubber';
import '../styles/player.css';

const shortcuts = [
  ['播放 / 暂停', 'Space', 'K'], ['后退 / 前进 5 秒', '←', '→'],
  ['后退 / 前进 10 秒', 'J', 'L'], ['调节音量', '↑', '↓'],
  ['静音', 'M'], ['下一部', 'N'], ['剧场模式', 'T'], ['画中画', 'P'],
  ['全屏', 'F'], ['快捷键', '?'],
];
const speeds = [0.5, 0.75, 1, 1.25, 1.5, 2];
const rateLabel = rate => (Number.isInteger(rate) ? rate.toFixed(1) : rate) + '×';
const levelLabel = level => level?.height ? level.height + 'p' : Math.round(level.bitrate / 1000) + ' kbps';
const initialProgress = { current: 0, start: 0, end: 0, ranges: [] };

function Control({ name, label, size = 20, children, ...props }) {
  return <button className="control" type="button" aria-label={label} title={label} {...props}>
    {name && <Icon name={name} size={size}/>}{children}
  </button>;
}

function Shortcuts({ close }) {
  const dialog = useRef(null);
  useEffect(() => {
    const node = dialog.current;
    node.showModal();
    return () => node.close();
  }, []);
  return <dialog ref={dialog} className="shortcuts" aria-label="快捷键"
    onCancel={close} onClick={event => { if (event.target === event.currentTarget) close(); }}>
    <section>
      <header><h2>快捷键</h2><Control label="关闭快捷键" name="x" onClick={close}/></header>
      <dl>
        {shortcuts.map(([action, ...keys]) => <div key={action}>
          <dt>{action}</dt><dd>{keys.map(key => <kbd key={key}>{key}</kbd>)}</dd>
        </div>)}
      </dl>
    </section>
  </dialog>;
}

export default function CinemaPlayer({ item, playRequest, playing, onPlaying, theater, onTheater, onNext, onEnded, onOpen, disabled, transportRef }) {
  const stageRef = useRef(null);
  const videoRef = useRef(null);
  const hideTimer = useRef();
  const clickTimer = useRef();
  const feedbackTimer = useRef();
  const engine = useMediaEngine(videoRef, item, playRequest);
  const [ambilight, setAmbilight] = useState(true);
  useAmbilight(videoRef, stageRef, ambilight, item);
  const [progress, setProgress] = useState(initialProgress);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [loop, setLoop] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [pip, setPip] = useState(false);
  const [resolution, setResolution] = useState('');
  const [partial, setPartial] = useState(false);
  const [idle, setIdle] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [help, setHelp] = useState(false);
  const [menu, setMenu] = useState(null);
  const [feedback, setFeedback] = useState(null);
  const [started, setStarted] = useState(false);
  const sound = muted ? 0 : volume;
  const hidden = playing && idle && !menu && !help && !dragging && !engine.error;
  const poster = item?.poster || (isDemo(item) ? teleop : '');
  const { error, loading, resumeTime, levels, quality, isHls, live } = engine;

  const wake = useCallback(() => {
    setIdle(false);
    clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => setIdle(true), 2600);
  }, []);

  useEffect(() => {
    wake();
    return () => clearTimeout(hideTimer.current);
  }, [playing, menu, help, wake]);

  useEffect(() => {
    onPlaying(false);
    setStarted(false);
    setResolution('');
    setPartial(false);
    setProgress(initialProgress);
    setMenu(null);
    setDragging(false);
    setFeedback(null);
    return () => {
      clearTimeout(clickTimer.current);
      clearTimeout(feedbackTimer.current);
    };
  }, [item?.id, item?.streamUrl, onPlaying, playRequest]);

  useEffect(() => {
    const video = videoRef.current;
    const syncScreen = () => setFullscreen(!!(document.fullscreenElement || document.webkitFullscreenElement));
    const syncPip = () => setPip(document.pictureInPictureElement === video || video.webkitPresentationMode === 'picture-in-picture');
    const controller = new AbortController();
    const options = { signal: controller.signal };
    document.addEventListener('fullscreenchange', syncScreen, options);
    document.addEventListener('webkitfullscreenchange', syncScreen, options);
    video.addEventListener('enterpictureinpicture', syncPip, options);
    video.addEventListener('leavepictureinpicture', syncPip, options);
    video.addEventListener('webkitpresentationmodechanged', syncPip, options);
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!menu) return;
    function outside(event) {
      if (!event.target.closest('.settings, .hit-area')) setMenu(null);
    }
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [menu]);

  function feedbackFor(icon, text) {
    setFeedback({ icon, text, key: performance.now() });
    clearTimeout(feedbackTimer.current);
    feedbackTimer.current = setTimeout(() => setFeedback(null), text ? 1350 : 530);
  }

  function syncProgress() {
    const video = videoRef.current;
    const ranges = [];
    for (let i = 0; i < video.buffered.length; i++) {
      ranges.push([video.buffered.start(i), video.buffered.end(i)]);
    }
    const last = video.seekable.length - 1;
    const windowed = live || video.duration === Infinity;
    const start = windowed && last >= 0 ? video.seekable.start(last) : 0;
    const end = windowed ? (last >= 0 ? video.seekable.end(last) : 0) : (video.duration || 0);
    setProgress({ current: video.currentTime, ranges, start, end });
  }

  function syncSpecs() {
    const v = videoRef.current;
    if (v.videoWidth) setResolution(v.videoWidth + '×' + v.videoHeight);
    // Only label partial responses when the browser exposes the actual HTTP status.
    if (!isHls && v.currentSrc && performance.getEntriesByName(v.currentSrc).at(-1)?.responseStatus === 206) setPartial(true);
  }

  function togglePlay() {
    if (!item) return onOpen();
    const v = videoRef.current;
    if (error || (!playRequest && !v.currentSrc && !v.src)) return engine.retry();
    if (v.paused) {
      v.play().then(() => feedbackFor('play')).catch(err => {
        if (err.name !== 'AbortError' && !v.error) feedbackFor(null, '无法播放，请重试');
      });
    } else {
      v.pause();
      feedbackFor('pause');
    }
  }

  function seek(seconds) {
    const v = videoRef.current;
    if (!progress.end) return;
    v.currentTime = Math.min(progress.end, Math.max(progress.start, v.currentTime + seconds));
    feedbackFor(null, (seconds > 0 ? '+' : '') + seconds + ' 秒');
  }

  function adjustVolume(value) {
    const v = videoRef.current;
    v.volume = Math.min(1, Math.max(0, value));
    v.muted = !v.volume;
  }

  function toggleMute() {
    const v = videoRef.current;
    if (!v.volume) adjustVolume(1);
    else v.muted = !v.muted;
  }

  async function toggleFullscreen() {
    const stage = stageRef.current;
    const video = videoRef.current;
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else if (document.webkitFullscreenElement) document.webkitExitFullscreen();
      else if (stage.requestFullscreen) await stage.requestFullscreen();
      else if (stage.webkitRequestFullscreen) stage.webkitRequestFullscreen();
      else if (video.webkitEnterFullscreen) video.webkitEnterFullscreen();
      else feedbackFor(null, '当前浏览器不支持全屏');
    } catch { feedbackFor(null, '无法切换全屏'); }
  }

  async function togglePip() {
    const v = videoRef.current;
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture();
      else if (document.pictureInPictureEnabled) await v.requestPictureInPicture();
      else if (v.webkitSetPresentationMode) v.webkitSetPresentationMode(pip ? 'inline' : 'picture-in-picture');
      else feedbackFor(null, '当前媒体或浏览器不支持画中画');
    } catch { feedbackFor(null, '暂时无法打开画中画'); }
  }

  function openHelp() {
    setMenu(null);
    setHelp(value => !value);
  }

  useEffect(() => {
    function keyDown(event) {
      if (disabled || event.defaultPrevented || event.isComposing || event.metaKey || event.altKey || event.ctrlKey ||
          event.target.closest?.('input,textarea,select,[contenteditable=true]')) return;
      if (event.key === ' ' && event.target.matches?.('button:focus-visible')) return;
      const key = event.key.toLowerCase();
      if (help && key !== '?') return;
      if (key === 'Escape' && menu) {
        event.preventDefault();
        setMenu(null);
        return;
      }
      if (!item && key !== 't' && key !== '?') return;
      const commands = {
        ' ': togglePlay, k: togglePlay, j: () => seek(-10), l: () => seek(10),
        arrowleft: () => seek(-5), arrowright: () => seek(5),
        arrowup: () => adjustVolume(sound + .05), arrowdown: () => adjustVolume(sound - .05),
        m: toggleMute, f: toggleFullscreen, t: onTheater, n: onNext, p: togglePip, '?': openHelp,
      };
      const action = commands[key];
      if (!action) return;
      event.preventDefault();
      if (event.repeat && !['j', 'l'].includes(key) && !key.startsWith('arrow')) return;
      action();
      wake();
    }
    window.addEventListener('keydown', keyDown);
    return () => window.removeEventListener('keydown', keyDown);
  });

  function changeSpeed(value) {
    videoRef.current.defaultPlaybackRate = videoRef.current.playbackRate = value;
    setSpeed(value);
    setMenu(null);
  }

  function toggleMenu(name) {
    setMenu(menu === name ? null : name);
  }

  useImperativeHandle(transportRef, () => ({
    element: videoRef.current, toggle: togglePlay,
    seek: time => { videoRef.current.currentTime = time; },
    play: () => { if (videoRef.current.paused) togglePlay(); },
    pause: () => videoRef.current.pause(),
  }));
  const selectedLevel = levels.find(level => level.index === quality);
  const skips = <>
    <Control label="后退 10 秒 (J)" name="back" size={22} onClick={() => seek(-10)}/>
    <Control label="前进 10 秒 (L)" name="forward" size={22} onClick={() => seek(10)}/>
  </>;
  const volumeSlider = <input type="range" min="0" max="1" step=".01" value={sound} aria-label="音量"
    style={{ '--volume': sound * 100 + '%' }} onChange={event => adjustVolume(+event.target.value)}/>;
  const speedButton = <Control label="播放速度" aria-expanded={menu === 'speed'}
    onClick={() => toggleMenu('speed')}>{rateLabel(speed)}</Control>;
  const qualityButton = levels.length > 1 && <Control label="画质" aria-expanded={menu === 'quality'}
    onClick={() => toggleMenu('quality')}>{selectedLevel ? levelLabel(selectedLevel) : 'Auto'}</Control>;
  const tools = <>
    <Control name="loop" label="单曲循环" aria-pressed={loop} onClick={() => setLoop(!loop)}/>
    <Control name="ambilight" label="环境背光" aria-pressed={ambilight} onClick={() => setAmbilight(!ambilight)}/>
    <Control name={theater ? 'sidebar' : 'theater'} label="剧场模式 (T)" aria-pressed={theater} onClick={onTheater}/>
    <Control name="pip" label="画中画 (P)" aria-pressed={pip} onClick={togglePip}/>
  </>;
  const tech = isHls ? 'HLS' : (item?.format?.toUpperCase() || '') + (partial ? ' · 206' : '');

  return <section ref={stageRef} className="cinema" aria-label="影院播放器"
    data-dim={hidden} data-light={ambilight}
    onPointerMove={wake} onPointerEnter={wake} onPointerDown={wake} onFocus={wake} onKeyUp={wake}>
    <div className="projection">
      <video ref={videoRef} playsInline preload="none" loop={loop && !live}
        onPlaying={() => { onPlaying(true); setStarted(true); syncSpecs(); }}
        onPause={() => onPlaying(false)} onEnded={() => { onPlaying(false); onEnded(); }}
        onTimeUpdate={syncProgress} onProgress={syncProgress} onDurationChange={syncProgress}
        onSeeked={syncProgress} onResize={syncSpecs} onLoadedData={syncSpecs} onSuspend={syncSpecs}
        onLoadedMetadata={() => { syncProgress(); syncSpecs(); }}
        onVolumeChange={({ currentTarget: v }) => { setMuted(v.muted); setVolume(v.volume); }} />
      {poster && !started && !progress.current && <img className="cover" src={poster} decoding="async" alt="" />}
    </div>
    {!item ? <button className="empty-player" onClick={onOpen}><Icon name="plus"/>添加媒体开始播放</button> : <>
      <button className="hit-area" aria-label={playing ? '暂停' : '播放'} tabIndex={-1}
        onClick={event => {
          if (menu) { setMenu(null); return; }
          if (event.detail > 1) return;
          clearTimeout(clickTimer.current);
          clickTimer.current = setTimeout(togglePlay, 210);
        }}
        onDoubleClick={() => { clearTimeout(clickTimer.current); toggleFullscreen(); }}/>
      <div className="hud upper">
        <div className="title-block">
          <h1>{item.title}</h1>
          <div className="subline">
            {item.subtitle && <span>{item.subtitle}</span>}
            {resolution && !item.subtitle?.includes(resolution) && <span className="spec">{resolution}</span>}
            {tech && <b className="tech">{tech}</b>}
            {live && <b className="tech live">LIVE</b>}
          </div>
        </div>
        <Control label="快捷键 (?)" name="keyboard" size={18} onClick={openHelp}><span>快捷键</span></Control>
      </div>
      {!error && (feedback
        ? <span className="pulse" key={feedback.key} role="status">
            {feedback.icon && <Icon name={feedback.icon} size={30}/>}{feedback.text}
          </span>
        : loading && (playing || playRequest > 0) ? <i className="spinner" aria-label="载入中"/>
        : !playing && <span className="center-play"><Icon name="play" size={32}/></span>)}
      {(error || resumeTime > 0) && <div className="player-toast" role={error ? 'alert' : 'status'}>
        {error || '已从 ' + timecode(resumeTime) + ' 续播'}
        {error ? <button onClick={engine.retry}>重试</button>
          : <button onClick={() => { videoRef.current.currentTime = 0; engine.dismissResume(); }}>从头播放</button>}
      </div>}
      <div className="hud lower">
        <Scrubber key={item.id} videoRef={videoRef} {...progress} onDrag={setDragging}/>
        <div className="transport">
          <Control label={playing ? '暂停 (K)' : '播放 (K)'} name={playing ? 'pause' : 'play'} size={23} onClick={togglePlay}/>
          <div className="skips">{skips}</div>
          <Control label="下一部 (N)" name="next" disabled={!onNext} onClick={onNext}/>
          <div className="volume-group">
            <Control label={sound ? '静音 (M)' : '取消静音 (M)'} name={sound ? 'volume' : 'mute'} onClick={toggleMute}/>
            {volumeSlider}
          </div>
          <span className="counter">{live ? 'LIVE' : <>{timecode(progress.current)} <span>/</span> {timecode(progress.end)}</>}</span>
          <div className="settings">
            {menu && <div className={'options ' + menu}>
              {menu === 'more' && <>
                <div className="mobile-transport">{skips}<div className="volume-group">{volumeSlider}</div></div>
                {qualityButton}{speedButton}{tools}
              </>}
              {menu === 'speed' && speeds.map(rate =>
                <button key={rate} aria-pressed={speed === rate} onClick={() => changeSpeed(rate)}>{rateLabel(rate)}</button>)}
              {menu === 'quality' && [{ index: -1 }, ...levels.slice().reverse()].map(level =>
                <button key={level.index} aria-pressed={quality === level.index}
                  onClick={() => { engine.setQuality(level.index); setMenu(null); }}>
                  {level.index === -1 ? 'Auto' : levelLabel(level)}
                </button>)}
            </div>}
            <div className="wide-controls">{qualityButton}{speedButton}{tools}</div>
            <div className="compact-controls">
              <Control label="更多播放设置" name="more" aria-expanded={!!menu} onClick={() => toggleMenu('more')}/>
            </div>
          </div>
          <Control label={fullscreen ? '退出全屏 (F)' : '全屏 (F)'} name={fullscreen ? 'collapse' : 'fullscreen'} size={22} onClick={toggleFullscreen}/>
        </div>
      </div>
    </>}
    {help && <Shortcuts close={() => setHelp(false)}/>}
  </section>;
}
