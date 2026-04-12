(function () {
  'use strict';

  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => document.querySelectorAll(sel);

  const state = {
    catalog: {
      movies: [],
      series: [],
      counts: { movies: 0, series: 0, total: 0 },
    },
    activeFilter: 'all',
    currentMovie: null,
    controlsTimeout: null,
    indicatorTimeout: null,
    skipIndicatorTimeout: null,
    centerBtnTimeout: null,
    nextEpisodeTimeout: null,
    nextEpisodeCountdown: null,
    isSeeking: false,
    wasPausedBeforeSeek: false,
    subtitlesVisible: false,
    subSettingsOpen: false,
    detailMovie: null,
    detailPrimaryAction: null,
    activeSeason: null,
    resumePosition: 0,
    progressInterval: null,
    subtitleSettings: {
      fontSize: 24,
      fontColor: '#ffffff',
      bgColor: '#000000',
      bgOpacity: 75,
      outlineColor: '#000000',
      outlineWidth: 0,
      position: 'bottom',
    },
  };

  const els = {};

  function cacheElements() {
    els.loadingScreen = $('#loading-screen');
    els.movieGrid = $('#movie-grid');
    els.movieCount = $('#movie-count');
    els.catalogSummary = $('#catalog-summary');
    els.catalogFilters = $$('#catalog-filters .catalog-filter');
    els.browseView = $('#browse-view');
    els.playerView = $('#player-view');
    els.netflixPlayer = $('#netflix-player');
    els.video = $('#video-player');
    els.playerLoading = $('#player-loading');
    els.nextEpisodeOverlay = $('#next-episode-overlay');
    els.nextEpisodeTitle = $('#next-episode-title');
    els.nextEpisodeMeta = $('#next-episode-meta');
    els.nextEpisodeCountdown = $('#next-episode-countdown');
    els.nextEpisodePlayBtn = $('#next-episode-play-btn');
    els.nextEpisodeCancelBtn = $('#next-episode-cancel-btn');
    els.centerPlayBtn = $('#center-play-btn');
    els.centerPlayIcon = $('#center-play-icon');
    els.centerPauseIcon = $('#center-pause-icon');
    els.playerBackBtn = $('#player-back-btn');
    els.playerTitle = $('#player-title');
    els.progressContainer = $('#progress-container');
    els.progressTrack = $('#progress-track');
    els.progressBuffer = $('#progress-buffer');
    els.progressPlayed = $('#progress-played');
    els.progressScrubber = $('#progress-scrubber');
    els.timeTooltip = $('#time-tooltip');
    els.playPauseBtn = $('#play-pause-btn');
    els.playIcon = $('#play-icon');
    els.pauseIcon = $('#pause-icon');
    els.skipBackBtn = $('#skip-back-btn');
    els.skipForwardBtn = $('#skip-forward-btn');
    els.muteBtn = $('#mute-btn');
    els.volumeHighIcon = $('#volume-high-icon');
    els.volumeLowIcon = $('#volume-low-icon');
    els.volumeMuteIcon = $('#volume-mute-icon');
    els.volumeSlider = $('#volume-slider');
    els.volumeLevel = $('#volume-level');
    els.currentTime = $('#current-time');
    els.duration = $('#duration');
    els.subtitleBtn = $('#subtitle-btn');
    els.fullscreenBtn = $('#fullscreen-btn');
    els.fullscreenIcon = $('#fullscreen-icon');
    els.exitFullscreenIcon = $('#exit-fullscreen-icon');
    els.skipIndicatorBack = $('#skip-indicator-back');
    els.skipIndicatorForward = $('#skip-indicator-forward');
    els.playerIndicator = $('#player-indicator');
    els.volumeIndicator = $('#volume-indicator');
    els.indicatorIcon = $('#indicator-icon');
    els.indicatorText = $('#indicator-text');
    els.skipIndicatorText = $('#skip-indicator-text');
    els.subtitleSettingsBtn = $('#subtitle-settings-btn');
    els.subSettingsPanel = $('#sub-settings-panel');
    els.subSettingsClose = $('#sub-settings-close');
    els.subSettingsPreview = $('#sub-settings-preview');
    els.subBgOpacity = $('#sub-bg-opacity');
    els.subBgOpacityValue = $('#sub-bg-opacity-value');
    els.movieDetail = $('#movie-detail');
    els.detailBackdropImg = $('#detail-backdrop-img');
    els.detailPosterImg = $('#detail-poster-img');
    els.detailCloseBtn = $('#detail-close-btn');
    els.detailEyebrow = $('#detail-eyebrow');
    els.detailTitle = $('#detail-title');
    els.detailMeta = $('#detail-meta');
    els.detailPlayBtn = $('#detail-play-btn');
    els.detailPlayBtnLabel = $('#detail-play-btn span');
    els.detailPlot = $('#detail-plot');
    els.detailCredits = $('#detail-credits');
    els.detailLoading = $('#detail-loading');
    els.detailResumeBtn = $('#detail-resume-btn');
    els.detailResumeTime = $('#detail-resume-time');
    els.detailRestartBtn = $('#detail-restart-btn');
    els.detailSeasonSection = $('#detail-season-section');
    els.detailSeasonFilters = $('#detail-season-filters');
    els.detailEpisodeSection = $('#detail-episode-section');
    els.detailEpisodeList = $('#detail-episode-list');
  }

  function encodePathId(id) {
    return encodeURIComponent(id);
  }

  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (char) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    }[char]));
  }

  function pluralize(count, singular, plural) {
    return `${count} ${count === 1 ? singular : plural}`;
  }

  function getAllItems() {
    return [...state.catalog.series, ...state.catalog.movies];
  }

  function getVisibleItems() {
    if (state.activeFilter === 'movies') return state.catalog.movies;
    if (state.activeFilter === 'series') return state.catalog.series;
    return getAllItems();
  }

  function findItemById(id) {
    return getAllItems().find((item) => item.id === id) || null;
  }

  function getProgressState(progress) {
    const position = progress?.position || 0;
    const duration = progress?.duration || 0;
    const percent = duration > 0 ? Math.min(100, Math.max(0, (position / duration) * 100)) : 0;
    const hasProgress = position > 30 && duration > 0 && percent < 95;
    const completed = duration > 0 && percent >= 95;
    return { position, duration, percent, hasProgress, completed };
  }

  function getEpisodeSiblings(episode) {
    const series = state.catalog.series.find((item) => item.id === episode.seriesId);
    if (!series) return { series: null, index: -1, nextEpisode: null };

    const index = series.episodes.findIndex((item) => item.id === episode.id);
    return {
      series,
      index,
      nextEpisode: index >= 0 ? series.episodes[index + 1] || null : null,
    };
  }

  function getAvailableSeasons(series) {
    return [...new Set(series.episodes.map((episode) => episode.season).filter((season) => Number.isInteger(season)))].sort((a, b) => a - b);
  }

  function getFilteredEpisodes(series) {
    if (!Number.isInteger(state.activeSeason)) return series.episodes;
    return series.episodes.filter((episode) => episode.season === state.activeSeason);
  }

  function renderSeasonFilters(series, progressByEpisode = {}) {
    const seasons = getAvailableSeasons(series);

    if (seasons.length <= 1) {
      els.detailSeasonSection.classList.add('hidden');
      els.detailSeasonFilters.innerHTML = '';
      return;
    }

    if (!Number.isInteger(state.activeSeason) || !seasons.includes(state.activeSeason)) {
      state.activeSeason = null;
    }

    els.detailSeasonSection.classList.remove('hidden');
    els.detailSeasonFilters.innerHTML = [
      `<button class="detail-season-chip ${state.activeSeason === null ? 'active' : ''}" data-season="all">Todas</button>`,
      ...seasons.map((season) => `<button class="detail-season-chip ${state.activeSeason === season ? 'active' : ''}" data-season="${season}">T${season}</button>`),
    ].join('');

    els.detailSeasonFilters.querySelectorAll('.detail-season-chip').forEach((button) => {
      button.addEventListener('click', () => {
        const seasonValue = button.dataset.season;
        state.activeSeason = seasonValue === 'all' ? null : Number(seasonValue);
        renderSeasonFilters(series, progressByEpisode);
        renderEpisodeList(series, progressByEpisode);
      });
    });
  }

  function clearNextEpisodeTimer() {
    if (state.nextEpisodeTimeout) {
      clearInterval(state.nextEpisodeTimeout);
      state.nextEpisodeTimeout = null;
    }
    state.nextEpisodeCountdown = null;
  }

  function hideNextEpisodeOverlay() {
    clearNextEpisodeTimer();
    els.nextEpisodeOverlay.classList.add('hidden');
    els.nextEpisodeOverlay.classList.remove('visible');
  }

  function playNextEpisode(episode) {
    hideNextEpisodeOverlay();
    openPlayer(episode, 0);
  }

  function showNextEpisodeOverlay(currentEpisode) {
    if (!currentEpisode || currentEpisode.type !== 'episode') return;

    const { series, nextEpisode } = getEpisodeSiblings(currentEpisode);
    if (!series || !nextEpisode) return;

    clearNextEpisodeTimer();
    els.nextEpisodeTitle.textContent = nextEpisode.title;
    els.nextEpisodeMeta.textContent = `${series.title} · ${nextEpisode.label}`;
    els.nextEpisodeOverlay.classList.remove('hidden');
    els.nextEpisodeOverlay.classList.add('visible');

    let remaining = 6;
    els.nextEpisodeCountdown.textContent = `Empieza en ${remaining}s`;
    state.nextEpisodeCountdown = nextEpisode;

    state.nextEpisodeTimeout = setInterval(() => {
      remaining -= 1;

      if (remaining <= 0) {
        playNextEpisode(nextEpisode);
        return;
      }

      els.nextEpisodeCountdown.textContent = `Empieza en ${remaining}s`;
    }, 1000);
  }

  function getPrimarySeriesEpisode(series, progressByEpisode = {}) {
    let firstUnstarted = null;

    for (const episode of series.episodes) {
      const progress = getProgressState(progressByEpisode[episode.id]);
      if (progress.hasProgress) {
        return { episode, startPosition: progress.position, label: 'Continuar serie' };
      }
      if (!progress.completed && !firstUnstarted) {
        firstUnstarted = { episode, startPosition: 0, label: 'Empezar serie' };
      }
    }

    if (firstUnstarted) return firstUnstarted;
    if (!series.episodes.length) return null;
    return { episode: series.episodes[0], startPosition: 0, label: 'Ver de nuevo' };
  }

  function updateCatalogSummary() {
    const { movies, series, total } = state.catalog.counts;

    els.movieCount.textContent = total
      ? `${pluralize(movies, 'pelicula', 'peliculas')} · ${pluralize(series, 'serie', 'series')}`
      : 'Sin contenido';

    els.catalogSummary.textContent = total
      ? `Biblioteca local con ${pluralize(movies, 'pelicula', 'peliculas')} y ${pluralize(series, 'serie', 'series')}.`
      : 'Agrega carpetas en content/Movies, content/Series o deja peliculas en la raiz de content/.';

    els.catalogFilters.forEach((button) => {
      button.classList.toggle('active', button.dataset.filter === state.activeFilter);
    });
  }

  function formatTime(seconds) {
    if (isNaN(seconds) || !isFinite(seconds)) return '0:00';
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = Math.floor(seconds % 60);
    if (h > 0) return `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
    return `${m}:${s.toString().padStart(2, '0')}`;
  }

  // --- Loading Screen ---
  function hideLoadingScreen() {
    setTimeout(() => {
      els.loadingScreen.classList.add('fade-out');
      setTimeout(() => {
        els.loadingScreen.style.display = 'none';
      }, 600);
    }, 800);
  }

  // --- Catalog ---
  async function loadMovies() {
    try {
      const res = await fetch('/api/catalog');
      state.catalog = await res.json();
      updateCatalogSummary();
      renderMovies();
    } catch (err) {
      console.error('Error loading catalog:', err);
      els.movieGrid.innerHTML = `
        <div class="empty-state">
          <div class="empty-state-icon">🎬</div>
          <div class="empty-state-title">Error al cargar</div>
          <div class="empty-state-text">No se pudieron cargar peliculas y series.</div>
        </div>`;
    }
  }

  function renderMovies() {
    const items = getVisibleItems();

    if (state.catalog.counts.total === 0) {
      els.movieGrid.innerHTML = `
        <div class="empty-state">
          <div class="empty-state-icon">🎬</div>
          <div class="empty-state-title">Sin contenido</div>
          <div class="empty-state-text">Agrega peliculas en <code>content/Movies</code>, series en <code>content/Series</code> o deja peliculas existentes en <code>content/</code>.</div>
        </div>`;
      return;
    }

    if (items.length === 0) {
      els.movieGrid.innerHTML = `
        <div class="empty-state">
          <div class="empty-state-icon">📼</div>
          <div class="empty-state-title">Nada por mostrar</div>
          <div class="empty-state-text">No hay elementos para el filtro seleccionado.</div>
        </div>`;
      return;
    }

    els.movieGrid.innerHTML = items.map((item) => {
      const isSeries = item.type === 'series';
      const posterUrl = `/api/poster/${encodePathId(item.id)}`;
      const typeLabel = isSeries ? 'Serie' : 'Pelicula';
      const placeholderIcon = isSeries ? '📺' : '🎬';
      const metaBits = [
        `<span class="movie-card-type movie-card-type-${item.type}">${typeLabel}</span>`,
        item.year ? `<span class="movie-card-year">${escapeHtml(item.year)}</span>` : '',
      ];

      if (isSeries) {
        metaBits.push(`<span class="movie-card-stat">${pluralize(item.seasonCount, 'temporada', 'temporadas')}</span>`);
        metaBits.push(`<span class="movie-card-stat">${pluralize(item.episodeCount, 'episodio', 'episodios')}</span>`);
      } else if (item.subtitleFile) {
        metaBits.push('<span class="movie-card-sub-badge">CC</span>');
      } else {
        metaBits.push(`<span class="movie-card-sub-search" data-movie-id="${escapeHtml(item.id)}">Buscar SUB</span>`);
      }

      return `
      <div class="movie-card" data-id="${escapeHtml(item.id)}" data-type="${item.type}">
        <div class="movie-card-poster-wrap">
          <img class="movie-card-poster" 
               src="${posterUrl}" 
               alt="${escapeHtml(item.title)}"
               loading="lazy"
               onerror="this.style.display='none'; this.nextElementSibling.style.display='flex';">
          <div class="movie-card-placeholder" style="display:none">
            <div class="movie-card-placeholder-icon">${placeholderIcon}</div>
            <div class="movie-card-placeholder-title">${escapeHtml(item.title)}</div>
          </div>
          <div class="movie-card-skeleton"></div>
          <div class="movie-card-overlay">
            <div class="movie-card-play">
              <svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>
            </div>
          </div>
        </div>
        <div class="movie-card-info">
          <div class="movie-card-title">${escapeHtml(item.title)}</div>
          <div class="movie-card-meta">
            ${metaBits.filter(Boolean).join('')}
          </div>
        </div>
      </div>
    `;
    }).join('');

    els.movieGrid.querySelectorAll('.movie-card').forEach((card) => {
      card.addEventListener('click', (e) => {
        if (e.target.closest('.movie-card-sub-search')) {
          e.stopPropagation();
          openSubModal(e.target.closest('.movie-card-sub-search').dataset.movieId);
          return;
        }
        const item = findItemById(card.dataset.id);
        if (item) openMovieDetail(item);
      });
    });

    els.movieGrid.querySelectorAll('.movie-card-poster').forEach((img) => {
      img.addEventListener('load', function () {
        this.classList.add('loaded');
      });
    });
  }

  // --- Subtitle Modal ---
  async function openSubModal(movieId) {
    const movie = findItemById(movieId);
    if (!movie || movie.type !== 'movie') return;

    const overlay = document.createElement('div');
    overlay.className = 'sub-modal-overlay';
    overlay.innerHTML = `
      <div class="sub-modal">
        <div class="sub-modal-header">
          <h3>Subtitulos - ${escapeHtml(movie.title)}</h3>
          <button class="sub-modal-close">&times;</button>
        </div>
        <div class="sub-modal-list" id="sub-modal-list">
          <div style="padding: 20px; text-align: center; color: #888;">Buscando subtitulos...</div>
        </div>
      </div>`;

    document.body.appendChild(overlay);

    overlay.querySelector('.sub-modal-close').addEventListener('click', () => overlay.remove());
    overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.remove(); });

    try {
      const res = await fetch(`/api/search-subs/${encodePathId(movieId)}`);
      const data = await res.json();
      const list = overlay.querySelector('#sub-modal-list');

      if (!data.results || data.results.length === 0) {
        list.innerHTML = '<div style="padding: 20px; text-align: center; color: #888;">No se encontraron subtitulos.</div>';
        return;
      }

      list.innerHTML = data.results.map((sub) => `
        <div class="sub-modal-item" data-file-id="${escapeHtml(sub.id)}">
          <div class="sub-modal-item-info">
            <div class="sub-modal-item-release">${escapeHtml(sub.release || 'Unknown')}</div>
            <div class="sub-modal-item-meta">${escapeHtml(sub.language || 'Spanish')} · ${sub.source === 'opensubtitles' ? 'OpenSubtitles' : 'Subdl'}</div>
          </div>
          <div class="sub-modal-item-action">Descargar</div>
        </div>
      `).join('');

      list.querySelectorAll('.sub-modal-item').forEach((item) => {
        item.addEventListener('click', async () => {
          const fileId = item.dataset.fileId;
          item.querySelector('.sub-modal-item-action').textContent = 'Descargando...';
          try {
            const dlRes = await fetch(`/api/download-sub/${encodePathId(movieId)}`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ fileId }),
            });
            if (dlRes.ok) {
              item.querySelector('.sub-modal-item-action').textContent = '✓ Listo';
              movie.subtitleFile = 'subtitle_es.srt';
              loadMovies();
            } else {
              item.querySelector('.sub-modal-item-action').textContent = 'Error';
            }
          } catch {
            item.querySelector('.sub-modal-item-action').textContent = 'Error';
          }
        });
      });
    } catch {
      overlay.querySelector('#sub-modal-list').innerHTML =
        '<div style="padding: 20px; text-align: center; color: #888;">Error al buscar subtitulos.</div>';
    }
  }

  // --- Detail ---
  async function openMovieDetail(movie) {
    state.detailMovie = movie;
    state.detailPrimaryAction = null;
    state.activeSeason = null;
    state.resumePosition = 0;

    els.detailTitle.textContent = movie.title;
    els.detailEyebrow.textContent = movie.type === 'series' ? 'Serie' : 'Pelicula';
    els.detailPosterImg.src = `/api/poster/${encodePathId(movie.id)}`;
    els.detailBackdropImg.src = `/api/poster/${encodePathId(movie.id)}`;
    els.detailMeta.innerHTML = '';
    els.detailPlot.textContent = '';
    els.detailCredits.innerHTML = '';
    els.detailSeasonFilters.innerHTML = '';
    els.detailSeasonSection.classList.add('hidden');
    els.detailEpisodeList.innerHTML = '';
    els.detailEpisodeSection.classList.add('hidden');
    els.detailPlayBtnLabel.textContent = 'Reproducir';

    els.detailPlayBtn.classList.add('hidden');
    els.detailResumeBtn.classList.add('hidden');
    els.detailRestartBtn.classList.add('hidden');

    els.browseView.classList.add('hidden');
    els.movieDetail.classList.remove('hidden');
    els.detailLoading.style.display = '';
    document.body.style.overflow = 'hidden';

    if (movie.type === 'series') {
      renderSeriesDetail(movie);
      els.detailLoading.style.display = 'none';
      return;
    }

    let progressData = { position: 0, duration: 0 };
    try {
      const pRes = await fetch(`/api/progress/${encodePathId(movie.id)}`);
      progressData = await pRes.json();
      state.resumePosition = progressData.position || 0;
    } catch {}

    try {
      const res = await fetch(`/api/movie-info/${encodePathId(movie.id)}`);
      if (!res.ok) throw new Error('Failed');
      const info = await res.json();
      renderMovieDetail(info, movie, progressData);
    } catch {
      renderMovieDetail({}, movie, progressData);
    }

    els.detailLoading.style.display = 'none';
  }

  function renderMovieDetail(info, movie, progress) {
    const metaParts = [];

    if (info.imdb_rating) {
      metaParts.push(`<span class="meta-imdb"><svg viewBox="0 0 40 20"><rect width="40" height="20" rx="3" fill="#f5c518"/><text x="20" y="14" text-anchor="middle" font-size="11" font-weight="800" fill="#000">IMDb</text></svg> ${info.imdb_rating.toFixed(1)}</span>`);
    }

    if (info.year || movie.year) {
      metaParts.push(`<span class="meta-year">${escapeHtml(info.year || movie.year)}</span>`);
    }

    if (info.mpaa_rating) {
      metaParts.push(`<span class="meta-rating">${escapeHtml(info.mpaa_rating)}</span>`);
    }

    if (info.runtime) {
      metaParts.push(`<span class="meta-runtime">${escapeHtml(info.runtime)}</span>`);
    }

    if (info.genre) {
      metaParts.push(`<span class="meta-genre">${escapeHtml(info.genre)}</span>`);
    }

    els.detailMeta.innerHTML = metaParts.join('<span class="meta-dot">·</span>');
    els.detailPlot.textContent = info.plot || '';

    els.detailCredits.innerHTML = [
      info.director ? `<span><strong>Director:</strong> ${escapeHtml(info.director)}</span>` : '',
      info.actors ? `<span><strong>Reparto:</strong> ${escapeHtml(info.actors)}</span>` : '',
      info.language ? `<span><strong>Idioma:</strong> ${escapeHtml(info.language)}</span>` : '',
      info.country ? `<span><strong>Pais:</strong> ${escapeHtml(info.country)}</span>` : '',
    ].join('');

    const progressState = getProgressState(progress);

    if (progressState.hasProgress) {
      els.detailResumeBtn.classList.remove('hidden');
      els.detailResumeTime.textContent = formatTime(progressState.position);
      els.detailRestartBtn.classList.remove('hidden');
    } else {
      els.detailPlayBtn.classList.remove('hidden');
    }
  }

  function renderEpisodeList(series, progressByEpisode = {}) {
    const visibleEpisodes = getFilteredEpisodes(series);
    els.detailEpisodeSection.classList.remove('hidden');

    els.detailEpisodeList.innerHTML = visibleEpisodes.map((episode) => {
      const progress = getProgressState(progressByEpisode[episode.id]);
      const statusText = progress.hasProgress
        ? `Continuar desde ${formatTime(progress.position)}`
        : progress.completed
          ? 'Visto'
          : 'Sin empezar';
      const actionText = progress.hasProgress
        ? 'Reanudar'
        : progress.completed
          ? 'Ver otra vez'
          : 'Reproducir';

      return `
        <button class="detail-episode" data-episode-id="${escapeHtml(episode.id)}" data-start-position="${progress.hasProgress ? progress.position : 0}">
          <div class="detail-episode-main">
            <div class="detail-episode-topline">
              <span class="detail-episode-label">${escapeHtml(episode.label)}</span>
              ${episode.subtitleFile ? '<span class="detail-episode-badge">CC</span>' : ''}
            </div>
            <div class="detail-episode-title">${escapeHtml(episode.title)}</div>
            <div class="detail-episode-status">${statusText}</div>
            <div class="detail-episode-progress"><span style="width:${progress.percent}%"></span></div>
          </div>
          <span class="detail-episode-action">${actionText}</span>
        </button>
      `;
    }).join('');

    els.detailEpisodeList.querySelectorAll('.detail-episode').forEach((button) => {
      button.addEventListener('click', () => {
        const episode = state.detailMovie?.episodes?.find((item) => item.id === button.dataset.episodeId);
        if (!episode) return;
        els.movieDetail.classList.add('hidden');
        openPlayer(episode, Number(button.dataset.startPosition) || 0);
      });
    });
  }

  async function renderSeriesDetail(series) {
    const metaParts = [];

    if (series.year) {
      metaParts.push(`<span class="meta-year">${escapeHtml(series.year)}</span>`);
    }
    metaParts.push(`<span class="meta-runtime">${pluralize(series.seasonCount, 'temporada', 'temporadas')}</span>`);
    metaParts.push(`<span class="meta-genre">${pluralize(series.episodeCount, 'episodio', 'episodios')}</span>`);

    els.detailMeta.innerHTML = metaParts.join('<span class="meta-dot">·</span>');
    els.detailPlot.textContent = 'Reproduce la serie episodio por episodio y continua desde donde la dejaste en cada uno.';
    els.detailCredits.innerHTML = [
      '<span><strong>Formato:</strong> Serie local</span>',
      `<span><strong>Temporadas:</strong> ${series.seasonCount}</span>`,
      `<span><strong>Episodios:</strong> ${series.episodeCount}</span>`,
    ].join('');

    renderSeasonFilters(series);
    renderEpisodeList(series);

    const fallbackPrimary = getPrimarySeriesEpisode(series);
    if (fallbackPrimary) {
      state.detailPrimaryAction = fallbackPrimary.episode;
      state.resumePosition = fallbackPrimary.startPosition;
      els.detailPlayBtnLabel.textContent = fallbackPrimary.label;
      els.detailPlayBtn.classList.remove('hidden');
    }

    try {
      const progressEntries = await Promise.all(series.episodes.map(async (episode) => {
        try {
          const response = await fetch(`/api/progress/${encodePathId(episode.id)}`);
          return [episode.id, await response.json()];
        } catch {
          return [episode.id, { position: 0, duration: 0 }];
        }
      }));

      if (!state.detailMovie || state.detailMovie.id !== series.id) return;

      const progressByEpisode = Object.fromEntries(progressEntries);
      const primaryEpisode = getPrimarySeriesEpisode(series, progressByEpisode);

      renderSeasonFilters(series, progressByEpisode);
      renderEpisodeList(series, progressByEpisode);

      if (primaryEpisode) {
        state.detailPrimaryAction = primaryEpisode.episode;
        state.resumePosition = primaryEpisode.startPosition;
        els.detailPlayBtnLabel.textContent = primaryEpisode.label;
        els.detailPlayBtn.classList.remove('hidden');
      }
    } catch (error) {
      console.error('Error loading series progress:', error);
    }
  }

  function closeMovieDetail() {
    els.movieDetail.classList.add('hidden');
    els.browseView.classList.remove('hidden');
    document.body.style.overflow = '';
    state.detailMovie = null;
    state.detailPrimaryAction = null;
  }

  // --- Progress Save ---
  function saveProgress() {
    if (!state.currentMovie) return;
    const pos = els.video.currentTime || 0;
    const dur = els.video.duration || 0;
    if (dur <= 0) return;
    fetch(`/api/progress/${encodePathId(state.currentMovie.id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ position: pos, duration: dur }),
    }).catch(() => {});
  }

  function startProgressSave() {
    stopProgressSave();
    state.progressInterval = setInterval(saveProgress, 10000);
  }

  function stopProgressSave() {
    if (state.progressInterval) {
      clearInterval(state.progressInterval);
      state.progressInterval = null;
    }
  }

  // --- Player ---
  function openPlayer(movie, startPosition) {
    hideNextEpisodeOverlay();
    state.currentMovie = movie;
    state.resumePosition = startPosition || 0;
    els.playerTitle.textContent = movie.playerTitle || movie.title;

    removeExistingTracks();
    els.video.src = `/api/stream/${encodePathId(movie.id)}`;

    if (movie.subtitleFile) {
      const track = document.createElement('track');
      track.kind = 'subtitles';
      track.label = 'Spanish';
      track.srclang = 'es';
      track.src = `/api/subtitles/${encodePathId(movie.id)}`;
      els.video.appendChild(track);
    }

    els.browseView.classList.add('hidden');
    els.movieDetail.classList.add('hidden');
    els.playerView.classList.remove('hidden');

    if (startPosition) {
      els.video.addEventListener('loadedmetadata', function onMeta() {
        els.video.currentTime = startPosition;
        els.video.removeEventListener('loadedmetadata', onMeta);
      });
    }

    els.video.play().catch(() => {});

    startProgressSave();
    showControls();
    document.body.style.overflow = 'hidden';
  }

  function closePlayer() {
    hideNextEpisodeOverlay();
    saveProgress();
    stopProgressSave();

    els.video.pause();
    els.video.src = '';
    removeExistingTracks();

    if (state.subSettingsOpen) closeSubSettings();

    els.playerView.classList.add('hidden');

    if (state.detailMovie) {
      els.movieDetail.classList.remove('hidden');
    } else {
      els.browseView.classList.remove('hidden');
      document.body.style.overflow = '';
    }

    if (document.fullscreenElement) document.exitFullscreen();

    state.currentMovie = null;
    state.resumePosition = 0;
    state.subtitlesVisible = false;
    els.subtitleBtn.classList.remove('active');
  }

  function removeExistingTracks() {
    els.video.querySelectorAll('track').forEach((t) => t.remove());
  }

  // --- Controls Visibility ---
  function showControls() {
    els.netflixPlayer.classList.add('show-controls');
    clearTimeout(state.controlsTimeout);
    state.controlsTimeout = setTimeout(hideControls, 3000);
  }

  function hideControls() {
    if (state.isSeeking || els.video.paused || state.subSettingsOpen) return;
    els.netflixPlayer.classList.remove('show-controls');
  }

  // --- Play/Pause ---
  function togglePlayPause() {
    if (state.nextEpisodeCountdown) return;
    if (els.video.paused) {
      els.video.play().catch(() => {});
    } else {
      els.video.pause();
    }
  }

  function updatePlayPauseUI() {
    const paused = els.video.paused;
    els.playIcon.style.display = paused ? '' : 'none';
    els.pauseIcon.style.display = paused ? 'none' : '';
    els.centerPlayIcon.style.display = paused ? '' : 'none';
    els.centerPauseIcon.style.display = paused ? 'none' : '';

    if (paused) {
      showCenterBtn();
      showControls();
    } else {
      flashCenterBtn();
      showControls();
    }
  }

  function showCenterBtn() {
    els.centerPlayBtn.classList.add('visible');
  }

  function hideCenterBtn() {
    els.centerPlayBtn.classList.remove('visible');
  }

  function flashCenterBtn() {
    els.centerPlayBtn.classList.add('visible');
    clearTimeout(state.centerBtnTimeout);
    state.centerBtnTimeout = setTimeout(() => {
      if (!els.video.paused) hideCenterBtn();
    }, 400);
  }

  // --- Skip 10s ---
  function skipBack() {
    els.video.currentTime = Math.max(0, els.video.currentTime - 10);
    showSkipIndicator('back');
    showControls();
  }

  function skipForward() {
    els.video.currentTime = Math.min(els.video.duration || 0, els.video.currentTime + 10);
    showSkipIndicator('forward');
    showControls();
  }

  function showSkipIndicator(direction) {
    const el = direction === 'back' ? els.skipIndicatorBack : els.skipIndicatorForward;
    const circle = el.querySelector('.skip-indicator-circle');

    el.classList.remove('show');
    void el.offsetWidth;
    circle.style.animation = 'none';
    void circle.offsetWidth;
    circle.style.animation = '';

    const ripple = circle.querySelector('::before') || circle;
    el.classList.add('show');

    clearTimeout(state.skipIndicatorTimeout);
    state.skipIndicatorTimeout = setTimeout(() => {
      el.classList.remove('show');
    }, 600);
  }

  // --- Progress Bar ---
  function updateProgress() {
    if (state.isSeeking) return;
    const duration = els.video.duration || 0;
    const current = els.video.currentTime || 0;
    const percent = duration ? (current / duration) * 100 : 0;
    els.progressPlayed.style.width = `${percent}%`;
    els.progressScrubber.style.left = `${percent}%`;
    els.currentTime.textContent = formatTime(current);
  }

  function updateBuffer() {
    const duration = els.video.duration || 0;
    if (duration && els.video.buffered.length > 0) {
      const buffered = els.video.buffered.end(els.video.buffered.length - 1);
      els.progressBuffer.style.width = `${(buffered / duration) * 100}%`;
    }
  }

  function seekToPosition(e) {
    const rect = els.progressContainer.getBoundingClientRect();
    const percent = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const duration = els.video.duration || 0;
    els.video.currentTime = percent * duration;
    els.progressPlayed.style.width = `${percent * 100}%`;
    els.progressScrubber.style.left = `${percent * 100}%`;
    els.currentTime.textContent = formatTime(percent * duration);
  }

  function showTimeTooltip(e) {
    const rect = els.progressContainer.getBoundingClientRect();
    const percent = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const duration = els.video.duration || 0;
    els.timeTooltip.textContent = formatTime(percent * duration);
    els.timeTooltip.style.left = `${percent * 100}%`;
    els.timeTooltip.classList.add('visible');
  }

  function hideTimeTooltip() {
    els.timeTooltip.classList.remove('visible');
  }

  // Progress bar event handlers
  function initProgressBar() {
    let seeking = false;

    els.progressContainer.addEventListener('mousedown', (e) => {
      seeking = true;
      state.isSeeking = true;
      state.wasPausedBeforeSeek = els.video.paused;
      seekToPosition(e);
    });

    document.addEventListener('mousemove', (e) => {
      if (seeking) seekToPosition(e);
    });

    document.addEventListener('mouseup', () => {
      if (seeking) {
        seeking = false;
        state.isSeeking = false;
        if (state.wasPausedBeforeSeek) {
          els.video.play().catch(() => {});
        }
        showControls();
      }
    });

    els.progressContainer.addEventListener('mousemove', showTimeTooltip);
    els.progressContainer.addEventListener('mouseleave', hideTimeTooltip);

    // Touch support
    els.progressContainer.addEventListener('touchstart', (e) => {
      state.isSeeking = true;
      state.wasPausedBeforeSeek = els.video.paused;
      const touch = e.touches[0];
      seekToPosition(touch);
    }, { passive: true });

    els.progressContainer.addEventListener('touchmove', (e) => {
      if (state.isSeeking) {
        const touch = e.touches[0];
        seekToPosition(touch);
      }
    }, { passive: true });

    els.progressContainer.addEventListener('touchend', () => {
      state.isSeeking = false;
      if (state.wasPausedBeforeSeek) {
        els.video.play().catch(() => {});
      }
    });
  }

  // --- Volume ---
  function updateVolumeUI() {
    const vol = els.video.volume;
    const muted = els.video.muted;

    els.volumeHighIcon.style.display = !muted && vol > 0.5 ? '' : 'none';
    els.volumeLowIcon.style.display = !muted && vol > 0 && vol <= 0.5 ? '' : 'none';
    els.volumeMuteIcon.style.display = muted || vol === 0 ? '' : 'none';

    const displayVol = muted ? 0 : vol;
    els.volumeLevel.style.width = `${displayVol * 100}%`;

    saveVolume();
  }

  let volumeSaveTimeout = null;
  function saveVolume() {
    clearTimeout(volumeSaveTimeout);
    volumeSaveTimeout = setTimeout(() => {
      fetch('/api/settings/volume', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ value: { level: els.video.volume, muted: els.video.muted } }),
      }).catch(() => {});
    }, 500);
  }

  function toggleMute() {
    els.video.muted = !els.video.muted;
    updateVolumeUI();
    showVolumeIndicator();
  }

  function handleVolumeSlider(e) {
    const rect = els.volumeSlider.getBoundingClientRect();
    const percent = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    els.video.volume = percent;
    els.video.muted = percent === 0;
    updateVolumeUI();
  }

  function initVolumeSlider() {
    let sliding = false;

    els.volumeSlider.addEventListener('mousedown', (e) => {
      sliding = true;
      handleVolumeSlider(e);
    });

    document.addEventListener('mousemove', (e) => {
      if (sliding) handleVolumeSlider(e);
    });

    document.addEventListener('mouseup', () => {
      sliding = false;
    });
  }

  function showVolumeIndicator() {
    const vol = els.video.muted ? 0 : els.video.volume;
    let icon = '🔊';
    if (vol === 0 || els.video.muted) icon = '🔇';
    else if (vol < 0.5) icon = '🔉';

    els.volumeIndicator.style.display = '';
    els.skipIndicatorText.style.display = 'none';
    els.indicatorIcon.textContent = icon;
    els.indicatorText.textContent = `${Math.round(vol * 100)}%`;

    els.playerIndicator.classList.add('show');
    clearTimeout(state.indicatorTimeout);
    state.indicatorTimeout = setTimeout(() => {
      els.playerIndicator.classList.remove('show');
    }, 800);
  }

  // --- Fullscreen ---
  function toggleFullscreen() {
    if (!document.fullscreenElement) {
      els.playerView.requestFullscreen().catch(() => {});
    } else {
      document.exitFullscreen();
    }
  }

  function updateFullscreenUI() {
    const isFS = !!document.fullscreenElement;
    els.fullscreenIcon.style.display = isFS ? 'none' : '';
    els.exitFullscreenIcon.style.display = isFS ? '' : 'none';
  }

  // --- Subtitles ---
  function toggleSubtitles() {
    const tracks = els.video.textTracks;
    if (tracks.length === 0) return;

    state.subtitlesVisible = !state.subtitlesVisible;
    els.subtitleBtn.classList.toggle('active', state.subtitlesVisible);

    for (let i = 0; i < tracks.length; i++) {
      tracks[i].mode = state.subtitlesVisible ? 'showing' : 'hidden';
    }
  }

  // --- Subtitle Settings ---
  function openSubSettings() {
    state.subSettingsOpen = true;
    els.subSettingsPanel.classList.add('visible');
    els.subtitleSettingsBtn.classList.add('active');
    updateSubSettingsUI();
    clearTimeout(state.controlsTimeout);
  }

  function closeSubSettings() {
    state.subSettingsOpen = false;
    els.subSettingsPanel.classList.remove('visible');
    els.subtitleSettingsBtn.classList.remove('active');
    showControls();
  }

  function toggleSubSettings() {
    if (state.subSettingsOpen) closeSubSettings();
    else openSubSettings();
  }

  function updateSubSettingsUI() {
    const s = state.subtitleSettings;

    els.subSettingsPanel.querySelectorAll('.sub-settings-options').forEach((group) => {
      const setting = group.dataset.setting;
      const currentValue = String(s[setting]);
      group.querySelectorAll('button').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.value === currentValue);
      });
    });

    els.subBgOpacity.value = s.bgOpacity;
    els.subBgOpacityValue.textContent = s.bgOpacity + '%';

    updateSubSettingsPreview();
  }

  function updateSubSettingsPreview() {
    const s = state.subtitleSettings;
    const preview = els.subSettingsPreview;

    preview.style.fontSize = s.fontSize + 'px';
    preview.style.color = s.fontColor;

    if (s.bgColor === 'transparent') {
      preview.style.background = 'rgba(0,0,0,0.75)';
    } else {
      const r = parseInt(s.bgColor.slice(1, 3), 16);
      const g = parseInt(s.bgColor.slice(3, 5), 16);
      const b = parseInt(s.bgColor.slice(5, 7), 16);
      preview.style.background = `rgba(${r},${g},${b},${s.bgOpacity / 100})`;
    }

    if (s.outlineWidth > 0) {
      preview.style.webkitTextStroke = `${s.outlineWidth}px ${s.outlineColor}`;
      preview.style.textShadow = `0 0 ${s.outlineWidth * 2}px ${s.outlineColor}`;
    } else {
      preview.style.webkitTextStroke = '';
      preview.style.textShadow = '';
    }
  }

  function applySubSettingsToCues() {
    const s = state.subtitleSettings;
    let styleEl = document.getElementById('sub-cue-style');
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = 'sub-cue-style';
      document.head.appendChild(styleEl);
    }

    let bgCss;
    if (s.bgColor === 'transparent') {
      bgCss = 'transparent';
    } else {
      const r = parseInt(s.bgColor.slice(1, 3), 16);
      const g = parseInt(s.bgColor.slice(3, 5), 16);
      const b = parseInt(s.bgColor.slice(5, 7), 16);
      bgCss = `rgba(${r},${g},${b},${s.bgOpacity / 100})`;
    }

    let posCss;
    switch (s.position) {
      case 'top': posCss = '0'; break;
      case 'middle': posCss = '35%'; break;
      default: posCss = ''; break;
    }

    styleEl.textContent = `
      #video-player::cue {
        background: ${bgCss};
        color: ${s.fontColor};
        font-size: ${s.fontSize}px;
        font-family: 'Inter', 'Helvetica Neue', sans-serif;
        ${s.outlineWidth > 0 ? `-webkit-text-stroke: ${s.outlineWidth}px ${s.outlineColor}; text-shadow: 0 0 ${s.outlineWidth * 2}px ${s.outlineColor};` : ''}
      }
    `;

    if (posCss) {
      styleEl.textContent += `
        #video-player::cue {
          position: fixed;
          top: ${posCss};
        }
      `;
    }
  }

  async function saveSubSettings() {
    try {
      await fetch('/api/settings/subtitle', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ value: state.subtitleSettings }),
      });
    } catch (e) {
      console.error('Error saving subtitle settings:', e);
    }
  }

  async function loadSubSettings() {
    try {
      const res = await fetch('/api/settings?key=subtitle');
      const data = await res.json();
      if (data.value) {
        state.subtitleSettings = { ...state.subtitleSettings, ...data.value };
      }
    } catch (e) {
      console.error('Error loading subtitle settings:', e);
    }
    applySubSettingsToCues();
  }

  function initSubSettings() {
    els.subtitleSettingsBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleSubSettings();
    });

    els.subSettingsClose.addEventListener('click', (e) => {
      e.stopPropagation();
      closeSubSettings();
    });

    els.subSettingsPanel.addEventListener('click', (e) => {
      e.stopPropagation();
    });

    els.subSettingsPanel.querySelectorAll('.sub-settings-options').forEach((group) => {
      group.querySelectorAll('button').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const setting = group.dataset.setting;
          const value = btn.dataset.value;

          if (['fontSize', 'bgOpacity', 'outlineWidth'].includes(setting)) {
            state.subtitleSettings[setting] = parseInt(value);
          } else {
            state.subtitleSettings[setting] = value;
          }

          updateSubSettingsUI();
          applySubSettingsToCues();
          saveSubSettings();
        });
      });
    });

    els.subBgOpacity.addEventListener('input', (e) => {
      e.stopPropagation();
      state.subtitleSettings.bgOpacity = parseInt(e.target.value);
      els.subBgOpacityValue.textContent = e.target.value + '%';
      updateSubSettingsPreview();
      applySubSettingsToCues();
    });

    els.subBgOpacity.addEventListener('change', () => {
      saveSubSettings();
    });
  }

  // --- Keyboard Shortcuts ---
  function handleKeyboard(e) {
    if (e.key === 'Escape' && state.subSettingsOpen) {
      closeSubSettings();
      e.preventDefault();
      return;
    }

    if (e.key === 'Escape' && state.detailMovie && !state.currentMovie) {
      closeMovieDetail();
      e.preventDefault();
      return;
    }

    if (!state.currentMovie) return;

    if (state.subSettingsOpen) return;
    if (state.detailMovie && !state.currentMovie) return;

    switch (e.key) {
      case ' ':
      case 'k':
        e.preventDefault();
        togglePlayPause();
        break;
      case 'ArrowLeft':
        e.preventDefault();
        skipBack();
        break;
      case 'ArrowRight':
        e.preventDefault();
        skipForward();
        break;
      case 'ArrowUp':
        e.preventDefault();
        els.video.volume = Math.min(1, els.video.volume + 0.1);
        els.video.muted = false;
        updateVolumeUI();
        showVolumeIndicator();
        break;
      case 'ArrowDown':
        e.preventDefault();
        els.video.volume = Math.max(0, els.video.volume - 0.1);
        updateVolumeUI();
        showVolumeIndicator();
        break;
      case 'm':
      case 'M':
        toggleMute();
        break;
      case 'f':
      case 'F':
        toggleFullscreen();
        break;
      case 'c':
      case 'C':
        toggleSubtitles();
        break;
      case 'Escape':
        if (!document.fullscreenElement) closePlayer();
        break;
    }
  }

  // --- Video Event Listeners ---
  function initVideoEvents() {
    els.video.addEventListener('timeupdate', updateProgress);
    els.video.addEventListener('progress', updateBuffer);
    els.video.addEventListener('loadedmetadata', () => {
      els.duration.textContent = formatTime(els.video.duration);
      updateBuffer();
    });
    els.video.addEventListener('play', updatePlayPauseUI);
    els.video.addEventListener('pause', updatePlayPauseUI);
    els.video.addEventListener('waiting', () => els.playerLoading.classList.add('visible'));
    els.video.addEventListener('canplay', () => els.playerLoading.classList.remove('visible'));
    els.video.addEventListener('playing', () => els.playerLoading.classList.remove('visible'));
    els.video.addEventListener('ended', () => {
      showCenterBtn();
      showControls();
      showNextEpisodeOverlay(state.currentMovie);
    });
    els.video.addEventListener('error', () => {
      els.playerLoading.classList.remove('visible');
    });
  }

  // --- UI Event Listeners ---
  function initUIEvents() {
    els.catalogFilters.forEach((button) => {
      button.addEventListener('click', () => {
        state.activeFilter = button.dataset.filter;
        updateCatalogSummary();
        renderMovies();
      });
    });

    els.netflixPlayer.addEventListener('click', (e) => {
      if (e.target.closest('.player-bottom-controls') ||
          e.target.closest('.player-top-controls') ||
          e.target.closest('.player-center-btn') ||
          e.target.closest('button') ||
          e.target.closest('.sub-settings-panel')) {
        return;
      }
      if (state.subSettingsOpen) {
        closeSubSettings();
        return;
      }
      togglePlayPause();
    });

    // Mouse move shows controls
    els.netflixPlayer.addEventListener('mousemove', () => {
      showControls();
    });

    // Center button
    els.centerPlayBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      togglePlayPause();
    });

    // Back button
    els.playerBackBtn.addEventListener('click', closePlayer);

    // Detail close
    els.detailCloseBtn.addEventListener('click', closeMovieDetail);

    // Detail play
    els.detailPlayBtn.addEventListener('click', () => {
      if (state.detailMovie) {
        const movie = state.detailMovie.type === 'series'
          ? state.detailPrimaryAction
          : state.detailMovie;
        if (!movie) return;
        els.movieDetail.classList.add('hidden');
        openPlayer(movie, state.detailMovie.type === 'series' ? state.resumePosition : 0);
      }
    });

    // Detail resume
    els.detailResumeBtn.addEventListener('click', () => {
      if (state.detailMovie && state.detailMovie.type === 'movie') {
        const movie = state.detailMovie;
        els.movieDetail.classList.add('hidden');
        openPlayer(movie, state.resumePosition);
      }
    });

    // Detail restart
    els.detailRestartBtn.addEventListener('click', () => {
      if (state.detailMovie && state.detailMovie.type === 'movie') {
        const movie = state.detailMovie;
        els.movieDetail.classList.add('hidden');
        openPlayer(movie, 0);
      }
    });

    // Play/Pause button
    els.playPauseBtn.addEventListener('click', togglePlayPause);

    els.nextEpisodePlayBtn.addEventListener('click', () => {
      if (state.nextEpisodeCountdown) playNextEpisode(state.nextEpisodeCountdown);
    });

    els.nextEpisodeCancelBtn.addEventListener('click', hideNextEpisodeOverlay);

    // Skip buttons
    els.skipBackBtn.addEventListener('click', skipBack);
    els.skipForwardBtn.addEventListener('click', skipForward);

    // Mute
    els.muteBtn.addEventListener('click', toggleMute);

    // Subtitles
    els.subtitleBtn.addEventListener('click', toggleSubtitles);

    // Fullscreen
    els.fullscreenBtn.addEventListener('click', toggleFullscreen);
    document.addEventListener('fullscreenchange', updateFullscreenUI);

    // Keyboard
    document.addEventListener('keydown', handleKeyboard);

    // Progress bar
    initProgressBar();

    // Volume slider
    initVolumeSlider();

    // Subtitle settings
    initSubSettings();
  }

    // --- Init ---
    const init = async () => {
      cacheElements();
      initVideoEvents();
      initUIEvents();
      hideLoadingScreen();
      loadMovies();
      await loadSubSettings();

      try {
        const res = await fetch('/api/settings?key=volume');
        const data = await res.json();
        if (data.value) {
          els.video.volume = data.value.muted ? 0 : (data.value.level ?? 1);
          els.video.muted = data.value.muted ?? false;
        }
      } catch {}
      updateVolumeUI();
    };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
