import { useEffect, useMemo, useState } from 'react';
import Icon from './Icon';
import TrackArt from './TrackArt';
import { timecode, formatLabel, fileSize } from '../utils/media';
import { audioOptions } from '../utils/quality';
import '../styles/shelf.css';

const filters = [
  ['audio', '音乐'], ['vault', '无损 / 服务器'], ['video', 'MV / 视频'],
  ['remote', '在线流 / 网盘'], ['liked', '喜欢'], ['all', '全部'],
];

function matches(item, group, liked) {
  switch (group) {
    case 'audio':
    case 'video': return item.kind === group;
    case 'vault': return item.source === 'vault' ||
      (!item.demo && /^(flac|wav|alac)$/i.test(item.format));
    case 'remote': return !item.demo && (item.source !== 'vault' || !!item.connectorId);
    case 'liked': return liked.has(item.id);
    default: return true;
  }
}

function Badge({ item }) {
  const state = item.transcodeStatus || item.transcode?.status || item.status;
  const busy = /^(pending|queued|transcoding|processing|running)$/i.test(state);
  const options = item.kind === 'audio' && audioOptions(item);
  const kbps = options && (options.find(o => o.id === '192') || options[0])?.kbps;
  const format = formatLabel(item);
  return <span className="shelf-tags">
    <span>{format}{kbps && options[0]?.id !== 'original' ? ' → ' + kbps + 'k' : ''}</span>
    {busy && <b>转码中</b>}
  </span>;
}

function LibraryItem({ item, index, current, playing, onPlay, onManage, canEdit, favorite, favorites, onAdd, onToggle, grid }) {
  const active = item.id === current?.id;
  const pause = playing && active;
  const label = (pause ? '暂停 ' : '播放 ') + item.title;
  const liked = favorites.has(item.id);
  const start = () => active ? onToggle() : onPlay(item);
  const [added, setAdded] = useState(false);
  useEffect(() => {
    if (!added) return;
    const timer = setTimeout(() => setAdded(false), 1200);
    return () => clearTimeout(timer);
  }, [added]);
  return <li className="track" aria-current={active} data-kind={item.kind}>
    <button className="track-index" onClick={start} aria-label={label}>
      {active ? <span className="needle" data-playing={playing}><i/><i/><i/><i/></span> :
        <span>{String(index + 1).padStart(2, '0')}</span>}
      <Icon name={pause ? 'pause' : 'play'} size={17}/>
    </button>
    <button className="track-main" onClick={start} title={item.title}>
      <TrackArt item={item} large={grid}/>
      <span><strong>{item.title}</strong><small>{[item.artist || item.subtitle || item.category ||
        (item.kind === 'audio' ? '未知艺人' : '视频'), grid && fileSize(item.sizeBytes)].filter(Boolean).join(' · ')}</small></span>
    </button>
    <span className="track-album">{item.album || item.category || '—'}</span>
    <Badge item={item}/>
    <span className="track-time">{item.live ? 'LIVE' : item.duration > 0 ? timecode(item.duration) : '–:––'}</span>
    <div className="track-actions">
      <button className="like" aria-label={(liked ? '取消喜欢 ' : '喜欢 ') + item.title} aria-pressed={liked}
        onClick={() => favorite(item)}><Icon name="heart" size={16}/></button>
      <button title={added ? '已加入队尾' : '移到队尾'} aria-label={'添加到队尾 ' + item.title}
        onClick={() => { onAdd(item); setAdded(true); }}><Icon name={added ? 'check' : 'addqueue'} size={17}/></button>
      {canEdit(item) && <>
        <button aria-label={'编辑 ' + item.title} title="编辑信息" onClick={() => onManage({ editId: item.id })}><Icon name="pencil" size={15}/></button>
        <button aria-label={'删除 ' + item.title} title="删除" onClick={() => onManage({ deleteId: item.id })}><Icon name="trash" size={16}/></button>
      </>}
      <button className="row-play" aria-label={label} onClick={start}><Icon name={pause ? 'pause' : 'play'} size={17}/></button>
    </div>
  </li>;
}

