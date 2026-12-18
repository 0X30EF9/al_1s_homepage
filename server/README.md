# AL-1S Cinema backend

The service listens on `127.0.0.1:8090`. It uses Node 20 built-ins and the system
`ffmpeg` and `ffprobe` binaries. No npm installation is needed. Run one instance
per catalog so concurrent mutations share the same write queue.

## Ubuntu deployment

Install the files in `/var/www/myhomepage/server`. The systemd unit runs as
`www-data`. Create the two data directories before starting the service.

```sh
sudo mkdir -p /var/www/media-vault /var/www/media-cache
sudo chown -R www-data:www-data /var/www/media-vault /var/www/media-cache
sudo chmod 0750 /var/www/media-vault /var/www/media-cache
sudo install -m 0644 /var/www/myhomepage/server/al1s-media.service /etc/systemd/system/al1s-media.service
```

Create `/etc/al1s-media.env` with mode `0600` and root ownership. Set
`MEDIA_ADMIN_KEY` to a long random secret **before exposing the API**. Admins
can download URLs and connect to private NAS addresses. Connector credentials
are stored in plaintext in the vault's `.connectors.json` with mode `0600`.
Keep this file, the catalog, cache root and upload sessions outside the web root.

```ini
MEDIA_ADMIN_KEY=REPLACE_WITH_A_RANDOM_SECRET
USE_X_ACCEL=1
MAX_UPLOAD_MB=1024
```

If you change storage locations, update the unit's `ReadWritePaths` and
the Nginx aliases as well. With the default locations use the following
locations inside the HTTPS server block. Keep the trailing slashes on the
API mapping. [Nginx handles the internal redirect](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_ignore_headers)
and serves ranges from the vault. Leave the internal location inaccessible
to direct browser requests.

```nginx
sendfile on;

location ^~ /media-api/ {
    proxy_pass http://127.0.0.1:8090/api/;
    proxy_http_version 1.1;
    proxy_request_buffering off;
    proxy_buffering off;
    client_max_body_size 1024m;
}
location ^~ /media-vault-internal/ {
    internal;
    alias /var/www/media-vault/;
    disable_symlinks on;
}
location ^~ /media-audio/ {
    alias /var/www/media-cache/audio/;
    disable_symlinks on;
    types { audio/mp4 m4a; }
    expires 1d;
}
location ^~ /media-hls/ {
    alias /var/www/media-cache/hls/;
    disable_symlinks on;
    types { application/vnd.apple.mpegurl m3u8; video/mp2t ts; }
    expires 1d;
}
location ^~ /media-thumbs/ {
    alias /var/www/media-cache/thumbs/;
    disable_symlinks on;
    types { image/webp webp; }
    expires 1d;
}
```

Run `sudo nginx -t` before reloading Nginx. After installing the unit, run
`sudo systemctl daemon-reload` and `sudo systemctl enable --now al1s-media`.
Check `/media-api/system/status` and test a range through Nginx. With
`USE_X_ACCEL=1`, a direct request to the Node original stream endpoint returns
an empty 200 with a redirect header. For local Node-only development set
`USE_X_ACCEL=0` and `API_PREFIX=/api`. Node then serves originals, the three
cache URL prefixes, and the equivalent `/api/cache/{audio,hls,thumbs}/...` routes.

## Playback and imports

* Use `variants[0].url` to start audio at 96 kbps when available. The next
  AAC choice is 192 kbps. `streamUrl` stays the original. For video use
  `hlsUrl` when populated. Poll the library with its ETag while items are
  queued or processing. Each scan also discovers new vault files.
* The queue prioritizes audio between jobs, processes one file at a time and
  reserves 512 MiB of free cache space. Ready and failed probes are keyed by
  file size and modification time. After correcting a transcode failure or
  removing cached renditions, update the original's mtime to request a rebuild.
* Uploads and downloads run a short FFprobe check before publication. The
  201 response includes available tags and audio properties while encoding
  continues in the background. A missing or unsuccessful probe falls back to
  the filename. During library scans, old catalog probes are upgraded to
  version 2 in the background without rebuilding existing renditions.
* Nonblank user fields take priority over tags, then filename and cloud folder
  names. Blank form fields are ignored at upload. Sending an empty string
  through `PATCH /api/items/:id` deliberately clears that field across restarts.
* Use `X-Admin-Key` for all writes and private connector operations. Initialize
  chunk uploads with the file size and number of parts. Keep the returned
  upload ID and retry the same zero-based index with the same bytes as needed.
  Each PUT accepts up to 1 MiB. Completion requires all parts and the exact
  declared size. Incomplete sessions stay on disk for resume across restarts.
  Allow space for both the chunks and the assembled file during completion.
