import { useEffect, useImperativeHandle, useRef, useState } from 'react';
import useAudioEngine from '../hooks/useAudioEngine';
import { timecode } from '../utils/media';
import TrackArt from './TrackArt';
import Icon from './Icon';
import Spectrum from './Spectrum';
import Waveform from './Waveform';
import '../styles/audio.css';

const modes = [
  ['repeat-all', '列表循环', 'loop'],
  ['repeat-one', '单曲循环', 'repeat1'],
  ['shuffle', '随机播放', 'shuffle'],
];
const presets = [['flat', '原声 Flat'], ['warm', '暖声 Warm'], ['vocal', '人声 Vocal'], ['bass', '低音增强 Bass']];
const rates = [.75, 1, 1.25, 1.5, 1.75, 2].map(rate => [rate, rate.toFixed(rate % .5 ? 2 : 1) + '×']);
const periods = [[0, '关闭'], [15, '15 分钟'], [30, '30 分钟'], [60, '60 分钟']];

function Tool({ label, icon, children, size = 19, ...props }) {
  return <button type="button" aria-label={label} title={label} {...props}>
    {icon && <Icon name={icon} size={size}/>}{children}
  </button>;
}

function Selector({ label, options, value, onChange, children, disabled, align }) {
  const [open, setOpen] = useState(false);
  const wrapper = useRef(null);
  useEffect(() => {
    if (!open) return;
    function outside(e) {
      if (!wrapper.current?.contains(e.target)) setOpen(false);
    }
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);
  return <div className="selector" data-align={align} ref={wrapper}
    onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}
    onKeyDown={e => { if (e.key === 'Escape') { setOpen(false); wrapper.current.firstChild.focus(); } }}>
    <Tool aria-expanded={open} label={label} disabled={disabled} onClick={() => setOpen(!open)}>{children}</Tool>
    {open && <div className="choices" role="group" aria-label={label}>
      <small>{label}</small>
      {options.map(([key, text, note]) => <button key={key} aria-pressed={value === key} onClick={() => {
        setOpen(false);
        onChange(key);
      }}>
        <span>{text}{note && <small>{note}</small>}</span>
        {value === key && <Icon name="check" size={15}/>}
      </button>)}
    </div>}
  </div>;
}

function Record({ item, playing, onColor }) {
  const [disc, setDisc] = useState(false);
  return <div className="turntable" data-disc={disc} data-playing={playing}>
    <button className="record-art" onClick={() => setDisc(d => !d)} aria-label={disc ? '显示封套' : '显示黑胶'}>
      <span className="record"><span className="record-label"><TrackArt item={item}/></span></span>
      <span className="jacket"><TrackArt key={item.id + item.poster} item={item} onColor={onColor}/></span>
    </button>
    <div className="record-toggle" role="group" aria-label="唱片外观">
      <button aria-pressed={!disc} onClick={() => setDisc(false)}><Icon name="sleeve" size={15}/>封套</button>
      <button aria-pressed={disc} onClick={() => setDisc(true)}><Icon name="disc" size={15}/>黑胶</button>
    </div>
  </div>;
}

function Sleep({ onExpire }) {
  const [minutes, setMinutes] = useState(0);
  const [remaining, setRemaining] = useState(0);
  const expire = useRef(onExpire);
  expire.current = onExpire;
  useEffect(() => {
    if (!minutes) return;
    const end = Date.now() + minutes * 60_000;
    function tick() {
      const seconds = Math.max(0, Math.ceil((end - Date.now()) / 1000));
      setRemaining(seconds);
      if (!seconds) {
        setMinutes(0);
        expire.current();
      }
    }
    const timer = setInterval(tick, 1000);
    document.addEventListener('visibilitychange', tick);
    tick();
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', tick); };
  }, [minutes]);
  return <Selector align="right" label="睡眠定时" options={periods} value={minutes} onChange={setMinutes}>
    <Icon name="moon" size={18}/>{minutes > 0 && <strong>{timecode(remaining)}</strong>}
  </Selector>;
}

