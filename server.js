const express = require('express');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { execFileSync, spawn } = require('child_process');
const srt2vtt = require('srt-to-vtt');
const https = require('https');
const http = require('http');
const Database = require('better-sqlite3');

const app = express();
const PORT = 3000;
const HOST = '0.0.0.0';
const CONTENT_DIR = path.join(__dirname, 'content');
const MOVIES_DIR = path.join(CONTENT_DIR, 'Movies');
const SERIES_DIR = path.join(CONTENT_DIR, 'Series');
const VIDEO_FILE_REGEX = /\.(mp4|mkv|avi|webm|mov|m4v)$/i;
const SUBTITLE_FILE_REGEX = /\.(srt|vtt|ass|ssa)$/i;
const RESERVED_CONTENT_FOLDERS = new Set(['Movies', 'Series']);
const BROWSER_SAFE_AUDIO_CODECS = new Set(['aac', 'mp3', 'opus', 'vorbis', 'flac', 'pcm_s16le', 'pcm_s24le', 'alac']);
const OPENSUBTITLES_KEY = 'l6ItlGbaw6DLsKu8ypSj24EkAqxNHX7z';
const SUBDL_KEY = 'LHbvv4RWSAytzYVJUf4aObJ7B4XVWnAl';

app.use(express.static(path.join(__dirname, 'public')));
app.use(express.json());

// --- SQLite Database ---
const db = new Database(path.join(__dirname, 'califlix.db'));
db.pragma('journal_mode = WAL');

db.exec(`
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS movie_info (
    movie_id TEXT PRIMARY KEY,
    title TEXT,
    year TEXT,
    imdb_rating REAL,
    runtime TEXT,
    genre TEXT,
    director TEXT,
    actors TEXT,
    plot TEXT,
    mpaa_rating TEXT,
    language TEXT,
    country TEXT,
    updated_at INTEGER
  );

  CREATE TABLE IF NOT EXISTS progress (
    movie_id TEXT PRIMARY KEY,
    position INTEGER NOT NULL DEFAULT 0,
    duration INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER
  )
`);

function getSetting(key) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : null;
}

function setSetting(key, value) {
  db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(key, typeof value === 'string' ? value : JSON.stringify(value));
  return value;
}

function getSettingsJSON(key) {
  const raw = getSetting(key);
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { return raw; }
}

const DEFAULT_SUBTITLE_SETTINGS = {
  fontSize: 18,
  fontColor: '#ffffff',
  bgColor: '#000000',
  bgOpacity: 75,
  outlineColor: '#000000',
  outlineWidth: 0,
  position: 'bottom',
};

// API: Get all settings or a specific one
app.get('/api/settings', (req, res) => {
  const key = req.query.key;
  if (key) {
    let val = getSettingsJSON(key);
    if (!val && key === 'subtitle') val = DEFAULT_SUBTITLE_SETTINGS;
    return res.json({ key, value: val });
  }
  const rows = db.prepare('SELECT key, value FROM settings').all();
  const settings = {};
  for (const row of rows) {
    try { settings[row.key] = JSON.parse(row.value); } catch { settings[row.key] = row.value; }
  }
  if (!settings.subtitle) settings.subtitle = DEFAULT_SUBTITLE_SETTINGS;
  res.json(settings);
});

// API: Update a setting
app.put('/api/settings/:key', (req, res) => {
  const key = req.params.key;
  const value = req.body.value;
  if (value === undefined) return res.status(400).json({ error: 'value is required' });
  setSetting(key, value);
  res.json({ ok: true, key, value });
});

function getMimeType(filename) {
  const ext = path.extname(filename).toLowerCase();
  const types = {
    '.mp4': 'video/mp4', '.m4v': 'video/mp4',
    '.mkv': 'video/x-matroska', '.webm': 'video/webm',
    '.avi': 'video/x-msvideo', '.mov': 'video/quicktime',
  };
  return types[ext] || 'video/mp4';
}

function getLanAddress() {
  const interfaces = os.networkInterfaces();

  for (const config of Object.values(interfaces)) {
    for (const address of config || []) {
      if (address.family === 'IPv4' && !address.internal) {
        return address.address;
      }
    }
  }

  return null;
}

const mediaProbeCache = new Map();

