import Icon from '../Icon';

export function fields(event) {
  event.preventDefault();
  const entries = new FormData(event.currentTarget);
  return Object.fromEntries(Array.from(entries, ([name, value]) =>
    [name, /password|token|secretAccessKey/.test(name) ? value : value.trim()]));
}

export function Metadata({ item, onChange, titleOnly = false, required = false }) {
  return <div className="md-fields" onChange={onChange}>
    <label>标题{!required && <small>选填</small>}
      <input name="title" defaultValue={item?.title} required={required}
        pattern={required ? '.*\\S.*' : undefined} placeholder="默认使用文件名" />
    </label>
    {!titleOnly && <>
      <label>艺术家<input name="artist" defaultValue={item?.artist} placeholder="选填" /></label>
      <label>专辑<input name="album" defaultValue={item?.album} placeholder="选填" /></label>
      <label>分类<input name="category" defaultValue={item?.category} placeholder="选填" /></label>
    </>}
  </div>;
}

export function UrlField({ label = '媒体地址', placeholder = 'https://…/track.flac' }) {
  return <label>{label}
    <span className="md-url">
      <Icon name="link" size={16} />
      <input name="url" type="url" required placeholder={placeholder}
        autoComplete="off" autoCapitalize="none" spellCheck="false" />
    </span>
  </label>;
}

export async function readLrc(file) {
  if (!/\.lrc$/i.test(file.name) || !file.size) throw new Error('请选择非空的 .lrc 歌词文件。');
  const text = (await file.text()).trim();
  if (!text || text.includes('\uFFFD')) throw new Error('请将歌词保存为 UTF-8 编码后重试。');
  return text;
}

export function ConfirmRemove({ children, onCancel, onConfirm }) {
  return <div className="md-actions md-delete">
    <p>{children}</p>
    <button type="button" onClick={onCancel}>取消</button>
    <button type="button" className="md-danger" onClick={onConfirm}>确认删除</button>
  </div>;
}