export default function MediaShelf({ items, kind, status, categories = [], offline, onRefresh, refreshing, ...props }) {
  const [group, setGroup] = useState(kind);
  const [grid, setGrid] = useState(kind === 'video');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const selected = categories.includes(category) ? category : '';
  const [limit, setLimit] = useState(50);
  const select = id => {
    setGroup(id);
    setCategory('');
    setGrid(id === 'video');
    setLimit(50);
  };
  useEffect(() => { select(kind); setQuery(''); }, [kind]);

  const tracks = useMemo(() => {
    const search = query.trim().toLowerCase();
    return items.filter(item => (!selected || item.category === selected) && matches(item, group, props.favorites) && (!search ||
      [item.title, item.artist, item.album, item.category, item.subtitle, item.format]
        .join(' ').toLowerCase().includes(search)));
  }, [items, group, selected, query, props.favorites]);

  return <section className="library" aria-label="媒体库">
    <header className="library-head">
      <h2>资料库 <em>Library</em></h2>
      <div className="filters" aria-label="曲库分类">
        {filters.map(([id, name]) => <button key={id} onClick={() => select(id)} aria-pressed={id === group}>{name}</button>)}
        {!!categories.length && <select aria-label="曲库分类" value={selected}
          onChange={e => { setCategory(e.target.value); setLimit(50); }}>
          <option value="">全部分类</option>
          {categories.map(name => <option key={name}>{name}</option>)}
        </select>}
      </div>
      <div className="library-tools">
        <label><Icon name="search" size={16}/><input type="search" value={query} aria-label="搜索曲库"
          placeholder="歌曲、艺人、专辑" onChange={event => { setLimit(50); setQuery(event.target.value); }}/></label>
        <div role="group" aria-label="显示方式">
          <button title="列表视图" aria-label="列表视图" aria-pressed={!grid} onClick={() => setGrid(false)}><Icon name="list" size={18}/></button>
          <button title="网格视图" aria-label="网格视图" aria-pressed={grid} onClick={() => setGrid(true)}><Icon name="grid" size={17}/></button>
        </div>
        <button aria-label="刷新曲库" title="刷新曲库" className="reload" disabled={refreshing} onClick={onRefresh}><Icon name="refresh" size={16}/></button>
      </div>
    </header>
    <p className="mobile-status">{status ? (status.ffmpegReady ? 'FFmpeg 就绪' : 'FFmpeg 未就绪') +
      ' · ' + status.bandwidthMbps + ' Mbps ABR' + (status.transcoding ? ' · 转码中 ' + status.transcoding : '')
      : offline ? '离线试听 · 3 Mbps 省流模式' : '曲库在线 · 3 Mbps'}</p>
    {!!tracks.length && !grid && <div className="track table-head" aria-hidden="true">
      <span>#</span><span>标题 / 艺人</span><span className="track-album">专辑</span>
      <span className="shelf-tags">音质</span><span className="track-time">时长</span><span>操作</span>
    </div>}
    <ol className={grid ? 'track-grid' : 'track-list'}>
      {tracks.slice(0, limit).map((item, index) =>
        <LibraryItem {...props} key={item.id} item={item} index={index} grid={grid}/>)}
    </ol>
    {tracks.length > limit && <button className="more-tracks" onClick={() => setLimit(n => n + 50)}>加载更多</button>}
    {!tracks.length && <div className="no-results" role="status">
      <p>{query ? '没有匹配的媒体' : group === 'liked' ? '点击爱心即可收藏曲目' : '这个分类还没有内容'}</p>
      <button onClick={() => { setQuery(''); select('all'); }}>查看全部</button>
      <button onClick={props.onOpen}>上传 / 网盘</button>
    </div>}
  </section>;
}
