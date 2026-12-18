import { mediaUrl } from '../api/mediaApi';

function kbps(raw) {
  const value = parseFloat(raw);
  return value > 0 ? Math.round(value >= 8000 ? value / 1000 : value) : null;
}

// A catalogue may supply a map keyed by codec/bitrate, or explicit renditions.
export function audioOptions(item) {
  if (!item) return [];
  const variants = {};
  let original = item.originalUrl || item.streamUrl;
  for (const [key, entry] of Object.entries(item.variants || {})) {
    if (!entry || entry.ready === false || /^(pending|processing|failed)$/i.test(entry.status)) continue;
    const url = typeof entry === 'string' ? entry : entry.url || entry.streamUrl || entry.src;
    if (typeof url !== 'string' || !url) continue;
    const name = [key, entry.id, entry.key, entry.quality, entry.label, entry.profile].join(' ');
    if (/original|lossless|原音/i.test(name) || entry.original) {
      original = url;
      continue;
    }
    const rate = kbps(entry.bitrateKbps ?? entry.kbps ?? entry.bitrate ?? entry.bandwidth)
      || Number(name.match(/(?:^|\D)(96|192)(?:000)?(?!\d)/)?.[1])
      || Number(url.match(/(?:^|[\/_-])(?:aac[-_]?)?(96|192)k?\.(?:aac|m4a|mp3)/i)?.[1]);
    if (rate !== 96 && rate !== 192) continue;
    variants[rate] = {
      id: String(rate), label: rate === 96 ? '极速 96k' : '高品 192k',
      url: mediaUrl(url), codec: String(entry.codec || 'AAC').toUpperCase(), kbps: rate,
    };
  }
  const options = [variants[96], variants[192]].filter(Boolean);
  if (original) {
    const codec = String(item.codec || item.format || 'audio').toUpperCase();
    options.push({
      id: 'original', label: /FLAC|WAV|ALAC|PCM/.test(codec) ? '无损原音' : '原始音质',
      url: mediaUrl(original), codec, kbps: kbps(item.bitrateKbps ?? item.kbps ?? item.bitrate),
    });
  }
  return options;
}