function getMediaProbe(videoPath) {
  if (mediaProbeCache.has(videoPath)) return mediaProbeCache.get(videoPath);

  try {
    const output = execFileSync('ffprobe', [
      '-v', 'error',
      '-show_streams',
      '-of', 'json',
      videoPath,
    ], { encoding: 'utf8' });

    const parsed = JSON.parse(output);
    mediaProbeCache.set(videoPath, parsed);
    return parsed;
  } catch {
    return null;
  }
}

function getPlaybackStrategy(videoPath) {
  const extension = path.extname(videoPath).toLowerCase();
  const probe = getMediaProbe(videoPath);
  const audioStream = probe?.streams?.find((stream) => stream.codec_type === 'audio');
  const audioCodec = audioStream?.codec_name || null;

  const needsTranscode = extension === '.mkv' && audioCodec && !BROWSER_SAFE_AUDIO_CODECS.has(audioCodec);

  return {
    audioCodec,
    needsTranscode,
  };
}

function streamWithCompatibleAudio(videoPath, res, req) {
  const ffmpegArgs = [
    '-i', videoPath,
    '-map', '0:v:0',
    '-map', '0:a:0?',
    '-c:v', 'copy',
    '-c:a', 'aac',
    '-ac', '2',
    '-b:a', '192k',
    '-movflags', 'frag_keyframe+empty_moov+faststart',
    '-f', 'mp4',
    'pipe:1',
  ];

  const ffmpeg = spawn('ffmpeg', ffmpegArgs, {
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  res.writeHead(200, {
    'Content-Type': 'video/mp4',
    'Cache-Control': 'no-store',
  });

  ffmpeg.stdout.pipe(res);

  ffmpeg.stderr.on('data', () => {});
  ffmpeg.on('error', () => {
    if (!res.headersSent) res.status(500).end('ffmpeg failed');
  });
  ffmpeg.on('close', (code) => {
    if (code !== 0 && !res.writableEnded) {
      res.end();
    }
  });

  req.on('close', () => {
    if (!ffmpeg.killed) ffmpeg.kill('SIGTERM');
  });
}

function safeDecodeURIComponent(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function encodeToken(value) {
  return Buffer.from(value, 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function decodeToken(value) {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  return Buffer.from(padded, 'base64').toString('utf8');
}

function isVisibleDirectory(entry) {
  return entry.isDirectory() && !entry.name.startsWith('.');
}

function isVideoFile(filename) {
  return VIDEO_FILE_REGEX.test(filename);
}

function isSubtitleFile(filename) {
  return SUBTITLE_FILE_REGEX.test(filename);
}

function normalizeDisplayName(value) {
  return value
    .replace(/[._]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseTitleAndYear(name) {
  const match = name.match(/^(.+?)(?:\s*\((\d{4})\))?$/);
  return {
    title: match ? match[1].trim() : name,
    year: match ? match[2] || '' : '',
  };
}

function normalizeFilenameStem(filename) {
  return path.parse(filename).name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '');
}

function findSubtitleForVideo(files, videoFile) {
  const subtitleFiles = files.filter(isSubtitleFile);
  if (subtitleFiles.length === 0) return null;

  const videoStem = normalizeFilenameStem(videoFile);
  const exactMatch = subtitleFiles.find((file) => normalizeFilenameStem(file) === videoStem);
  if (exactMatch) return exactMatch;

  return subtitleFiles.length === 1 ? subtitleFiles[0] : null;
}

function parseEpisodeInfo(filename, index = 0) {
  const stem = path.parse(filename).name;
  const match = stem.match(/^(?:S)?(\d{1,2})\s*[xXeE]\s*(\d{1,2})[\s._-]*(.*)$/i);
  const season = match ? parseInt(match[1], 10) : null;
  const episode = match ? parseInt(match[2], 10) : index + 1;
  const title = normalizeDisplayName(match ? match[3] || '' : stem) || `Episodio ${episode}`;
  const label = season !== null
    ? `T${String(season).padStart(2, '0')} · E${String(episode).padStart(2, '0')}`
    : `Episodio ${episode}`;

  return { season, episode, title, label };
}

function compareEpisodes(a, b) {
  const episodeA = parseEpisodeInfo(a);
  const episodeB = parseEpisodeInfo(b);

  if (episodeA.season !== null && episodeB.season !== null) {
    const seasonDiff = episodeA.season - episodeB.season;
    if (seasonDiff !== 0) return seasonDiff;

    const episodeDiff = episodeA.episode - episodeB.episode;
    if (episodeDiff !== 0) return episodeDiff;
  }

  return a.localeCompare(b, 'es', { sensitivity: 'base', numeric: true });
}

function encodeSeriesId(seriesFolder) {
  return `series:${encodeToken(seriesFolder)}`;
}

function decodeSeriesId(seriesId) {
  if (!seriesId.startsWith('series:')) return null;
  try {
    return decodeToken(seriesId.slice('series:'.length));
  } catch {
    return null;
  }
}

function encodeEpisodeId(seriesFolder, videoFile) {
  return `episode:${encodeToken(JSON.stringify({ seriesFolder, videoFile }))}`;
}

function decodeEpisodeId(episodeId) {
  if (!episodeId.startsWith('episode:')) return null;
  try {
    return JSON.parse(decodeToken(episodeId.slice('episode:'.length)));
  } catch {
    return null;
  }
}

function readDirectoryEntries(dirPath) {
  if (!fs.existsSync(dirPath)) return [];
  return fs.readdirSync(dirPath, { withFileTypes: true });
}

function listMovies() {
  const movies = new Map();
  const sourceDirs = [];

  if (fs.existsSync(MOVIES_DIR)) sourceDirs.push(MOVIES_DIR);
  if (fs.existsSync(CONTENT_DIR)) sourceDirs.push(CONTENT_DIR);

  for (const sourceDir of sourceDirs) {
    const entries = readDirectoryEntries(sourceDir);

    for (const entry of entries) {
      if (!isVisibleDirectory(entry)) continue;
      if (sourceDir === CONTENT_DIR && RESERVED_CONTENT_FOLDERS.has(entry.name)) continue;
      if (movies.has(entry.name)) continue;

      const folderPath = path.join(sourceDir, entry.name);
      const files = fs.readdirSync(folderPath);
      const videoFile = files.find(isVideoFile);
      if (!videoFile) continue;

      const subtitleFile = findSubtitleForVideo(files, videoFile);
      const { title, year } = parseTitleAndYear(entry.name);

      movies.set(entry.name, {
        id: entry.name,
        type: 'movie',
        folder: entry.name,
        title,
        year,
        videoFile,
        subtitleFile: subtitleFile || null,
      });
    }
  }

  return [...movies.values()].sort((a, b) =>
    a.title.localeCompare(b.title, 'es', { sensitivity: 'base', numeric: true })
  );
}

function listSeries() {
  const series = [];

  if (!fs.existsSync(SERIES_DIR)) return series;

  for (const entry of readDirectoryEntries(SERIES_DIR)) {
    if (!isVisibleDirectory(entry)) continue;

    const folderPath = path.join(SERIES_DIR, entry.name);
    const files = fs.readdirSync(folderPath);
    const episodeFiles = files.filter(isVideoFile).sort(compareEpisodes);
    if (episodeFiles.length === 0) continue;

    const { title, year } = parseTitleAndYear(entry.name);
    const seriesId = encodeSeriesId(entry.name);
    const episodes = episodeFiles.map((videoFile, index) => {
      const info = parseEpisodeInfo(videoFile, index);
      return {
        id: encodeEpisodeId(entry.name, videoFile),
        type: 'episode',
        seriesId,
        seriesTitle: title,
        title: info.title,
        label: info.label,
        playerTitle: `${title} · ${info.label}${info.title ? ` · ${info.title}` : ''}`,
        season: info.season,
        episode: info.episode,
        videoFile,
        subtitleFile: findSubtitleForVideo(files, videoFile),
      };
    });

    const seasonCount = new Set(episodes.map((episode) => episode.season).filter((season) => season !== null)).size || 1;

    series.push({
      id: seriesId,
      type: 'series',
      folder: entry.name,
      title,
      year,
      seasonCount,
      episodeCount: episodes.length,
      episodes,
    });
  }

  return series.sort((a, b) =>
    a.title.localeCompare(b.title, 'es', { sensitivity: 'base', numeric: true })
  );
}

function getCatalog() {
  const movies = listMovies();
  const series = listSeries();
  return {
    movies,
    series,
    counts: {
      movies: movies.length,
      series: series.length,
      total: movies.length + series.length,
    },
  };
}

function resolveMovieFolder(movieId) {
  const folder = safeDecodeURIComponent(movieId);
  const candidates = [path.join(MOVIES_DIR, folder), path.join(CONTENT_DIR, folder)];

  for (const folderPath of candidates) {
    if (!fs.existsSync(folderPath)) continue;
    if (!fs.statSync(folderPath).isDirectory()) continue;
    return { id: folder, folder, folderPath, type: 'movie' };
  }

  return null;
}

function resolveSeriesFolder(seriesId) {
  const folder = decodeSeriesId(safeDecodeURIComponent(seriesId));
  if (!folder) return null;

  const folderPath = path.join(SERIES_DIR, folder);
  if (!fs.existsSync(folderPath) || !fs.statSync(folderPath).isDirectory()) return null;

  return { id: encodeSeriesId(folder), folder, folderPath, type: 'series' };
}

function resolveMediaItem(mediaId) {
  const decodedId = safeDecodeURIComponent(mediaId);
  const movie = resolveMovieFolder(decodedId);

  if (movie) {
    const files = fs.readdirSync(movie.folderPath);
    const videoFile = files.find(isVideoFile);
    if (!videoFile) return null;

    return {
      ...movie,
      mediaType: 'movie',
      title: parseTitleAndYear(movie.folder).title,
      videoFile,
      videoPath: path.join(movie.folderPath, videoFile),
      subtitleFile: findSubtitleForVideo(files, videoFile),
    };
  }

  const episode = decodeEpisodeId(decodedId);
  if (!episode) return null;

  const folderPath = path.join(SERIES_DIR, episode.seriesFolder);
  if (!fs.existsSync(folderPath) || !fs.statSync(folderPath).isDirectory()) return null;

  const videoPath = path.join(folderPath, episode.videoFile);
  if (!fs.existsSync(videoPath)) return null;

  const files = fs.readdirSync(folderPath);
  const show = parseTitleAndYear(episode.seriesFolder);
  const info = parseEpisodeInfo(episode.videoFile);

  return {
    id: decodedId,
    folder: episode.seriesFolder,
    folderPath,
    type: 'episode',
    mediaType: 'episode',
    title: info.title,
    playerTitle: `${show.title} · ${info.label}${info.title ? ` · ${info.title}` : ''}`,
    videoFile: episode.videoFile,
    videoPath,
    subtitleFile: findSubtitleForVideo(files, episode.videoFile),
  };
}

function resolvePosterFolder(contentId) {
  const decodedId = safeDecodeURIComponent(contentId);
  return resolveSeriesFolder(decodedId) || resolveMovieFolder(decodedId);
}

// --- Utility: download a URL to a file ---
function downloadFile(url, dest) {
  return new Promise((resolve, reject) => {
    const proto = url.startsWith('https') ? https : http;
    const request = proto.get(url, { headers: { 'User-Agent': 'Mozilla/5.0' } }, (response) => {
      // Follow redirects
      if (response.statusCode >= 300 && response.statusCode < 400 && response.headers.location) {
        return downloadFile(response.headers.location, dest).then(resolve).catch(reject);
      }
      if (response.statusCode !== 200) return reject(new Error(`HTTP ${response.statusCode}`));
      const file = fs.createWriteStream(dest);
      response.pipe(file);
      file.on('finish', () => file.close(resolve));
      file.on('error', reject);
    });
    request.on('error', reject);
    request.setTimeout(10000, () => { request.destroy(); reject(new Error('timeout')); });
  });
}

// --- Utility: search DuckDuckGo images ---
async function searchDDGImage(query) {
  // Step 1: get vqd token
  const tokenUrl = `https://duckduckgo.com/?q=${encodeURIComponent(query)}`;
  const html = await new Promise((resolve, reject) => {
    https.get(tokenUrl, { headers: { 'User-Agent': 'Mozilla/5.0' } }, (res) => {
      let data = '';
      res.on('data', c => data += c);
      res.on('end', () => resolve(data));
    }).on('error', reject);
  });

  const vqdMatch = html.match(/vqd=['"]([^'"]+)['"]/);
  if (!vqdMatch) return null;
  const vqd = vqdMatch[1];

  // Step 2: fetch image results
  const imgUrl = `https://duckduckgo.com/i.js?l=us-en&o=json&q=${encodeURIComponent(query)}&vqd=${vqd}&f=size:Medium,type:photo`;
  const imgData = await new Promise((resolve, reject) => {
    https.get(imgUrl, { headers: { 'User-Agent': 'Mozilla/5.0' } }, (res) => {
      let data = '';
      res.on('data', c => data += c);
      res.on('end', () => {
        try { resolve(JSON.parse(data)); } catch { resolve(null); }
      });
    }).on('error', reject);
  });

  if (!imgData || !imgData.results || imgData.results.length === 0) return null;

  // Prefer taller images (poster aspect ratio) and decent size
  for (const r of imgData.results) {
    if (r.height > r.width && r.height >= 300) {
      return r.image;
    }
  }
  // Fallback to first result
  return imgData.results[0].image;
}

// --- Fetch and cache poster for a movie folder ---
async function fetchAndCachePoster(title, year, folderPath, contentType = 'movie') {
  const cachedPath = path.join(folderPath, 'poster.jpg');
  if (fs.existsSync(cachedPath)) return cachedPath;

  const query = contentType === 'series'
    ? `"${title}" ${year ? year + ' ' : ''}tv series poster official`
    : `"${title}" ${year ? year + ' ' : ''}movie poster official`;
  try {
    const imageUrl = await searchDDGImage(query);
    if (!imageUrl) return null;
    await downloadFile(imageUrl, cachedPath);
    if (fs.existsSync(cachedPath) && fs.statSync(cachedPath).size > 1000) {
      return cachedPath;
    }
    // Too small, probably broken
    fs.unlinkSync(cachedPath);
    return null;
  } catch (e) {
    if (fs.existsSync(cachedPath)) fs.unlinkSync(cachedPath);
    return null;
  }
}

// --- LLM Movie Info (OpenRouter) ---
const OPENROUTER_KEY = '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';

async function fetchMovieInfoFromLLM(title, year) {
  const prompt = `Give me info for the movie "${title}"${year ? ` (${year})` : ''}. Return ONLY valid JSON (no markdown, no code blocks, no explanation) with these fields: title, year, imdbRating (number 0-10), runtime (e.g. "102 min"), genre (comma separated), director, actors (comma separated), plot (2-3 sentences in Spanish), mpaaRating (e.g. "PG-13"), language, country`;

  return new Promise((resolve, reject) => {
    const postData = JSON.stringify({
      model: 'google/gemini-3.1-flash-lite-preview:online',
      messages: [
        { role: 'system', content: 'You are a movie database API. Respond ONLY with valid JSON, no markdown, no explanation.' },
        { role: 'user', content: prompt }
      ]
    });

    const options = {
      hostname: 'openrouter.ai',
      path: '/api/v1/chat/completions',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${OPENROUTER_KEY}`,
        'Content-Length': Buffer.byteLength(postData),
      },
    };

    const r = https.request(options, (res) => {
      let data = '';
      res.on('data', c => data += c);
      res.on('end', () => {
        try {
          const parsed = JSON.parse(data);
          const content = parsed.choices?.[0]?.message?.content;
          if (!content) return resolve(null);
          const clean = content.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
          resolve(JSON.parse(clean));
        } catch { resolve(null); }
      });
    });
    r.on('error', reject);
    r.setTimeout(30000, () => { r.destroy(); reject(new Error('LLM timeout')); });
    r.write(postData);
    r.end();
  });
}

// API: Get movie info (from SQLite cache or LLM)
app.get('/api/movie-info/:movieId', async (req, res) => {
  const movie = resolveMovieFolder(req.params.movieId);
  if (!movie) return res.status(404).json({ error: 'Movie not found' });

  const movieId = movie.folder;

  const cached = db.prepare('SELECT * FROM movie_info WHERE movie_id = ?').get(movieId);
  if (cached) return res.json(cached);

  const { title, year } = parseTitleAndYear(movieId);

  try {
    const info = await fetchMovieInfoFromLLM(title, year);
    if (!info) return res.status(404).json({ error: 'Could not fetch movie info' });

    const normalize = (val) => Array.isArray(val) ? val.join(', ') : (val || null);

    db.prepare(`
      INSERT OR REPLACE INTO movie_info (movie_id, title, year, imdb_rating, runtime, genre, director, actors, plot, mpaa_rating, language, country, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      movieId,
      info.title || title,
      String(info.year || year),
      parseFloat(info.imdbRating) || null,
      normalize(info.runtime),
      normalize(info.genre),
      normalize(info.director),
      normalize(info.actors),
      info.plot || null,
      normalize(info.mpaaRating || info.mpaa_rating),
      normalize(info.language),
      normalize(info.country),
      Date.now()
    );

    const row = db.prepare('SELECT * FROM movie_info WHERE movie_id = ?').get(movieId);
    res.json(row);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// API: Get/save playback progress
app.get('/api/progress/:movieId', (req, res) => {
  const movieId = safeDecodeURIComponent(req.params.movieId);
  const row = db.prepare('SELECT * FROM progress WHERE movie_id = ?').get(movieId);
  res.json(row || { movie_id: movieId, position: 0, duration: 0 });
});

app.put('/api/progress/:movieId', (req, res) => {
  const movieId = safeDecodeURIComponent(req.params.movieId);
  const { position, duration } = req.body;
  if (typeof position !== 'number' || typeof duration !== 'number') {
    return res.status(400).json({ error: 'position and duration required' });
  }
  db.prepare(`
    INSERT OR REPLACE INTO progress (movie_id, position, duration, updated_at)
    VALUES (?, ?, ?, ?)
  `).run(movieId, Math.round(position), Math.round(duration), Date.now());
  res.json({ ok: true });
});

// API: list local catalog (movies + series)
app.get('/api/catalog', (req, res) => {
  res.json(getCatalog());
});

// API: list only movies (legacy support)
app.get('/api/movies', (req, res) => {
  res.json(listMovies());
});

// API: list only series
app.get('/api/series', (req, res) => {
  res.json(listSeries());
});

// Stream video with range support
app.get('/api/stream/:mediaId', (req, res) => {
  const media = resolveMediaItem(req.params.mediaId);
  if (!media) return res.status(404).send('Not found');

  const videoPath = media.videoPath;
  const videoFile = media.videoFile;
  const playbackStrategy = getPlaybackStrategy(videoPath);

  if (playbackStrategy.needsTranscode) {
    return streamWithCompatibleAudio(videoPath, res, req);
  }

  const stat = fs.statSync(videoPath);
  const fileSize = stat.size;
  const range = req.headers.range;

  if (range) {
    const parts = range.replace(/bytes=/, '').split('-');
    const start = parseInt(parts[0], 10);
    const end = parts[1] ? parseInt(parts[1], 10) : fileSize - 1;
    const chunkSize = end - start + 1;

    const stream = fs.createReadStream(videoPath, { start, end });
    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${fileSize}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': chunkSize,
      'Content-Type': getMimeType(videoFile),
    });
    stream.pipe(res);
  } else {
    res.writeHead(200, {
      'Content-Length': fileSize,
      'Content-Type': getMimeType(videoFile),
    });
    fs.createReadStream(videoPath).pipe(res);
  }
});

// Serve subtitles (convert SRT to VTT on the fly)
app.get('/api/subtitles/:mediaId', (req, res) => {
  const media = resolveMediaItem(req.params.mediaId);
  if (!media) return res.status(404).send('Not found');
  if (!media.subtitleFile) return res.status(404).send('No subtitles found');

  const subPath = path.join(media.folderPath, media.subtitleFile);
  const subFile = media.subtitleFile;
  const ext = path.extname(subFile).toLowerCase();

  if (ext === '.vtt') {
    res.setHeader('Content-Type', 'text/vtt');
    fs.createReadStream(subPath).pipe(res);
  } else if (ext === '.srt') {
    res.setHeader('Content-Type', 'text/vtt');
    fs.createReadStream(subPath).pipe(srt2vtt()).pipe(res);
  } else {
    res.status(415).send('Unsupported subtitle format');
  }
});

// Serve poster: user image > cached DDG poster > 404
app.get('/api/poster/:contentId', async (req, res) => {
  const content = resolvePosterFolder(req.params.contentId);
  if (!content) return res.status(404).send('Not found');

  const folderPath = content.folderPath;

  const files = fs.readdirSync(folderPath);

  // 1. User-provided poster
  const userPoster = files.find(f =>
    /^(?!poster\.).*\.(jpg|jpeg|png|webp)$/i.test(f)
  );
  if (userPoster) {
    return res.sendFile(path.join(folderPath, userPoster));
  }

  // 2. Cached DDG poster
  const cachedPoster = path.join(folderPath, 'poster.jpg');
  if (fs.existsSync(cachedPoster)) {
    return res.sendFile(cachedPoster);
  }

  // 3. Try to fetch from DDG
  const { title, year } = parseTitleAndYear(content.folder);

  const posterPath = await fetchAndCachePoster(title, year, folderPath, content.type);
  if (posterPath) {
    return res.sendFile(posterPath);
  }

  res.status(404).send('No poster found');
});

// --- OpenSubtitles API: search & download subtitles (Spanish) ---
function opensubFetch(urlPath, redirects = 3) {
  return new Promise((resolve, reject) => {
    const options = {
      hostname: 'api.opensubtitles.com',
      path: urlPath,
      headers: {
        'Api-Key': OPENSUBTITLES_KEY,
        'User-Agent': 'Califlix v1.0',
        'Content-Type': 'application/json',
      },
    };
    https.get(options, (res) => {
      // Follow redirects
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects > 0) {
        return opensubFetch(res.headers.location, redirects - 1).then(resolve).catch(reject);
      }
      let data = '';
      res.on('data', c => data += c);
      res.on('end', () => {
        try { resolve(JSON.parse(data)); } catch { resolve(null); }
      });
    }).on('error', reject);
  });
}

function opensubPost(urlPath, payload, retries = 2) {
  return new Promise((resolve, reject) => {
    const { execFile } = require('child_process');
    const requestBody = JSON.stringify(payload);
    const args = [
      '-s',
      '-X', 'POST',
      `https://api.opensubtitles.com${urlPath}`,
      '-H', `Api-Key: ${OPENSUBTITLES_KEY}`,
      '-H', 'User-Agent: Califlix v1.0',
      '-H', 'Content-Type: application/json',
      '--data', requestBody,
    ];

    execFile('curl', args, { timeout: 15000 }, (error, stdout) => {
      if (error) {
        if (retries > 0) {
          return setTimeout(() => {
            opensubPost(urlPath, payload, retries - 1).then(resolve).catch(reject);
          }, 1200);
        }
        return reject(error);
      }

      try {
        resolve(JSON.parse(stdout));
      } catch {
        if (retries > 0) {
          return setTimeout(() => {
            opensubPost(urlPath, payload, retries - 1).then(resolve).catch(reject);
          }, 1200);
        }
        reject(new Error('Invalid OpenSubtitles response'));
      }
    });
  });
}

// --- Subdl API (fallback) ---
async function subdlSearch(title, year, lang) {
  if (!SUBDL_KEY) return [];
  // Subdl uses language names or 2-letter codes for filtering
  const langMap = { es: 'ES', en: 'EN', pt: 'PT', fr: 'FR', it: 'IT', de: 'DE' };
  const subdlLang = langMap[lang] || '';
  const query = encodeURIComponent(title);
  const yearParam = year ? `&year=${year}` : '';
  const langParam = (lang !== 'all' && subdlLang) ? `&languages=${subdlLang}` : '';
  const url = `https://api.subdl.com/api/v1/subtitles?api_key=${SUBDL_KEY}&film_name=${query}${yearParam}${langParam}&type=movie`;

  return new Promise((resolve) => {
    https.get(url, { headers: { 'User-Agent': 'Califlix v1.0' } }, (res) => {
      let data = '';
      res.on('data', c => data += c);
      res.on('end', () => {
        try {
          const parsed = JSON.parse(data);
          if (!parsed.subtitles || parsed.subtitles.length === 0) return resolve([]);
          const langNameMap = { EN: 'en', ES: 'es', SP: 'es', PT: 'pt', FR: 'fr', IT: 'it', DE: 'de', AR: 'ar' };
          const results = parsed.subtitles.slice(0, 10).map(s => ({
            id: 'subdl:' + (s.url || ''),
            language: langNameMap[s.language] || s.lang || s.language || lang,
            release: s.release_name || s.name || title,
            downloads: 0,
            from_trusted: s.hi || false,
            source: 'subdl',
            downloadUrl: s.url ? `https://dl.subdl.com${s.url}` : null,
          })).filter(r => r.downloadUrl);
          resolve(results);
        } catch { resolve([]); }
      });
    }).on('error', () => resolve([]));
  });
}

// Search subtitles for a movie (OpenSubtitles + Subdl fallback)
app.get('/api/search-subs/:movieId', async (req, res) => {
  const movie = resolveMovieFolder(req.params.movieId);
  if (!movie) return res.status(400).json({ error: 'Subtitle search is only available for movies' });

  const lang = req.query.lang || 'es';
  const { title, year } = parseTitleAndYear(movie.folder);

  try {
    // Try OpenSubtitles first
    const query = encodeURIComponent(title);
    const yearParam = year ? `&year=${year}` : '';
    const langParam = lang !== 'all' ? `&languages=${lang}` : '';
    const url = `/api/v1/subtitles?query=${query}${yearParam}${langParam}&type=movie&order_by=download_count&order_direction=desc`;
    const data = await opensubFetch(url);

    let results = [];
    if (data && data.data && data.data.length > 0) {
      results = data.data.slice(0, 15).map(item => ({
        id: String(item.attributes.files[0]?.file_id),
        language: item.attributes.language,
        release: item.attributes.release || item.attributes.feature_details?.movie_name || title,
        downloads: item.attributes.download_count,
        from_trusted: item.attributes.from_trusted,
        source: 'opensubtitles',
      })).filter(r => r.id);
    }

    // If no results from OpenSubtitles, try Subdl
    if (results.length === 0) {
      const subdlResults = await subdlSearch(title, year, lang);
      results = subdlResults;
    }

    res.json({ results });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Download a subtitle and save to movie folder
// fileId format: "12345" for OpenSubtitles, "subdl:URL" for Subdl
async function handleSubtitleDownload(req, res) {
  const movie = resolveMovieFolder(req.params.movieId);
  if (!movie) return res.status(400).json({ error: 'Subtitle downloads are only available for movies' });

  const rawFileId = req.params.fileId || req.body?.fileId || req.query.fileId;
  const fileId = rawFileId ? safeDecodeURIComponent(rawFileId) : '';
  if (!fileId) return res.status(400).json({ error: 'fileId is required' });

  const folderPath = movie.folderPath;

  const subPath = path.join(folderPath, 'subtitle_es.srt');

  try {
    if (fileId.startsWith('subdl:')) {
      // Download from Subdl (direct ZIP link)
      const subPath2 = fileId.replace('subdl:', '');
      const zipUrl = subPath2.startsWith('http') ? subPath2 : `https://dl.subdl.com${subPath2}`;
      const zipPath = path.join(folderPath, '_sub_temp.zip');
      await downloadFile(zipUrl, zipPath);
      // Extract .srt from zip
      const { execSync } = require('child_process');
      execSync(`cd "${folderPath}" && unzip -o _sub_temp.zip -d _sub_temp 2>/dev/null`, { stdio: 'ignore' });
      // Find .srt in extracted files
      const extractDir = path.join(folderPath, '_sub_temp');
      if (fs.existsSync(extractDir)) {
        const findSrt = (dir) => {
          for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
            if (f.isDirectory()) { const r = findSrt(path.join(dir, f.name)); if (r) return r; }
            if (/\.srt$/i.test(f.name)) return path.join(dir, f.name);
          }
          return null;
        };
        const srtFile = findSrt(extractDir);
        if (srtFile) fs.copyFileSync(srtFile, subPath);
        fs.rmSync(extractDir, { recursive: true, force: true });
      }
      fs.unlinkSync(zipPath);
    } else {
      // Download from OpenSubtitles
      const dlData = await opensubPost('/api/v1/download', { file_id: parseInt(fileId, 10) });

      if (!dlData || !dlData.link) {
        return res.status(400).json({ error: 'No download link returned' });
      }
      await downloadFile(dlData.link, subPath);
    }

    if (fs.existsSync(subPath) && fs.statSync(subPath).size > 100) {
      return res.json({ ok: true, file: 'subtitle_es.srt' });
    }

    res.status(400).json({ error: 'Download failed' });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
}

app.post('/api/download-sub/:movieId/:fileId', handleSubtitleDownload);
app.post('/api/download-sub/:movieId', handleSubtitleDownload);

app.listen(PORT, HOST, () => {
  const lanAddress = getLanAddress();
  console.log(`\n  🎬 Califlix running at http://localhost:${PORT}`);
  if (lanAddress) {
    console.log(`  🌐 LAN access at http://${lanAddress}:${PORT}`);
  }
  console.log('');
});
