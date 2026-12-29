(() => {
  const localApiPort = ['3000', '8080'].includes(location.port) ? '18001' : (location.port || '18001');
  const localApiBase = ['localhost', '127.0.0.1'].includes(location.hostname) ? `${location.protocol}//${location.hostname}:${localApiPort}` : '';
  const configuredApiBase = typeof window.ITCLUB_API_BASE === 'string' ? window.ITCLUB_API_BASE : localApiBase;
  const apiBase = configuredApiBase.replace(/\/+$/, '');
  const state = { albums: [], items: [], page: 1, pages: 1, total: 0, albumId: '', search: '', zoom: 1, returnFocus: null };
  const grid = document.getElementById('galleryGrid');
  const status = document.getElementById('galleryStatus');
  const albumFilter = document.getElementById('galleryAlbumFilter');
  const search = document.getElementById('gallerySearch');
  const dialog = document.getElementById('galleryLightbox');
  const image = document.getElementById('lightboxImage');
  const clamp = value => Math.max(1, Math.min(3, Math.round(value * 4) / 4));

  async function getJson(path) {
    const response = await fetch(`${apiBase}${path}`, { headers: { Accept: 'application/json' }, credentials: 'omit' });
    if (!response.ok) throw new Error(response.status === 404 ? 'Gallery data is unavailable.' : 'The Gallery could not be loaded. Please try again.');
    return response.json();
  }

  function setStatus(message, kind = '') {
    status.textContent = message;
    status.dataset.state = kind;
  }

  function fillAlbumFilter() {
    const selected = state.albumId;
    albumFilter.replaceChildren(new Option('All albums', ''));
    for (const album of state.albums) {
      const option = new Option(`${album.title} · ${album.category.replaceAll('-', ' ')}`, String(album.id));
      albumFilter.append(option);
    }
    albumFilter.value = state.albums.some(album => String(album.id) === selected) ? selected : '';
  }

  function renderPhotos() {
    grid.replaceChildren();
    grid.setAttribute('aria-busy', 'false');
    if (!state.items.length) {
      setStatus(state.search || state.albumId ? 'No photos match these filters.' : 'There are no published photos yet. Check back after the club shares its next moments.');
      return;
    }
    setStatus(`${state.total} published ${state.total === 1 ? 'photo' : 'photos'}`);
    for (const [index, item] of state.items.entries()) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'gallery-card';
      button.setAttribute('aria-label', `Open photo ${index + 1}: ${item.caption || item.album_title}`);
      const photo = document.createElement('img');
      photo.src = item.thumbnail;
      photo.alt = item.caption || `${item.album_title} photo`;
      photo.loading = 'lazy';
      photo.decoding = 'async';
      const caption = document.createElement('span');
      caption.className = 'gallery-card-caption';
      const title = document.createElement('strong');
      title.textContent = item.caption || item.album_title;
      const metadata = document.createElement('span');
      metadata.textContent = [item.album_title, item.date].filter(Boolean).join(' · ');
      caption.append(title, metadata);
      button.append(photo, caption);
      button.addEventListener('click', () => openLightbox(index, button));
      grid.append(button);
    }
  }

  async function loadPhotos() {
    grid.setAttribute('aria-busy', 'true');
    const query = new URLSearchParams({ page: String(state.page), page_size: '24' });
    if (state.albumId) query.set('album_id', state.albumId);
    if (state.search.trim()) query.set('search', state.search.trim());
    try {
      const result = await getJson(`/api/public/gallery/photos?${query}`);
      state.items = result.items || [];
      state.total = result.total || 0;
      state.pages = Math.max(1, result.pages || 1);
      if (state.page > state.pages) { state.page = state.pages; return loadPhotos(); }
      renderPhotos();
      document.getElementById('galleryPageStatus').textContent = `Page ${state.page} of ${state.pages}`;
      document.getElementById('galleryPrevious').disabled = state.page <= 1;
      document.getElementById('galleryNext').disabled = state.page >= state.pages;
    } catch (error) {
      grid.setAttribute('aria-busy', 'false');
      setStatus(error.message, 'error');
      grid.replaceChildren();
    }
  }

  function showLightboxPhoto() {
    const item = state.items[state.lightboxIndex];
    if (!item) return;
    state.zoom = 1;
    image.src = item.src;
    image.alt = item.caption || `${item.album_title} photo`;
    image.style.transform = 'scale(1)';
    document.getElementById('lightboxText').textContent = item.caption || item.album_title;
    document.getElementById('lightboxDate').textContent = [item.album_title, item.date].filter(Boolean).join(' · ');
    document.getElementById('lightboxCounter').textContent = `${state.lightboxIndex + 1} of ${state.items.length}`;
    document.getElementById('lightboxPrevious').disabled = state.items.length < 2;
    document.getElementById('lightboxNext').disabled = state.items.length < 2;
  }

  function openLightbox(index, trigger) {
    state.lightboxIndex = index;
    state.returnFocus = trigger;
    showLightboxPhoto();
    dialog.showModal();
    document.getElementById('lightboxClose').focus();
  }

  function moveLightbox(step) {
    if (state.items.length < 2) return;
    state.lightboxIndex = (state.lightboxIndex + step + state.items.length) % state.items.length;
    showLightboxPhoto();
  }

  function changeZoom(amount) {
    state.zoom = clamp(state.zoom + amount);
    image.style.transform = `scale(${state.zoom})`;
  }

  document.getElementById('galleryPrevious').addEventListener('click', () => { state.page--; loadPhotos(); });
  document.getElementById('galleryNext').addEventListener('click', () => { state.page++; loadPhotos(); });
  albumFilter.addEventListener('change', () => { state.albumId = albumFilter.value; state.page = 1; loadPhotos(); });
  let searchTimer;
  search.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => { state.search = search.value; state.page = 1; loadPhotos(); }, 220);
  });
  document.getElementById('lightboxPrevious').addEventListener('click', () => moveLightbox(-1));
  document.getElementById('lightboxNext').addEventListener('click', () => moveLightbox(1));
  document.getElementById('lightboxClose').addEventListener('click', () => dialog.close());
  document.getElementById('zoomOut').addEventListener('click', () => changeZoom(-0.25));
  document.getElementById('zoomIn').addEventListener('click', () => changeZoom(0.25));
  dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
  dialog.addEventListener('close', () => state.returnFocus?.focus());
  dialog.addEventListener('keydown', event => {
    if (event.key === 'ArrowLeft') { event.preventDefault(); moveLightbox(-1); }
    if (event.key === 'ArrowRight') { event.preventDefault(); moveLightbox(1); }
    if (event.key === '+' || event.key === '=') { event.preventDefault(); changeZoom(0.25); }
    if (event.key === '-') { event.preventDefault(); changeZoom(-0.25); }
  });
  let pointerStart = null;
  image.addEventListener('pointerdown', event => { pointerStart = event.clientX; });
  image.addEventListener('pointerup', event => {
    if (pointerStart === null) return;
    const distance = event.clientX - pointerStart;
    pointerStart = null;
    if (Math.abs(distance) > 55) moveLightbox(distance < 0 ? 1 : -1);
  });
  image.addEventListener('pointercancel', () => { pointerStart = null; });

  getJson('/api/public/gallery/albums').then(albums => {
    state.albums = albums || [];
    fillAlbumFilter();
    return loadPhotos();
  }).catch(error => {
    grid.setAttribute('aria-busy', 'false');
    setStatus(error.message, 'error');
  });
})();