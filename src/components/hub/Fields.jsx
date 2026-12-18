import Icon from '../Icon';

export function fields(event) {
  event.preventDefault();
  const entries = new FormData(event.currentTarget);
  return Object.fromEntries(Array.from(entries, ([name, value]) =>
    [name, /password|token|secretAccessKey/.test(name) ? value : value.trim()]));
}

export function Metadata({ item, onChange, titleOnly = false, required = false, autoParse = false }) {
  const placeholder = autoParse ? '自动解析' : undefined;
  return <div className="md-fields" onChange={onChange}>
    <label>标题
      <input name="title" defaultValue={item?.title} required={required}
        pattern={required ? '.*\\S.*' : undefined} placeholder={required ? undefined : placeholder || '选填'} />
    </label>
    {!titleOnly && <>
      <label>艺术家<input name="artist" defaultValue={item?.artist} placeholder={placeholder} /></label>
      <label>专辑<input name="album" defaultValue={item?.album} placeholder={placeholder} /></label>
      <label>分类<input name="category" defaultValue={item?.category} /></label>
    </>}
  </div>;
}

export function UrlField({ label, placeholder = '媒体链接' }) {
  return <label>{label}
    <span className="md-url">
      <Icon name="link" size={16} />
      <input name="url" type="url" required placeholder={placeholder} aria-label={label || '媒体链接'}
        autoComplete="off" autoCapitalize="none" spellCheck="false" />
    </span>
  </label>;
}

export async function readLrc(file) {
  if (!/\.lrc$/i.test(file.name) || !file.size) throw new Error('无效的 LRC 文件');
  const text = (await file.text()).trim();
  if (!text) throw new Error('歌词为空');
  if (text.includes('\uFFFD')) throw new Error('请使用 UTF-8 歌词');
  return text;
}

export function ConfirmRemove({ children, onCancel, onConfirm }) {
  return <div className="md-actions md-delete">
    <p>{children}</p>
    <button type="button" onClick={onCancel}>取消</button>
    <button type="button" className="md-danger" onClick={onConfirm}>确认删除</button>
  </div>;
}
