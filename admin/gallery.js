(() => {
  const localApiBase = ['localhost', '127.0.0.1'].includes(location.hostname.toLowerCase())
    ? `${location.protocol}//${location.hostname}:${['3000', '8080'].includes(location.port) ? '18001' : (location.port || '18001')}` : '';
  const configuredApiBase = typeof window.ITCLUB_API_BASE === 'string' ? window.ITCLUB_API_BASE : localApiBase;
  const apiBase = configuredApiBase.replace(/\/+$/, '');
  const headers = () => ({ 'X-CSRF-Token': csrf() });
  const escape = value => window.escapeHtml(value ?? '');
  const categoryLabels = { event: 'Events', workshop: 'Workshops', 'club-moments': 'Club moments' };

  async function render(container) {
    const principal = window.adminPrincipal || {};
    const permissions = new Set(principal.permissions || []);
    const can = permission => Boolean(principal.is_super_admin || permissions.has(permission));
    const canEdit = can('gallery:edit');
    const canUpload = can('gallery:upload');
    const canPublish = can('gallery:publish');
    const canDelete = can('gallery:delete');
    container.innerHTML = `
      <section class="panel gallery-admin-intro">
        <div class="section-heading"><div><span class="eyebrow">PHOTO ARCHIVE</span><h3>Gallery albums and photos</h3></div><span class="status-pill">JPG · PNG · WebP · 5 MB/image</span></div>
        <p class="muted">Photos are re-encoded as metadata-free WebP, stored with the existing backed-up media volume, and remain private until published.</p>
        ${canEdit ? `<form id="galleryAlbumCreate" class="gallery-album-create"><label>Album title<input name="title" maxlength="160" required></label><label>Category<select name="category"><option value="event">Events</option><option value="workshop">Workshops</option><option value="club-moments">Club moments</option></select></label><label>Date<input name="album_date" type="date"></label><label class="gallery-description-field">Description<textarea name="description" maxlength="2000" rows="2"></textarea></label><button type="submit">Create draft album</button></form>` : '<p class="empty-state">Album editing access has not been granted.</p>'}
        <p id="galleryAdminStatus" role="status" aria-live="polite"></p>
      </section>
      <div id="galleryAdminAlbums" class="gallery-admin-albums" aria-live="polite" aria-busy="true"></div>
      <div id="galleryAdminPhotos" class="gallery-admin-photos" aria-live="polite"></div>`;
    const status = container.querySelector('#galleryAdminStatus');
    const albumList = container.querySelector('#galleryAdminAlbums');
    const photoHost = container.querySelector('#galleryAdminPhotos');
    let albumCreateBody = '', albumCreateKey = '';
    let photoRequestController = null, activePhotoAlbumId = null, activePhotoPage = 1;
    const photoPages = new Map();

    container.querySelector('#galleryAlbumCreate')?.addEventListener('submit', async event => {
      event.preventDefault();
      const form = event.currentTarget;
      const body = {
        title: form.elements.namedItem('title').value,
        category: form.elements.namedItem('category').value,
        album_date: form.elements.namedItem('album_date').value || null,
        description: form.elements.namedItem('description').value,
      };
      try {
        const serialized = JSON.stringify(body);
        if (albumCreateBody !== serialized) { albumCreateBody = serialized; albumCreateKey = newIdempotencyKey(); }
        const button = form.querySelector('button[type="submit"]');
        button.disabled = true;
        await req('/api/admin/gallery/albums', { method: 'POST', headers: { ...headers(), 'Idempotency-Key': albumCreateKey }, body: serialized });
        albumCreateBody = ''; albumCreateKey = '';
        form.reset();
        status.textContent = 'Draft album created.';
        await refreshAlbums();
      } catch (error) { status.textContent = error.message; status.className = 'error'; }
      finally { form.querySelector('button[type="submit"]').disabled = false; }
    });

    function renderAlbum(album) {
      const card = document.createElement('article');
      card.className = 'panel gallery-admin-album';
      card.dataset.albumCard = String(album.id);
      card.draggable = canEdit;
      const cover = document.createElement('img');
      cover.className = 'gallery-admin-cover';
      cover.alt = '';
      cover.loading = 'lazy';
      if (album.cover_url) cover.src = `${apiBase}${album.cover_url}`;
      const details = document.createElement('div');
      details.className = 'gallery-admin-album-details';
      const header = document.createElement('div');
      header.className = 'section-heading';
      const titleBox = document.createElement('div');
      const eyebrow = document.createElement('span');
      eyebrow.className = 'eyebrow';
      eyebrow.textContent = `${categoryLabels[album.category] || 'Album'}${album.album_date ? ` · ${album.album_date}` : ''}`;
      const title = document.createElement('h3');
      title.textContent = album.title;
      titleBox.append(eyebrow, title);
      const badge = document.createElement('span');
      badge.className = 'status-pill';
      badge.textContent = album.published ? 'Published' : 'Draft';
      header.append(titleBox, badge);
      const description = document.createElement('p');
      description.className = 'muted';
      description.textContent = album.description || 'No description.';
      const count = document.createElement('p');
      count.className = 'gallery-photo-count';
      count.textContent = `${album.photo_count} ${album.photo_count === 1 ? 'photo' : 'photos'}`;
      const actions = document.createElement('div');
      actions.className = 'actions gallery-admin-actions';
      const manage = document.createElement('button');
      manage.type = 'button';
      manage.className = 'secondary';
      manage.textContent = 'Manage photos';
      manage.addEventListener('click', () => { activePhotoAlbumId = album.id; activePhotoPage = photoPages.get(album.id) || 1; loadPhotos(album, activePhotoPage); });
      actions.append(manage);
      if (canPublish) {
        const publish = document.createElement('button');
        publish.type = 'button';
        publish.className = 'secondary';
        publish.textContent = album.published ? 'Unpublish' : 'Publish';
        publish.addEventListener('click', async () => {
          try {
            await req(`/api/admin/gallery/albums/${album.id}`, { method: 'PATCH', headers: headers(), body: JSON.stringify({ published: !album.published }) });
            status.textContent = album.published ? 'Album unpublished.' : 'Album published.';
            await refreshAlbums();
          } catch (error) { status.textContent = error.message; }
        });
        actions.append(publish);
      }
      if (canEdit) {
        const edit = document.createElement('button');
        edit.type = 'button';
        edit.className = 'secondary';
        edit.textContent = 'Edit details';
        edit.addEventListener('click', () => showAlbumEditor(album));
        actions.append(edit);
      }
      if (canDelete) {
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'danger-button';
        remove.textContent = 'Move to Recycle Bin';
        remove.addEventListener('click', async () => {
          if (!window.confirm(`Move “${album.title}” and its photos to the Recycle Bin?`)) return;
          try {
            await req(`/api/admin/gallery/albums/${album.id}`, { method: 'DELETE', headers: headers() });
            photoHost.replaceChildren();
            status.textContent = 'Album moved to the Recycle Bin.';
            await refreshAlbums();
          } catch (error) { status.textContent = error.message; }
        });
        actions.append(remove);
      }
      details.append(header, description, count, actions);
      card.append(cover, details);
      return card;
    }

    async function refreshAlbums() {
      albumList.replaceChildren();
      albumList.setAttribute('aria-busy', 'true');
      try {
        const albums = await req('/api/admin/gallery/albums');
        if (!albums.length) {
          const empty = document.createElement('p');
          empty.className = 'empty-state';
          empty.textContent = 'No albums yet. Create a draft album, then upload real club photos.';
          albumList.append(empty);
        } else {
          for (const album of albums) albumList.append(renderAlbum(album));
          bindAlbumOrdering();
        }
      } catch (error) {
        const failure = document.createElement('p');
        failure.className = 'record-load-error';
        failure.textContent = error.message;
        albumList.append(failure);
      } finally { albumList.setAttribute('aria-busy', 'false'); }
    }

    function showAlbumEditor(album) {
      photoHost.replaceChildren();
      const panel = document.createElement('section');
      panel.className = 'panel gallery-edit-panel';
      panel.innerHTML = `<div class="section-heading"><h3>Edit album details</h3><button class="secondary" type="button" data-close-editor>Close</button></div><form class="gallery-album-edit account-form"><label>Album title<input name="title" maxlength="160" required value="${escape(album.title)}"></label><label>Category<select name="category"><option value="event">Events</option><option value="workshop">Workshops</option><option value="club-moments">Club moments</option></select></label><label>Date<input name="album_date" type="date" value="${escape(album.album_date || '')}"></label><label>Description<textarea name="description" maxlength="2000" rows="3">${escape(album.description || '')}</textarea></label><label>Order<input name="sort_order" type="number" min="-10000" max="10000" value="${album.sort_order}"></label><p role="status" aria-live="polite"></p><button type="submit">Save album</button></form>`;
      const form = panel.querySelector('form');
      form.elements.namedItem('category').value = album.category;
      form.addEventListener('submit', async event => {
        event.preventDefault();
        const currentForm = event.currentTarget;
        const message = currentForm.querySelector('[role="status"]');
        const body = {
          title: currentForm.elements.namedItem('title').value,
          category: currentForm.elements.namedItem('category').value,
          album_date: currentForm.elements.namedItem('album_date').value || null,
          description: currentForm.elements.namedItem('description').value,
          sort_order: Number(currentForm.elements.namedItem('sort_order').value),
        };
        try { await req(`/api/admin/gallery/albums/${album.id}`, { method: 'PATCH', headers: headers(), body: JSON.stringify(body) }); message.textContent = 'Album saved.'; await refreshAlbums(); }
        catch (error) { message.textContent = error.message; }
      });
      panel.querySelector('[data-close-editor]').addEventListener('click', () => panel.remove());
      photoHost.replaceChildren(panel);
      panel.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }

    async function uploadFiles(album, files, idempotencyKey, progress, refreshButton, uploadStatus, resetPreviews) {
      if (!files.length) { uploadStatus.textContent = 'Choose at least one image.'; return; }
      if (files.length > 10) { uploadStatus.textContent = 'Upload at most 10 images per batch.'; return; }
      const data = new FormData();
      for (const file of files) data.append('files', file, file.name);
      refreshButton.disabled = true;
      progress.hidden = false;
      progress.value = 0;
      uploadStatus.textContent = 'Uploading 0%…';
      const xhr = new XMLHttpRequest();
      xhr.open('POST', `${apiBase}/api/admin/gallery/albums/${album.id}/photos`);
      xhr.withCredentials = true;
      xhr.setRequestHeader('X-CSRF-Token', csrf());
      xhr.setRequestHeader('Idempotency-Key', idempotencyKey);
      xhr.upload.addEventListener('progress', event => {
        if (event.lengthComputable) {
          progress.value = Math.round(event.loaded / event.total * 100);
          uploadStatus.textContent = `Uploading ${progress.value}%…`;
        }
      });
      xhr.addEventListener('load', async () => {
        refreshButton.disabled = false;
        if (xhr.status < 200 || xhr.status >= 300) {
          let message = `Upload failed (${xhr.status}).`;
          try { message = JSON.parse(xhr.responseText).detail || message; } catch {}
          uploadStatus.textContent = message;
          return;
        }
        progress.value = 100;
        uploadStatus.textContent = 'Images uploaded as private drafts.';
        refreshButton.form?.reset();
        resetPreviews();
        await refreshAlbums();
        await loadPhotos(album, activePhotoPage);
      });
      xhr.addEventListener('error', () => { refreshButton.disabled = false; progress.hidden = true; uploadStatus.textContent = 'Upload failed. Check your connection and try again.'; });
      xhr.send(data);
    }

    function bindAlbumOrdering() {
      if (!canEdit) return;
      let dragged = null;
      albumList.querySelectorAll('[data-album-card]').forEach(card => {
        card.addEventListener('dragstart', event => { dragged = card; event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', card.dataset.albumCard); });
        card.addEventListener('dragover', event => { if (!dragged || dragged === card) return; event.preventDefault(); event.dataTransfer.dropEffect = 'move'; });
        card.addEventListener('drop', async event => {
          event.preventDefault();
          if (!dragged || dragged === card) return;
          albumList.insertBefore(dragged, card);
          dragged = null;
          const cards = [...albumList.querySelectorAll('[data-album-card]')];
          try {
            await Promise.all(cards.map((entry, order) => req(`/api/admin/gallery/albums/${entry.dataset.albumCard}`, { method: 'PATCH', headers: headers(), body: JSON.stringify({ sort_order: order }) })));
            status.textContent = 'Album order saved.';
            await refreshAlbums();
          } catch (error) { status.textContent = error.message; await refreshAlbums(); }
        });
      });
    }

    async function loadPhotos(album, page = null) {
      if (activePhotoAlbumId !== album.id) { activePhotoAlbumId = album.id; activePhotoPage = photoPages.get(album.id) || 1; }
      page = page ?? activePhotoPage;
      activePhotoPage = page;
      photoRequestController?.abort();
      photoHost.replaceChildren();
      const panel = document.createElement('section');
      panel.className = 'panel gallery-photos-panel';
      panel.innerHTML = `<div class="section-heading"><div><span class="eyebrow">${escape(categoryLabels[album.category] || 'Album')}</span><h3>${escape(album.title)} · Photos</h3></div><button type="button" class="secondary" data-close-photos>Close</button></div>${canUpload ? '<form class="gallery-upload-form"><label class="gallery-dropzone">Drop up to 10 image files here or choose files<input name="files" type="file" accept="image/jpeg,image/png,image/webp" multiple></label><div class="gallery-upload-preview" aria-live="polite"></div><progress class="gallery-upload-progress" max="100" value="0" hidden></progress><p class="muted" data-upload-status role="status" aria-live="polite"></p><button type="submit">Upload selected images</button></form>' : '<p class="empty-state">Photo upload access has not been granted.</p>'}<div class="gallery-photo-list" aria-live="polite" aria-busy="true"></div>`;
      photoHost.append(panel);
      panel.querySelector('[data-close-photos]').addEventListener('click', () => { photoRequestController?.abort(); photoRequestController = null; activePhotoAlbumId = null; panel.remove(); });
      const photoList = panel.querySelector('.gallery-photo-list');
      const uploadForm = panel.querySelector('.gallery-upload-form');
      const fileInput = uploadForm?.elements.namedItem('files');
      const uploadStatus = panel.querySelector('[data-upload-status]');
      let selectedFiles = [];
      const previewUrls = [];
      let uploadSignature = '', uploadKey = '';

      function clearPreviews() {
        const preview = panel.querySelector('.gallery-upload-preview');
        preview.replaceChildren();
        for (const url of previewUrls.splice(0)) URL.revokeObjectURL(url);
      }
      function showPreviews() {
        clearPreviews();
        const preview = panel.querySelector('.gallery-upload-preview');
        for (const file of selectedFiles.slice(0, 10)) {
          const item = document.createElement('figure');
          const image = document.createElement('img');
          const caption = document.createElement('figcaption');
          const url = URL.createObjectURL(file);
          previewUrls.push(url);
          image.src = url;
          image.alt = `Preview of ${file.name}`;
          image.loading = 'lazy';
          image.addEventListener('error', () => { image.alt = 'This file is not a previewable image'; item.classList.add('is-invalid-preview'); });
          caption.textContent = `${file.name} · ${(file.size / 1024 / 1024).toFixed(1)} MB`;
          item.append(image, caption);
          preview.append(item);
        }
        if (selectedFiles.length > 10) uploadStatus.textContent = 'Only 10 images are allowed in each batch.';
      }
      fileInput?.addEventListener('change', () => { selectedFiles = [...fileInput.files]; showPreviews(); });
      const dropzone = panel.querySelector('.gallery-dropzone');
      dropzone?.addEventListener('dragover', event => { event.preventDefault(); dropzone.classList.add('is-over'); });
      dropzone?.addEventListener('dragleave', () => dropzone.classList.remove('is-over'));
      dropzone?.addEventListener('drop', event => {
        event.preventDefault();
        dropzone.classList.remove('is-over');
        selectedFiles = [...event.dataTransfer.files];
        showPreviews();
      });
      uploadForm?.addEventListener('submit', event => {
        event.preventDefault();
        const signature = selectedFiles.map(file => `${file.name}:${file.size}:${file.lastModified}`).join('|');
        if (signature !== uploadSignature) { uploadSignature = signature; uploadKey = newIdempotencyKey(); }
        uploadFiles(album, selectedFiles, uploadKey, panel.querySelector('.gallery-upload-progress'), event.currentTarget.querySelector('button[type="submit"]'), uploadStatus, () => { selectedFiles = []; uploadSignature = ''; uploadKey = ''; clearPreviews(); });
      });

      photoList.style.maxHeight = '70vh';
      photoList.style.overflowY = 'auto';
      photoList.style.overscrollBehavior = 'contain';
      photoList.setAttribute('role', 'list');
      photoList.setAttribute('aria-label', `${album.title} photos`);
      const requestController = new AbortController();
      photoRequestController = requestController;
      const requestedPage = page;
      try {
        const result = await req(`/api/admin/gallery/albums/${album.id}/photos?page=${page}&page_size=60`, { signal: requestController.signal });
        if (photoRequestController !== requestController || !panel.isConnected) return;
        const photos = result.items;
        const lastPage = Math.max(1, result.pages);
        if (page > lastPage) { activePhotoPage = lastPage; return loadPhotos(album, lastPage); }
        activePhotoPage = result.page;
        photoPages.set(album.id,result.page);
        if (!photos.length) {
          const empty = document.createElement('p');
          empty.className = 'empty-state';
          empty.textContent = 'No photos uploaded to this album yet.';
          photoList.append(empty);
          return;
        }
        const orderedSlots = photos.map(photo => Number(photo.sort_order) || 0).sort((left, right) => left - right);
        for (let index = 1; index < orderedSlots.length; index += 1) if (orderedSlots[index] <= orderedSlots[index - 1]) orderedSlots[index] = orderedSlots[index - 1] + 1;
        const orderState = { draggedId: null };
        const rowHeight = 560;
        const renderWindow = () => {
          const columns = Math.max(1, (getComputedStyle(photoList).gridTemplateColumns.match(/\d+(?:\.\d+)?px/g) || []).length);
          const rowGap = Number.parseFloat(getComputedStyle(photoList).rowGap) || 0;
          const stride = rowHeight + rowGap;
          const totalRows = Math.ceil(photos.length / columns);
          let startRow = Math.max(0, Math.floor(photoList.scrollTop / stride) - 1);
          let endRow = Math.min(totalRows, Math.ceil((photoList.scrollTop + photoList.clientHeight) / stride) + 1);
          const focusedCard = document.activeElement?.closest('[data-photo-card]');
          const focusedIndex = focusedCard ? photos.findIndex(photo => String(photo.id) === focusedCard.dataset.photoCard) : -1;
          if (focusedIndex >= 0) { startRow = Math.min(startRow, Math.floor(focusedIndex / columns)); endRow = Math.max(endRow, Math.floor(focusedIndex / columns) + 1); }
          const fragment = document.createDocumentFragment();
          if (startRow > 0) {
            const spacer = document.createElement('div');
            spacer.className = 'gallery-photo-virtual-spacer';
            spacer.style.cssText = `grid-column:1/-1;height:${Math.max(0, startRow * stride - rowGap)}px`;
            spacer.setAttribute('aria-hidden', 'true');
            fragment.append(spacer);
          }
          for (let index = startRow * columns; index < Math.min(endRow * columns, photos.length); index += 1) {
            const photo = photos[index];
            const card = renderPhoto(photo, album);
            card.setAttribute('role', 'listitem');
            card.setAttribute('aria-posinset', String((page - 1) * result.page_size + index + 1));
            card.setAttribute('aria-setsize', String(result.total));
            card.style.height = `${rowHeight}px`;
            card.style.overflow = 'auto';
            if (canEdit) bindVirtualPhotoOrdering(card, photo, photos, orderedSlots, orderState, album, renderWindow, requestedPage);
            fragment.append(card);
          }
          const remainingRows = totalRows - endRow;
          if (remainingRows > 0) {
            const spacer = document.createElement('div');
            spacer.className = 'gallery-photo-virtual-spacer';
            spacer.style.cssText = `grid-column:1/-1;height:${Math.max(0, remainingRows * stride - rowGap)}px`;
            spacer.setAttribute('aria-hidden', 'true');
            fragment.append(spacer);
          }
          photoList.replaceChildren(fragment);
        };
        let renderScheduled = false;
        photoList.addEventListener('scroll', () => {
          if (renderScheduled) return;
          renderScheduled = true;
          requestAnimationFrame(() => { renderScheduled = false; if (photoRequestController === requestController) renderWindow(); });
        }, { passive: true });
        renderWindow();
        const pager = document.createElement('div');
        pager.className = 'toolbar gallery-photo-pagination';
        const label = document.createElement('span');
        label.textContent = `${result.total} photos · page ${result.page} of ${lastPage}`;
        const controls = document.createElement('div');
        controls.className = 'actions';
        const previous = document.createElement('button');
        previous.type = 'button'; previous.className = 'secondary'; previous.textContent = 'Previous'; previous.disabled = page <= 1;
        previous.addEventListener('click', () => loadPhotos(album, page - 1));
        const next = document.createElement('button');
        next.type = 'button'; next.className = 'secondary'; next.textContent = 'Next'; next.disabled = page >= lastPage;
        next.addEventListener('click', () => loadPhotos(album, page + 1));
        controls.append(previous, next); pager.append(label, controls); panel.append(pager);
      } catch (error) {
        if (error.name === 'AbortError' || photoRequestController !== requestController) return;
        const failure = document.createElement('section');
        failure.className = 'record-load-error';
        const message = document.createElement('p'); message.textContent = error.message;
        const retry = document.createElement('button'); retry.type = 'button'; retry.className = 'secondary'; retry.textContent = 'Try again';
        retry.addEventListener('click', () => loadPhotos(album, requestedPage));
        failure.append(message, retry);
        photoList.append(failure);
      } finally { if (photoRequestController === requestController) photoList.setAttribute('aria-busy', 'false'); }
      panel.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }

    function renderPhoto(photo, album) {
      const card = document.createElement('article');
      card.className = 'gallery-admin-photo';
      card.dataset.photoCard = String(photo.id);
      card.draggable = canEdit;
      const image = document.createElement('img');
      image.src = `${apiBase}${photo.thumbnail}`;
      image.alt = photo.caption || 'Club photo preview';
      image.loading = 'lazy';
      const tools = document.createElement('div');
      tools.className = 'gallery-photo-tools';
      const badge = document.createElement('span');
      badge.className = 'status-pill';
      badge.textContent = photo.published ? 'Published' : 'Draft';
      tools.append(badge);
      if (canPublish) {
        const publish = document.createElement('button');
        publish.type = 'button';
        publish.className = 'secondary';
        publish.textContent = photo.published ? 'Unpublish photo' : 'Publish photo';
        publish.addEventListener('click', async () => {
          try { await req(`/api/admin/gallery/photos/${photo.id}`, { method: 'PATCH', headers: headers(), body: JSON.stringify({ published: !photo.published }) }); await loadPhotos(album); }
          catch (error) { showStatus(error.message); }
        });
        tools.append(publish);
      }
      if (canEdit) {
        const cover = document.createElement('button');
        cover.type = 'button';
        cover.className = 'secondary';
        cover.textContent = 'Use as cover';
        cover.addEventListener('click', async () => {
          try { await req(`/api/admin/gallery/albums/${album.id}`, { method: 'PATCH', headers: headers(), body: JSON.stringify({ cover_photo_id: photo.id }) }); showStatus('Album cover updated.'); await refreshAlbums(); }
          catch (error) { showStatus(error.message); }
        });
        tools.append(cover);
      }
      if (canDelete) {
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'danger-button';
        remove.textContent = 'Move to Recycle Bin';
        remove.addEventListener('click', async () => {
          if (!window.confirm('Move this photo to the Recycle Bin?')) return;
          try { await req(`/api/admin/gallery/photos/${photo.id}`, { method: 'DELETE', headers: headers() }); showStatus('Photo moved to the Recycle Bin.'); await refreshAlbums(); await loadPhotos(album); }
          catch (error) { showStatus(error.message); }
        });
        tools.append(remove);
      }
      card.append(image);
      if (canEdit) {
        const form = document.createElement('form');
        form.className = 'gallery-photo-edit';
        form.innerHTML = `<label>Caption<input name="caption" maxlength="500" value="${escape(photo.caption)}"></label><label>Date<input name="photo_date" type="date" value="${escape(photo.photo_date)}"></label><label>Order<input name="sort_order" type="number" min="-10000" max="10000" value="${photo.sort_order}"></label><button type="submit">Save photo</button>`;
        form.addEventListener('submit', async event => {
          event.preventDefault();
          const currentForm = event.currentTarget;
          const body = { caption: currentForm.elements.namedItem('caption').value, photo_date: currentForm.elements.namedItem('photo_date').value || null, sort_order: Number(currentForm.elements.namedItem('sort_order').value) };
          try { await req(`/api/admin/gallery/photos/${photo.id}`, { method: 'PATCH', headers: headers(), body: JSON.stringify(body) }); showStatus('Photo details saved.'); await loadPhotos(album); }
          catch (error) { showStatus(error.message); }
        });
        card.append(form);
      } else {
        const caption = document.createElement('p');
        caption.textContent = photo.caption || 'No caption';
        card.append(caption);
      }
      card.append(tools);
      return card;
    }

    function bindVirtualPhotoOrdering(card, photo, items, orderedSlots, orderState, album, renderWindow, page) {
      card.addEventListener('dragstart', event => { orderState.draggedId = photo.id; event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', String(photo.id)); });
      card.addEventListener('dragover', event => { if (orderState.draggedId === null || orderState.draggedId === photo.id) return; event.preventDefault(); event.dataTransfer.dropEffect = 'move'; });
      card.addEventListener('dragend', () => { orderState.draggedId = null; });
      card.addEventListener('drop', async event => {
        event.preventDefault();
        const sourceIndex = items.findIndex(item => item.id === orderState.draggedId);
        const targetIndex = items.findIndex(item => item.id === photo.id);
        orderState.draggedId = null;
        if (sourceIndex < 0 || targetIndex < 0 || sourceIndex === targetIndex) return;
        const [moved] = items.splice(sourceIndex, 1);
        items.splice(targetIndex, 0, moved);
        items.forEach((item, index) => { item.sort_order = orderedSlots[index]; });
        renderWindow();
        try {
          await Promise.all(items.map(item => req(`/api/admin/gallery/photos/${item.id}`, { method: 'PATCH', headers: headers(), body: JSON.stringify({ sort_order: item.sort_order }) })));
          showStatus('Photo order saved.');
          await refreshAlbums();
          await loadPhotos(album, page);
        } catch (error) { showStatus(error.message); await loadPhotos(album, page); }
      });
    }

    function showStatus(message) { status.textContent = message; status.className = ''; }

    await refreshAlbums();
  }

  window.AdminGallery = { render };
})();