export default function AudioStage({ item, playRequest, onPlaying, playing, onPrev, onNext,
  onEnded, mode, setMode, liked, onLike, disabled, transportRef }) {
  const audioRef = useRef(null);
  const engine = useAudioEngine(audioRef, item, playRequest);
  const { analyser, eq, eqAvailable, setEq, quality, setQuality, options, loading, error } = engine;
  const [color, setColor] = useState(null);
  const [current, setCurrent] = useState(0);
  const [length, setLength] = useState(0);
  const [ranges, setRanges] = useState([]);
  const [volume, setVolume] = useState(.8);
  const [muted, setMuted] = useState(false);
  const [speed, setSpeed] = useState(1);
  const duration = length || Number(item.duration) || 0;
  const source = options.find(o => o.id === quality);
  const format = (item.format || '音频').toUpperCase();
  const rate = Number(item.sampleRate || item.sampleRateHz);
  const sampleRate = rate > 0 && (rate > 1000 ? rate / 1000 : rate) + ' kHz';
  const signal = [format, sampleRate, quality !== 'original' && source && source.kbps + 'k ' + source.codec].filter(Boolean);
  const modeIndex = modes.findIndex(([value]) => value === mode);
  const [, modeName, modeIcon] = modes[modeIndex];

  useEffect(() => {
    setCurrent(0);
    setLength(0);
    setRanges([]);
    onPlaying(false);
  }, [item.id, playRequest, onPlaying]);
  useEffect(() => { setRanges([]); }, [source?.url]);
  useEffect(() => {
    const audio = audioRef.current;
    audio.muted = muted;
    audio.volume = volume;
    audio.defaultPlaybackRate = audio.playbackRate = speed;
  }, [muted, volume, speed, engine.elementKey, source?.url]);

  function seek(seconds) {
    const value = Math.max(0, Math.min(duration || Infinity, seconds));
    setCurrent(value);
    engine.seek(value);
    window.dispatchEvent(new CustomEvent('roomseek', { detail: value }));
  }

  function adjust(value) {
    setMuted(value <= 0);
    setVolume(Math.max(0, Math.min(1, value)));
  }

  function mute() {
    if (!volume) adjust(.8);
    else setMuted(m => !m);
  }

  useImperativeHandle(transportRef, () => ({
    element: audioRef.current, seek, toggle: engine.togglePlay, play: engine.play, pause: engine.pause,
  }));

  useEffect(() => {
    function keyDown(e) {
      if (disabled || e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey ||
        e.target.closest?.('input,textarea,select,[contenteditable=true],dialog')) return;
      if (e.key === ' ' && e.target.matches?.('button:focus-visible')) return;
      const key = e.key.toLowerCase();
      const action = {
        k: engine.togglePlay, ' ': engine.togglePlay, m: mute, n: onNext,
        arrowleft: () => seek(current - 5), arrowright: () => seek(current + 5),
        j: () => seek(current - 10), l: () => seek(current + 10),
        arrowup: () => adjust(volume + .05), arrowdown: () => adjust(volume - .05),
      }[key];
      if (!action) return;
      e.preventDefault();
      if (!e.repeat || key.startsWith('arrow') || ['j', 'l'].includes(key)) action();
    }
    window.addEventListener('keydown', keyDown);
    return () => window.removeEventListener('keydown', keyDown);
  });

  function buffer(event) {
    const audio = event.currentTarget;
    if (Number.isFinite(audio.duration) && audio.duration > 0) setLength(audio.duration);
    const b = audio.buffered;
    setRanges(Array.from({ length: b.length }, (_, i) => [b.start(i), b.end(i)]));
  }

  return <section className="listening" aria-label="音乐播放器"
    style={{ '--tone': color?.key === item.poster && color?.rgb || '193 71 34' }}>
    <audio key={engine.elementKey} ref={audioRef} preload="none" loop={mode === 'repeat-one'}
      onPlaying={() => onPlaying(true)} onPause={() => onPlaying(false)}
      onTimeUpdate={e => { if (e.currentTarget.readyState) setCurrent(e.currentTarget.currentTime); }}
      onLoadedMetadata={buffer} onDurationChange={buffer} onProgress={buffer}
      onEnded={() => { onPlaying(false); onEnded(); }} />
    <Record item={item} playing={playing} onColor={rgb => setColor({ key: item.poster, rgb })} />
    <div className="deck">
      <div className="now-label">
        <Spectrum analyser={analyser} playing={playing}/>
        <span>NOW PLAYING</span>
        <Tool label={liked ? '取消喜欢' : '喜欢这首歌'} icon="heart" size={22} aria-pressed={liked}
          className="like" onClick={onLike}/>
      </div>
      <h1 title={item.title} data-long={item.title.length > 13}>{item.title}</h1>
      <p className="byline">
        {item.artist || item.subtitle || '未知艺人'}{item.album && <><span>·</span>{item.album}</>}
      </p>
      <div className="chain">
        <Selector label="播放音质" align="left" options={options.map(o =>
          [o.id, o.label, o.id === '192' ? '推荐 · 24 KB/s' : o.id === '96' ? '12 KB/s' :
            item.demo ? '本地合成 · 16 bit' : o.codec])} value={quality} onChange={setQuality}>
          <Icon name="signal" size={14}/>{signal.join(' · ')}<Icon name="down" size={13}/>
        </Selector>
        <span>{item.demo ? '本地试听' : quality === 'original' ? '原始音质' : '3 Mbps 省流模式'}</span>
      </div>
      <Waveform key={item.id} {...{ item, current, duration, ranges, seek }}/>
      <div className="transport-row" data-transport="">
        <Tool icon={modeIcon === 'shuffle' ? 'loop' : modeIcon} label={'播放模式 · ' + modeName} size={20}
          aria-pressed={mode === 'repeat-one'}
          onClick={() => setMode(modes[(modeIndex + 1) % modes.length][0])}/>
        <Tool label="上一首" icon="prev" size={23} onClick={onPrev}/>
        <Tool label="后退 10 秒" icon="back" size={22} onClick={() => seek(current - 10)}/>
        <Tool className="play-disc" label={error ? '重试' : playing || loading ? '暂停' : '播放'}
          onClick={engine.togglePlay} icon={loading ? 'refresh' : playing ? 'pause' : 'play'} size={30} aria-busy={loading}/>
        <Tool label="前进 10 秒" icon="forward" size={22} onClick={() => seek(current + 10)}/>
        <Tool label="下一首" icon="next" size={23} onClick={onNext}/>
        <Tool icon="shuffle" label="随机播放" aria-pressed={mode === 'shuffle'}
          onClick={() => setMode(mode === 'shuffle' ? 'repeat-all' : 'shuffle')} size={20}/>
      </div>
      <div className="audio-tools">
        <div className="level">
          <Tool label={muted ? '取消静音' : '静音'} icon={muted ? 'mute' : 'volume'} onClick={mute}/>
          <input type="range" min="0" max="1" step="0.01" aria-label="音量" value={muted ? 0 : volume}
            style={{'--amount': (muted ? 0 : volume * 100) + '%'}} onChange={event => adjust(+event.target.value)}/>
        </div>
        <Selector label={eqAvailable ? '均衡器' : '当前音源不支持均衡器'} options={presets}
          value={eq} onChange={setEq} disabled={!eqAvailable}>
          <Icon name="eq" size={17}/><span>{eq === 'flat' || !eqAvailable ? 'EQ' : presets.find(p => p[0] === eq)[1].split(' ')[0]}</span>
        </Selector>
        <Selector label="播放速度" options={rates} value={speed} onChange={setSpeed}>
          {rates.find(pair => pair[0] === speed)[1]}
        </Selector>
        <Sleep onExpire={engine.pause}/>
      </div>
      {error && <div className="play-error" role="alert">{error}<button onClick={engine.retry}>重试</button></div>}
    </div>
  </section>;
}