* Lyrics POST bodies are raw UTF-8 LRC text up to 256 KiB. Uploaded lyrics
  take precedence over a sibling `.lrc`. Both vault and remote IDs work.
* WebDAV and Alist proxy only paths mounted in the library. Remove a mounted
  item to revoke its proxy URL. S3-compatible mounts use public object URLs.
  Private S3 signing and custom webhook browsing are reserved for future work.

## Discovery and enrichment

All paths below use the Node `/api` prefix. Use `/media-api` through Nginx.

| Public GET | Behavior |
| --- | --- |
| `/api/discover/tracks?q=&genre=&limit=24` | Search library audio, Deezer, iTunes CN and Audius. Leave `q` empty to browse by genre or see trending tracks. |
| `/api/discover/radio?q=&tag=&country=&limit=24` | Search Radio Browser mirrors for HTTPS stations. |
| `/api/lyrics/search?title=&artist=&album=&duration=` | Return LRCLIB text or 404. Accepts `q` as an alternative to `title`. |
| `/api/lyrics/:id` | Read cached or sibling lyrics. For audio without local lyrics, request LRCLIB and save successful results under `CACHE_DIR/lyrics`. |

Discovery returns at most 40 items. Text searches check the current library
by title, artist, album and filename. Simplified and Traditional spellings
match. Library tracks appear first. For duplicate titles by the same artist,
library copies take precedence over Audius, then previews with cover art.
Online results are cached separately for each provider. If every provider
fails, track search still returns library matches with `degraded: true`.

The default feed alternates Deezer chart entries and Audius trending tracks.
Genre chips search both pop catalogs and use Audius trending where supported.
`华语` and `Mandopop` use Deezer and iTunes CN. The browser plays provider
URLs directly. Deezer and iTunes clips have `preview: true`, a 30-second
duration and a `试听` variant. [Apple's promotional usage terms](https://performance-partners.apple.com/search-api)
require streaming iTunes previews with attribution and a nearby linked
store badge. Keep preview audio out of the vault and playback cache.

To save a full remote track with
`POST /api/streams`, pass its `streamUrl` as `url` and include `title`, `kind`,
`format`, `live` and any available artist, album, poster and duration fields.

Send JSON and the `X-Admin-Key` header for these POST requests.

* `/api/metadata/lookup` accepts `title`, `artist`, `album`, `duration` in seconds
  and `filename`. It returns up to eight ranked matches. If neither iTunes
  nor MusicBrainz produces a score of at least 70, it also searches LRCLIB.
* `/api/items/:id/enrich` accepts a selected `candidate` or automatically uses
  the top result at a score of 70 or higher out of 100. Existing covers stay
  in place unless `overwritePoster` is true. Set `auto` to false without a
  candidate to look up lyrics alone. A conflicting edit returns HTTP 409.
* `/api/library/enrich` with `{}` fills gaps in vault audio missing artist or
  album. Pass `ids` to target specific vault or remote audio items. With
  explicit IDs, set `onlyMissing` to true to keep existing fields. A batch
  processes up to 30 eligible tracks sequentially. `skippedCount` includes
  eligible tracks beyond the cap and tracks with no changes.

MusicBrainz searches both Chinese scripts in one query and requires both
the title and artist when supplied. LRCLIB retries an unsuccessful lyrics
search or an empty metadata search once if a Traditional spelling differs.
Matching treats `飛車` and `飞车` as equivalent and favors the input script
on ties. The selected provider's spelling and lyrics are preserved.
Character conversion uses a local [Unihan](https://www.unicode.org/reports/tr38/)
table with preferred spellings for ambiguous characters. See the
[Unicode license](UNICODE-LICENSE.txt).

Lookups send song details to the configured services. Media files stay on
their original hosts. Each server caches up to 200 lookups for five minutes,
with a one-hour lifetime for confirmed lyrics misses. To override providers,
set `AUDIUS_BASE`, `DEEZER_BASE`, `RADIO_BASES` (comma-separated), `LRCLIB_BASE`, `ITUNES_BASE`,
`MUSICBRAINZ_BASE` or `COVER_ART_BASE`. The corresponding `createMediaServer`
options are `audiusBase`, `deezerBase`, `radioBases` (array), `lrclibBase`, `itunesBase`,
`musicbrainzBase` and `coverArtBase`.

## Verification

Run `node --test server/media-server.test.mjs` from the project root.
The default suite uses temporary vaults and loopback servers for WebDAV
and all discovery, metadata and lyrics providers.
On an encoder host, `AL1S_TEST_FFMPEG=1 node --test server/media-server.test.mjs`
also checks real FLAC, MP3, M4A, OGG and WAV uploads, including raw GBK ID3v1
tags. It verifies cache migration, album art, AAC output and two HLS videos.
