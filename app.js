(() => {
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));

  const store = window.offlineStore;
  const fbSync = window.sakuraFirebaseSync || null;
  const audio = new Audio();
  audio.preload = 'metadata';

  const state = {
    songs: [],
    playlists: [],
    currentIndex: -1,
    currentSong: null,
    editingSongId: null,
    activePlaylistId: null,
    editingPlaylistId: null,
    addingToPlaylistId: null,
    audioUrl: null,
    coverUrl: null,
    detectedCoverBlob: null,
    detectedCoverUrl: null,
    shuffle: false,
    repeatMode: 'off', // 'off' | 'all' | 'one'
    libraryTab: 'songs', // 'songs' | 'shared' | 'playlists' | 'downloaded'
    parsedLyrics: [],
    isSavingSong: false,
    isSyncing: false,
    autoLogin: true,
    isLoggedIn: false,
    sessionMode: 'spectator', // 'spectator' | 'account'
    accounts: [],
    user: {
      id: 'guest',
      username: 'Espectador',
      email: '',
      provider: 'spectator'
    }
  };

  function toast(msg) {
    const t = $('#toast');
    if (!t) return;
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toast._id);
    toast._id = setTimeout(() => t.classList.remove('show'), 1900);
  }

  function dataUrlToBlob(dataUrl = '') {
    if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:')) return null;
    try {
      const parts = dataUrl.split(',');
      const mimeMatch = parts[0].match(/data:([^;]+);base64/);
      const mime = mimeMatch ? mimeMatch[1] : 'application/octet-stream';
      const binary = atob(parts[1] || '');
      const len = binary.length;
      const bytes = new Uint8Array(len);
      for (let i = 0; i < len; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
      return new Blob([bytes], { type: mime });
    } catch {
      return null;
    }
  }

  async function syncWithFirebase({ silent = false } = {}) {
    if (!fbSync || typeof fbSync.fetchRemoteSongs !== 'function' || !store) {
      if (!silent) toast('Respaldo local listo');
      return;
    }
    if (!navigator.onLine) {
      if (!silent) toast('Sin conexión · mostrando biblioteca local');
      return;
    }
    if (state.isSyncing) return;
    state.isSyncing = true;

    try {
      const remoteSongs = await fbSync.fetchRemoteSongs();
      const localSongs = await store.getAllSongs();
      const localMap = new Map(localSongs.map((s) => [s.id, s]));

      for (const remote of remoteSongs) {
        if (!remote || !remote.id) continue;
        const existing = localMap.get(remote.id);
        const remoteCoverBlob = dataUrlToBlob(remote.coverDataUrl);

        if (existing) {
          await store.updateSong(existing.id, {
            title: remote.title || existing.title,
            artist: remote.artist || existing.artist,
            ownerId: remote.ownerId || existing.ownerId || '',
            uploadedBy: remote.uploadedBy || existing.uploadedBy || 'Anónimo',
            uploadedByEmail: remote.uploadedByEmail || existing.uploadedByEmail || '',
            isShared: remote.isShared !== false,
            lyrics: remote.lyrics || existing.lyrics || '',
            coverBlob: remoteCoverBlob || existing.coverBlob || null
          });
        } else {
          await store.saveSong({
            id: remote.id,
            title: remote.title || 'Sin título',
            artist: remote.artist || 'Sakura Dúo',
            ownerId: remote.ownerId || '',
            uploadedBy: remote.uploadedBy || 'Anónimo',
            uploadedByEmail: remote.uploadedByEmail || '',
            isShared: remote.isShared !== false,
            savedInLibrary: false,
            audioBlob: null,
            coverBlob: remoteCoverBlob,
            lyrics: remote.lyrics || '',
            offline: false,
            createdAt: remote.createdAt || Date.now()
          });
        }
      }

      state.songs = await store.getAllSongs();
      if (state.currentSong) {
        const refreshed = state.songs.find((s) => s.id === state.currentSong.id);
        if (refreshed) state.currentSong = refreshed;
      }
      renderAllViews();
      if (!silent) toast('Biblioteca sincronizada con Firebase');
    } catch {
      if (!silent) toast('No se pudo sincronizar con Firebase');
    } finally {
      state.isSyncing = false;
    }
  }

  function buildUserId(username = '', email = '', provider = 'local') {
    const cleanEmail = String(email || '').trim().toLowerCase();
    if (cleanEmail) return `acc:${cleanEmail}`;
    const cleanName = String(username || '').trim().toLowerCase().replace(/\s+/g, '_');
    if (cleanName && cleanName !== 'espectador') return `user:${provider}:${cleanName}`;
    return 'guest';
  }

  function isSpectatorMode() {
    return state.sessionMode === 'spectator' || state.user?.provider === 'spectator' || !state.user?.id || state.user.id === 'guest';
  }

  function canManageSong(song) {
    if (!song || isSpectatorMode()) return false;
    const currentId = state.user?.id || buildUserId(state.user?.username, state.user?.email, state.user?.provider);
    if (song.ownerId && currentId) {
      return song.ownerId === currentId;
    }
    const songEmail = String(song.uploadedByEmail || '').trim().toLowerCase();
    const userEmail = String(state.user?.email || '').trim().toLowerCase();
    if (songEmail && userEmail) {
      return songEmail === userEmail;
    }
    const songUploader = String(song.uploadedBy || '').trim().toLowerCase();
    const currentName = String(state.user?.username || '').trim().toLowerCase();
    return Boolean(songUploader && currentName && songUploader === currentName);
  }

  function formatTime(sec) {
    if (!Number.isFinite(sec) || sec < 0) return '0:00';
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}:${String(s).padStart(2, '0')}`;
  }

  function setPalette(c1, c2) {
    document.documentElement.style.setProperty('--c1', c1 || '#3a1d28');
    document.documentElement.style.setProperty('--c2', c2 || '#170d12');
  }

  function extractColorsFromImage(imgEl, fallback = ['#4d2233', '#1b0d14']) {
    try {
      if (!imgEl || !imgEl.naturalWidth || !imgEl.naturalHeight) {
        setPalette(fallback[0], fallback[1]);
        return;
      }
      const canvas = document.createElement('canvas');
      canvas.width = 24;
      canvas.height = 24;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(imgEl, 0, 0, 24, 24);
      const { data } = ctx.getImageData(0, 0, 24, 24);

      let rSum = 0, gSum = 0, bSum = 0, count = 0;
      for (let i = 0; i < data.length; i += 4) {
        const a = data[i + 3];
        if (a < 128) continue;
        rSum += data[i];
        gSum += data[i + 1];
        bSum += data[i + 2];
        count++;
      }

      if (!count) {
        setPalette(fallback[0], fallback[1]);
        return;
      }

      const r = Math.min(255, Math.round((rSum / count) * 0.72 + 24));
      const g = Math.min(255, Math.round((gSum / count) * 0.65 + 12));
      const b = Math.min(255, Math.round((bSum / count) * 0.72 + 18));

      const c1 = `rgb(${r}, ${g}, ${b})`;
      const c2 = `rgb(${Math.round(r * 0.35)}, ${Math.round(g * 0.35)}, ${Math.round(b * 0.35)})`;
      setPalette(c1, c2);
    } catch {
      setPalette(fallback[0], fallback[1]);
    }
  }

  function parseLyrics(rawText = '') {
    const lines = rawText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (!lines.length) return [];

    const timed = [];
    const timeRegex = /\[(\d{1,2}):(\d{2}(?:\.\d{1,2})?)\]/g;

    for (const line of lines) {
      const matches = [...line.matchAll(timeRegex)];
      const cleanText = line.replace(timeRegex, '').trim();
      if (matches.length && cleanText) {
        for (const m of matches) {
          const mins = parseInt(m[1], 10);
          const secs = parseFloat(m[2]);
          timed.push({ time: mins * 60 + secs, text: cleanText });
        }
      } else if (!matches.length && !line.startsWith('[')) {
        timed.push({ time: null, text: line });
      }
    }

    if (timed.some((x) => x.time !== null)) {
      return timed
        .filter((x) => x.time !== null)
        .sort((a, b) => a.time - b.time);
    }
    return timed;
  }

  function renderLyricsBox() {
    const container = $('#lyrics-lines');
    if (!container) return;

    if (!state.parsedLyrics.length) {
      container.innerHTML = `
        <p class="active-line">Sin letra guardada</p>
        <p>Puedes subir o editar una letra al agregar o modificar una canción</p>
      `;
      return;
    }

    container.innerHTML = state.parsedLyrics
      .map((item, idx) => `<p data-idx="${idx}" ${idx === 0 ? 'class="active-line"' : ''}>${escapeHtml(item.text)}</p>`)
      .join('');
  }

  function syncLyricsWithTime(currentTime) {
    if (!state.parsedLyrics.length || (!state.parsedLyrics[0].time && state.parsedLyrics[0].time !== 0)) return;
    let activeIdx = 0;
    for (let i = 0; i < state.parsedLyrics.length; i++) {
      if (currentTime >= state.parsedLyrics[i].time) activeIdx = i;
      else break;
    }
    const lines = $$('#lyrics-lines p');
    lines.forEach((p, idx) => {
      const isAct = idx === activeIdx;
      p.classList.toggle('active-line', isAct);
      if (isAct && !$('#lyrics-panel')?.hidden) {
        p.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    });
  }

  function applyCatPhoto(dataUrl) {
    const idsSvg = ['#splash-cat-svg', '#pill-cat-svg', '#preview-cat-svg', '#gate-cat-svg'];
    const idsImg = ['#splash-cat-img', '#pill-cat-img', '#preview-cat-img', '#gate-cat-img'];
    if (dataUrl) {
      idsSvg.forEach((id) => { if ($(id)) $(id).hidden = true; });
      idsImg.forEach((id) => {
        if ($(id)) {
          $(id).src = dataUrl;
          $(id).hidden = false;
        }
      });
    } else {
      idsSvg.forEach((id) => { if ($(id)) $(id).hidden = false; });
      idsImg.forEach((id) => {
        if ($(id)) {
          $(id).removeAttribute('src');
          $(id).hidden = true;
        }
      });
    }
  }

  function setAuthMode(mode = 'welcome') {
    const welcomeBox = $('#auth-welcome-box');
    const formBox = $('#auth-form-box');
    const titleEl = $('#auth-form-title');
    const submitBtn = $('#btn-auth-submit');

    if (mode === 'welcome') {
      if (welcomeBox) welcomeBox.hidden = false;
      if (formBox) formBox.hidden = true;
      return;
    }

    if (welcomeBox) welcomeBox.hidden = true;
    if (formBox) formBox.hidden = false;
    formBox.dataset.mode = mode;

    const nameField = $('#gate-username-input');
    if (mode === 'register') {
      if (titleEl) titleEl.textContent = 'Crea tu cuenta gratis';
      if (submitBtn) submitBtn.textContent = 'Registrarme';
      if (nameField) nameField.hidden = false;
    } else {
      if (titleEl) titleEl.textContent = 'Inicia sesión';
      if (submitBtn) submitBtn.textContent = 'Iniciar sesión';
      if (nameField) nameField.hidden = false;
    }
  }

  function showAuthGate(show, mode = 'welcome') {
    const gate = $('#auth-gate-screen');
    if (!gate) return;
    gate.hidden = !show;
    if (show) {
      setAuthMode(mode);
    }
  }

  async function persistSessionState() {
    if (!store) return;
    await store.setSetting('sakura_user_profile', state.user);
    await store.setSetting('sakura_session', {
      user: state.user,
      sessionMode: state.sessionMode,
      autoLogin: Boolean(state.autoLogin),
      isLoggedIn: Boolean(state.isLoggedIn)
    });
  }

  function applyUserProfileUI() {
    const spectator = isSpectatorMode();
    const name = spectator ? 'Espectador' : ((state.user?.username || 'Tú').trim() || 'Tú');
    const email = spectator ? '' : (state.user?.email || '').trim();
    const provider = state.user?.provider || (spectator ? 'spectator' : 'local');

    if ($('#gate-autologin-toggle')) $('#gate-autologin-toggle').checked = Boolean(state.autoLogin);

    if ($('#gate-username-input') && !spectator && !$('#gate-username-input').value.trim()) {
      $('#gate-username-input').value = name;
    }
    if ($('#gate-email-input') && !spectator && !$('#gate-email-input').value.trim() && email) {
      $('#gate-email-input').value = email;
    }

    if ($('#session-status-badge')) {
      if (spectator) {
        $('#session-status-badge').textContent = 'Modo espectador · solo escuchar';
      } else {
        const provTag = provider === 'google' ? ' · Google' : provider === 'facebook' ? ' · Facebook' : '';
        $('#session-status-badge').textContent = email ? `${name} (${email})${provTag}` : `${name}${provTag}`;
      }
    }

    const uploadCard = $('#upload-song-card');
    const spectatorNotice = $('#spectator-upload-notice');
    const saveBtn = $('#btn-save-song');
    const uploaderInput = $('#in-uploader');

    if (spectatorNotice) spectatorNotice.hidden = !spectator;
    if (uploaderInput) {
      uploaderInput.value = spectator ? '' : name;
      uploaderInput.disabled = spectator;
    }
    if (saveBtn) {
      saveBtn.disabled = spectator || state.isSavingSong;
      saveBtn.textContent = spectator
        ? 'Modo espectador: inicia sesión para subir'
        : (state.isSavingSong ? 'Guardando…' : 'Guardar en la biblioteca');
    }
    if (uploadCard) {
      uploadCard.classList.toggle('spectator-locked', spectator);
    }

    if (state.currentSong) {
      updateCurrentPlayerOwnerButtons(state.currentSong);
    }
  }

  function updateCurrentPlayerOwnerButtons(song) {
    const canManage = canManageSong(song);
    const editBtn = $('#btn-edit-current');
    const delBtn = $('#btn-delete-current');
    if (editBtn) editBtn.hidden = !canManage;
    if (delBtn) delBtn.hidden = !canManage;
  }

  async function signInWithSocialProvider(providerName) {
    const typedName = ($('#gate-username-input')?.value || '').trim();
    const typedEmail = ($('#gate-email-input')?.value || '').trim().toLowerCase();

    const defaultLabel = providerName === 'google' ? 'Cuenta Google' : 'Cuenta Facebook';
    const finalName = typedName || (typedEmail ? typedEmail.split('@')[0] : defaultLabel);
    const finalEmail = typedEmail || `${providerName}.local@sakuraduo.app`;
    const ownerId = buildUserId(finalName, finalEmail, providerName);

    state.user = {
      id: ownerId,
      username: finalName,
      email: finalEmail,
      provider: providerName
    };
    state.sessionMode = 'account';
    state.isLoggedIn = true;

    const idx = state.accounts.findIndex((a) => a.email === finalEmail);
    const record = { id: ownerId, username: finalName, email: finalEmail, password: '', provider: providerName };
    if (idx >= 0) state.accounts[idx] = record;
    else state.accounts.push(record);

    if (store) {
      await store.setSetting('sakura_accounts_list', state.accounts);
      await persistSessionState();
    }

    applyUserProfileUI();
    renderAllViews();
    showAuthGate(false);
    toast(`Conectado con ${providerName === 'google' ? 'Google' : 'Facebook'} · ${finalName}`);
  }

  function guessTitleAndArtistFromFilename(filename = '') {
    const base = String(filename).replace(/\.[^/.]+$/, '').replaceAll('_', ' ').trim();
    const parts = base.split(/\s+[-–—]\s+/);
    if (parts.length >= 2) {
      return {
        artist: parts[0].trim() || 'Sakura Dúo',
        title: parts.slice(1).join(' - ').trim() || base
      };
    }
    return {
      title: base || 'Sin título',
      artist: 'Sakura Dúo'
    };
  }

  function readAudioTags(file) {
    const fallback = guessTitleAndArtistFromFilename(file.name);

    return new Promise((resolve) => {
      if (!window.jsmediatags || typeof window.jsmediatags.read !== 'function') {
        resolve({ ...fallback, coverBlob: null });
        return;
      }

      window.jsmediatags.read(file, {
        onSuccess: (tag) => {
          const tags = tag?.tags || {};
          const title = (tags.title || fallback.title || '').trim();
          const artist = (tags.artist || fallback.artist || 'Sakura Dúo').trim();

          let coverBlob = null;
          const pic = tags.picture;
          if (pic && Array.isArray(pic.data) && pic.data.length) {
            try {
              const bytes = new Uint8Array(pic.data);
              coverBlob = new Blob([bytes], { type: pic.format || 'image/jpeg' });
            } catch {
              coverBlob = null;
            }
          }

          resolve({ title, artist, coverBlob });
        },
        onError: () => {
          resolve({ ...fallback, coverBlob: null });
        }
      });
    });
  }

  function clearDetectedCoverPreview() {
    if (state.detectedCoverUrl) {
      URL.revokeObjectURL(state.detectedCoverUrl);
      state.detectedCoverUrl = null;
    }
    state.detectedCoverBlob = null;
    const prev = $('#detected-cover-preview');
    if (prev) {
      prev.removeAttribute('src');
      prev.hidden = true;
    }
  }

  function showDetectedCoverPreview(blob) {
    clearDetectedCoverPreview();
    if (!(blob instanceof Blob)) return;
    state.detectedCoverBlob = blob;
    state.detectedCoverUrl = URL.createObjectURL(blob);
    const prev = $('#detected-cover-preview');
    if (prev) {
      prev.src = state.detectedCoverUrl;
      prev.hidden = false;
    }
  }

  function updatePlayIcons(isPlaying) {
    const iconId = isPlaying ? '#i-pause' : '#i-play';
    const miniUse = $('#mini-play use');
    const fullUse = $('#btn-play use');
    if (miniUse) miniUse.setAttribute('href', iconId);
    if (fullUse) fullUse.setAttribute('href', iconId);
  }

  function updateMediaSession(song) {
    if (!('mediaSession' in navigator) || !song) return;
    const artworkSrc = state.coverUrl || 'icons/icon.svg';
    navigator.mediaSession.metadata = new MediaMetadata({
      title: song.title,
      artist: song.artist,
      album: 'Sakura Dúo',
      artwork: [{ src: artworkSrc, sizes: '512x512', type: song.coverBlob?.type || 'image/svg+xml' }]
    });

    navigator.mediaSession.setActionHandler('play', () => playCurrent());
    navigator.mediaSession.setActionHandler('pause', () => pauseCurrent());
    navigator.mediaSession.setActionHandler('previoustrack', () => playPrev());
    navigator.mediaSession.setActionHandler('nexttrack', () => playNext());
  }

  function updateOfflineUI(song) {
    const isOffline = Boolean(song && song.offline && song.audioBlob);
    const badge = $('#offline-badge');
    const dlBtn = $('#btn-download');
    if (badge) badge.hidden = !isOffline;
    if (dlBtn) dlBtn.classList.toggle('on', isOffline);
  }

  function cleanupUrls() {
    if (state.audioUrl) {
      URL.revokeObjectURL(state.audioUrl);
      state.audioUrl = null;
    }
    if (state.coverUrl) {
      URL.revokeObjectURL(state.coverUrl);
      state.coverUrl = null;
    }
  }

  async function loadAndPlaySong(song, autoPlay = true) {
    if (!song) return;
    const idx = state.songs.findIndex((s) => s.id === song.id);
    if (idx !== -1) state.currentIndex = idx;
    state.currentSong = song;

    cleanupUrls();

    if (song.coverBlob instanceof Blob) {
      state.coverUrl = URL.createObjectURL(song.coverBlob);
    }

    const coverSrc = state.coverUrl || 'icons/icon.svg';
    $('#mini-cover').src = coverSrc;
    $('#full-cover').src = coverSrc;
    $('#mini-title').textContent = song.title;
    $('#mini-artist').textContent = song.artist;
    $('#full-title').textContent = song.title;
    $('#full-artist').textContent = `${song.artist} · Subida por ${song.uploadedBy || 'Anónimo'}`;

    updateOfflineUI(song);
    updateCurrentPlayerOwnerButtons(song);
    state.parsedLyrics = parseLyrics(song.lyrics || '');
    renderLyricsBox();
    updateMediaSession(song);

    const fullCoverEl = $('#full-cover');
    fullCoverEl.onload = () => extractColorsFromImage(fullCoverEl);
    if (fullCoverEl.complete && fullCoverEl.naturalWidth) {
      extractColorsFromImage(fullCoverEl);
    }

    if (song.audioBlob instanceof Blob) {
      state.audioUrl = URL.createObjectURL(song.audioBlob);
      audio.src = state.audioUrl;
      if (autoPlay) {
        await playCurrent();
      }
    } else {
      audio.removeAttribute('src');
      updatePlayIcons(false);
      toast('Sin audio aún · edítala para agregar el archivo');
    }

    if (store) {
      await store.markSongPlayed(song.id);
      state.songs = await store.getAllSongs();
      renderAllViews();
    }
  }

  async function playCurrent() {
    if (!audio.src) {
      if (state.songs.length) {
        const withAudio = state.songs.find((s) => s.audioBlob instanceof Blob);
        if (withAudio) await loadAndPlaySong(withAudio, true);
        else toast('Agrega un archivo de audio a alguna canción');
      } else {
        toast(isSpectatorMode() ? 'Inicia sesión para subir música' : 'Sube una canción en la pestaña Subir');
      }
      return;
    }
    try {
      await audio.play();
      updatePlayIcons(true);
    } catch {
      updatePlayIcons(false);
      toast('Toca de nuevo para iniciar el audio');
    }
  }

  function pauseCurrent() {
    audio.pause();
    updatePlayIcons(false);
  }

  function togglePlay() {
    if (audio.paused) playCurrent();
    else pauseCurrent();
  }

  async function playNext() {
    if (!state.songs.length) return;
    if (state.shuffle && state.songs.length > 1) {
      let nextIdx = state.currentIndex;
      while (nextIdx === state.currentIndex) {
        nextIdx = Math.floor(Math.random() * state.songs.length);
      }
      await loadAndPlaySong(state.songs[nextIdx], true);
      return;
    }
    const nextIdx = (state.currentIndex + 1) % state.songs.length;
    await loadAndPlaySong(state.songs[nextIdx], true);
  }

  async function playPrev() {
    if (!state.songs.length) return;
    if (audio.currentTime > 3) {
      audio.currentTime = 0;
      return;
    }
    const prevIdx = (state.currentIndex - 1 + state.songs.length) % state.songs.length;
    await loadAndPlaySong(state.songs[prevIdx], true);
  }

  function openEditModal(song) {
    if (!song) return;
    if (!canManageSong(song)) {
      toast('Solo quien subió esta canción puede editarla');
      return;
    }
    state.editingSongId = song.id;
    const modal = $('#edit-song-modal');
    if (!modal) return;

    if ($('#edit-title')) $('#edit-title').value = song.title || '';
    if ($('#edit-artist')) $('#edit-artist').value = song.artist || '';
    if ($('#edit-uploader')) $('#edit-uploader').value = song.uploadedBy || state.user.username || 'Tú';
    if ($('#edit-lyrics-text')) $('#edit-lyrics-text').value = song.lyrics || '';
    if ($('#edit-shared')) $('#edit-shared').checked = song.isShared !== false;
    if ($('#edit-saved')) $('#edit-saved').checked = song.savedInLibrary !== false;
    if ($('#edit-audio')) $('#edit-audio').value = '';
    if ($('#edit-cover')) $('#edit-cover').value = '';
    if ($('#edit-lyrics-file')) $('#edit-lyrics-file').value = '';
    modal.hidden = false;
  }

  function closeEditModal() {
    state.editingSongId = null;
    const modal = $('#edit-song-modal');
    if (modal) modal.hidden = true;
  }

  async function saveSongEdits(songId, patch = {}) {
    if (!store || !songId) return;
    const target = state.songs.find((s) => s.id === songId);
    if (!canManageSong(target)) {
      toast('Solo quien subió esta canción puede modificarla');
      return;
    }
    const updated = await store.updateSong(songId, patch);
    if (!updated) return;

    if (fbSync && typeof fbSync.publishSongToFirebase === 'function' && navigator.onLine) {
      try {
        await fbSync.publishSongToFirebase(updated);
      } catch {
        // Mantiene guardado local si no hay red o falla el sync
      }
    }

    state.songs = await store.getAllSongs();
    if (state.currentSong?.id === updated.id) {
      await loadAndPlaySong(updated, !audio.paused);
    } else {
      renderAllViews();
    }
    toast(`Actualizada: ${updated.title}`);
  }

  async function handleDeleteSong(song) {
    if (!song || !store) return;
    if (!canManageSong(song)) {
      toast('Solo quien subió esta canción puede borrarla');
      return;
    }
    const ok = confirm(`¿Borrar "${song.title}" de la biblioteca?`);
    if (!ok) return;

    const wasCurrent = state.currentSong?.id === song.id;
    await store.deleteSong(song.id);

    if (fbSync && typeof fbSync.deleteSongFromFirebase === 'function' && navigator.onLine) {
      try {
        await fbSync.deleteSongFromFirebase(song.id);
      } catch {
        // Mantiene borrado local si no hay red
      }
    }

    state.songs = await store.getAllSongs();
    state.playlists = await store.getPlaylists();

    if (wasCurrent) {
      audio.pause();
      audio.removeAttribute('src');
      cleanupUrls();
      state.currentSong = null;
      state.currentIndex = -1;
      updatePlayIcons(false);
      $('#mini-title').textContent = 'Pétalos de medianoche';
      $('#mini-artist').textContent = 'Sakura Dúo';
      $('#mini-cover').src = 'icons/icon.svg';
      $('#full-title').textContent = 'Pétalos de medianoche';
      $('#full-artist').textContent = 'Sakura Dúo';
      $('#full-cover').src = 'icons/icon.svg';
    }

    renderAllViews();
    toast(`Borrada: ${song.title}`);
  }

  async function handleToggleSaveSong(song) {
    if (!song || !store) return;
    const updated = await store.toggleSavedInLibrary(song.id);
    if (!updated) return;
    state.songs = await store.getAllSongs();
    if (state.currentSong?.id === updated.id) {
      state.currentSong = updated;
    }
    renderAllViews();
    toast(updated.savedInLibrary ? 'Guardada en tu biblioteca' : 'Quitada de tu biblioteca');
  }

  function escapeHtml(str = '') {
    return String(str)
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;');
  }

  function createSongElement(song, options = {}) {
    const li = document.createElement('li');
    li.className = 'song';

    let itemCoverUrl = '';
    if (song.coverBlob instanceof Blob) {
      itemCoverUrl = URL.createObjectURL(song.coverBlob);
    }

    const hasOffline = Boolean(song.offline && song.audioBlob);
    const isSaved = song.savedInLibrary !== false;
    const canManage = canManageSong(song);
    const uploaderLabel = song.uploadedBy ? ` · Subida por ${escapeHtml(song.uploadedBy)}` : '';

    li.innerHTML = `
      <img class="cover" alt="" src="${itemCoverUrl || 'icons/icon.svg'}">
      <div class="meta">
        <div class="title">${escapeHtml(song.title)}</div>
        <div class="artist">${escapeHtml(song.artist)}${uploaderLabel}</div>
      </div>
      <button type="button" class="icon-btn save-song-btn ${isSaved ? 'on' : ''}" aria-label="${isSaved ? 'Guardada en tu biblioteca' : 'Guardar en tu biblioteca'}" title="${isSaved ? 'Guardada' : 'Guardar'}" style="width:32px;height:32px;font-size:.95rem;">${isSaved ? '★' : '☆'}</button>
      ${options.playlistId ? `<button type="button" class="icon-btn remove-pl-song-btn" aria-label="Quitar de carpeta" title="Quitar de carpeta" style="width:32px;height:32px;font-size:.82rem;">✕</button>` : ''}
      ${canManage ? `<button type="button" class="icon-btn edit-song-btn" aria-label="Editar canción" title="Editar" style="width:32px;height:32px;">✎</button>` : ''}
      ${canManage ? `<button type="button" class="icon-btn del-song-btn" aria-label="Borrar canción" title="Borrar" style="width:32px;height:32px;font-size:.85rem;">🗑</button>` : ''}
      ${hasOffline && !options.compactBadges ? `<span class="offline-tag"><svg width="11" height="11"><use href="#i-sakura"/></svg>Offline</span>` : ''}
    `;

    const img = li.querySelector('img');
    if (itemCoverUrl && img) {
      img.onload = () => URL.revokeObjectURL(itemCoverUrl);
    }

    li.querySelector('.save-song-btn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      handleToggleSaveSong(song);
    });

    li.querySelector('.remove-pl-song-btn')?.addEventListener('click', async (e) => {
      e.stopPropagation();
      if (!options.playlistId || !store) return;
      await store.removeSongFromPlaylist(options.playlistId, song.id);
      state.playlists = await store.getPlaylists();
      renderLibrary();
      toast('Quitada de la carpeta');
    });

    li.querySelector('.edit-song-btn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      openEditModal(song);
    });

    li.querySelector('.del-song-btn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      handleDeleteSong(song);
    });

    li.onclick = () => loadAndPlaySong(song, true);
    return li;
  }

  function renderSongList(selector, list, emptySelector, options = {}) {
    const ul = $(selector);
    const emptyEl = emptySelector ? $(emptySelector) : null;
    if (!ul) return;
    ul.innerHTML = '';

    if (!list || !list.length) {
      if (emptyEl) emptyEl.hidden = false;
      return;
    }
    if (emptyEl) emptyEl.hidden = true;
    list.forEach((song) => ul.appendChild(createSongElement(song, options)));
  }

  function renderSearch() {
    const q = ($('#search-input')?.value || '').trim().toLowerCase();
    if (!q) {
      renderSongList('#list-search', state.songs, '#empty-search');
      return;
    }
    const filtered = state.songs.filter(
      (s) =>
        s.title.toLowerCase().includes(q) ||
        s.artist.toLowerCase().includes(q) ||
        (s.uploadedBy && s.uploadedBy.toLowerCase().includes(q)) ||
        (s.lyrics && s.lyrics.toLowerCase().includes(q))
    );
    renderSongList('#list-search', filtered, '#empty-search');
  }

  function openPlaylistModal(playlist = null) {
    const modal = $('#playlist-modal');
    if (!modal) return;
    state.editingPlaylistId = playlist ? playlist.id : null;
    if ($('#playlist-modal-title')) {
      $('#playlist-modal-title').textContent = playlist ? 'Editar carpeta' : 'Nueva carpeta';
    }
    if ($('#playlist-name-input')) {
      $('#playlist-name-input').value = playlist ? playlist.name : '';
    }
    if ($('#playlist-cover-input')) {
      $('#playlist-cover-input').value = '';
    }
    modal.hidden = false;
  }

  function closePlaylistModal() {
    state.editingPlaylistId = null;
    const modal = $('#playlist-modal');
    if (modal) modal.hidden = true;
  }

  function openAddToPlaylistModal(playlist) {
    const modal = $('#add-to-playlist-modal');
    const container = $('#add-to-playlist-list');
    if (!modal || !container || !playlist) return;

    state.addingToPlaylistId = playlist.id;
    if ($('#add-pl-title')) {
      $('#add-pl-title').textContent = `Agregar a "${playlist.name}"`;
    }

    const currentIds = new Set(playlist.songIds || []);
    container.innerHTML = '';

    if (!state.songs.length) {
      container.innerHTML = '<p class="muted">Aún no hay canciones subidas.</p>';
    } else {
      state.songs.forEach((song) => {
        const checked = currentIds.has(song.id);
        const row = document.createElement('label');
        row.className = 'song';
        row.style.cursor = 'pointer';
        row.innerHTML = `
          <input type="checkbox" data-song-id="${escapeHtml(song.id)}" ${checked ? 'checked' : ''} style="width:18px;height:18px;accent-color:var(--sakura);">
          <div class="meta">
            <div class="title">${escapeHtml(song.title)}</div>
            <div class="artist">${escapeHtml(song.artist)}</div>
          </div>
        `;
        container.appendChild(row);
      });
    }

    modal.hidden = false;
  }

  function closeAddToPlaylistModal() {
    state.addingToPlaylistId = null;
    const modal = $('#add-to-playlist-modal');
    if (modal) modal.hidden = true;
  }

  function renderLibrary() {
    const ul = $('#list-library');
    const emptyEl = $('#empty-library');
    const detailBox = $('#playlist-detail-box');
    if (!ul) return;

    if (detailBox) detailBox.hidden = true;
    ul.innerHTML = '';

    if (state.libraryTab === 'songs') {
      const personalSongs = state.songs.filter((s) => s.savedInLibrary !== false);
      renderSongList('#list-library', personalSongs, '#empty-library');
      return;
    }

    if (state.libraryTab === 'shared') {
      const sharedSongs = state.songs.filter((s) => s.isShared !== false);
      renderSongList('#list-library', sharedSongs, '#empty-library');
      return;
    }

    if (state.libraryTab === 'downloaded') {
      const offlineList = state.songs.filter((s) => s.offline && s.audioBlob);
      renderSongList('#list-library', offlineList, '#empty-library');
      return;
    }

    if (state.libraryTab === 'playlists') {
      const activePl = state.playlists.find((p) => p.id === state.activePlaylistId) || null;

      if (activePl && detailBox) {
        detailBox.hidden = false;
        let plCoverUrl = '';
        if (activePl.coverBlob instanceof Blob) {
          plCoverUrl = URL.createObjectURL(activePl.coverBlob);
        }
        const plSongs = state.songs.filter((s) => (activePl.songIds || []).includes(s.id));

        if ($('#active-pl-cover')) {
          const img = $('#active-pl-cover');
          img.src = plCoverUrl || 'icons/icon.svg';
          if (plCoverUrl) img.onload = () => URL.revokeObjectURL(plCoverUrl);
        }
        if ($('#active-pl-name')) $('#active-pl-name').textContent = activePl.name;
        if ($('#active-pl-count')) {
          $('#active-pl-count').textContent = `${plSongs.length} ${plSongs.length === 1 ? 'canción' : 'canciones'} en la carpeta`;
        }

        renderSongList('#list-playlist-songs', plSongs, '#empty-playlist-songs', {
          playlistId: activePl.id,
          compactBadges: true
        });
        return;
      }

      if (!state.playlists.length) {
        if (emptyEl) emptyEl.hidden = false;
        return;
      }
      if (emptyEl) emptyEl.hidden = true;

      state.playlists.forEach((pl) => {
        const li = document.createElement('li');
        li.className = 'song';

        let plCoverUrl = '';
        if (pl.coverBlob instanceof Blob) {
          plCoverUrl = URL.createObjectURL(pl.coverBlob);
        }

        li.innerHTML = `
          <img class="cover" alt="" src="${plCoverUrl || 'icons/icon.svg'}">
          <div class="meta">
            <div class="title">${escapeHtml(pl.name)}</div>
            <div class="artist">${(pl.songIds || []).length} canciones · Carpeta</div>
          </div>
          <button type="button" class="icon-btn add-pl-songs-btn" aria-label="Agregar canciones" title="Agregar canciones" style="width:32px;height:32px;font-size:1.1rem;">＋</button>
          <button type="button" class="icon-btn edit-pl-btn" aria-label="Editar carpeta" title="Editar carpeta" style="width:32px;height:32px;">✎</button>
          <button type="button" class="icon-btn del-pl-btn" aria-label="Borrar carpeta" title="Borrar carpeta" style="width:32px;height:32px;font-size:.85rem;">🗑</button>
        `;

        const img = li.querySelector('img');
        if (plCoverUrl && img) {
          img.onload = () => URL.revokeObjectURL(plCoverUrl);
        }

        li.querySelector('.add-pl-songs-btn')?.addEventListener('click', (e) => {
          e.stopPropagation();
          openAddToPlaylistModal(pl);
        });

        li.querySelector('.edit-pl-btn')?.addEventListener('click', (e) => {
          e.stopPropagation();
          openPlaylistModal(pl);
        });

        li.querySelector('.del-pl-btn')?.addEventListener('click', async (e) => {
          e.stopPropagation();
          if (!confirm(`¿Borrar la carpeta "${pl.name}"?`)) return;
          await store.deletePlaylist(pl.id);
          if (state.activePlaylistId === pl.id) state.activePlaylistId = null;
          state.playlists = await store.getPlaylists();
          renderLibrary();
          toast('Carpeta borrada');
        });

        li.onclick = () => {
          state.activePlaylistId = pl.id;
          renderLibrary();
        };

        ul.appendChild(li);
      });
    }
  }

  async function refreshStorageMeter() {
    if (!store) return;
    const est = await store.estimateStorage();
    const textEl = $('#storage-text');
    const barEl = $('#storage-bar');
    const usedMb = (est.usage / (1024 * 1024)).toFixed(1);
    const offlineCount = state.songs.filter((s) => s.offline && s.audioBlob).length;

    if (textEl) {
      textEl.textContent = `${offlineCount} sin conexión · ${usedMb} MB usados en el dispositivo`;
    }
    if (barEl) {
      barEl.style.width = `${Math.max(6, est.percent || Math.min(100, offlineCount * 12))}%`;
    }
  }

  function renderAllViews() {
    const recent = state.songs
      .filter((s) => s.lastPlayedAt)
      .sort((a, b) => (b.lastPlayedAt || 0) - (a.lastPlayedAt || 0))
      .slice(0, 6);

    const personalSongs = state.songs.filter((s) => s.savedInLibrary !== false);
    const recentDisplay = recent.length ? recent : personalSongs.slice(0, 6);
    const offlineHome = state.songs.filter((s) => s.offline && s.audioBlob);

    renderSongList('#list-recent', recentDisplay, null);
    renderSongList('#list-offline-home', offlineHome, null);

    const emptyHome = $('#empty-home');
    if (emptyHome) emptyHome.hidden = state.songs.length > 0;

    renderSearch();
    renderLibrary();
    refreshStorageMeter();
  }

  function updateNetworkBanner() {
    const banner = $('#offline-banner');
    if (!banner) return;
    banner.hidden = navigator.onLine;
  }

  function bindEvents() {
    window.addEventListener('online', () => {
      updateNetworkBanner();
      syncWithFirebase({ silent: true });
    });
    window.addEventListener('offline', updateNetworkBanner);
    updateNetworkBanner();

    $$('.nav-btn').forEach((btn) => {
      btn.onclick = () => {
        $$('.nav-btn, .view').forEach((el) => el.classList.remove('active'));
        btn.classList.add('active');
        const target = $('#view-' + btn.dataset.view);
        if (target) target.classList.add('active');
      };
    });

    $$('#library-tabs .chip').forEach((chip) => {
      chip.onclick = () => {
        $$('#library-tabs .chip').forEach((c) => c.classList.remove('active'));
        chip.classList.add('active');
        state.libraryTab = chip.dataset.tab;
        if (state.libraryTab !== 'playlists') {
          state.activePlaylistId = null;
        }
        renderLibrary();
      };
    });

    $('#btn-back-playlists')?.addEventListener('click', () => {
      state.activePlaylistId = null;
      renderLibrary();
    });

    $('#btn-open-add-songs-pl')?.addEventListener('click', () => {
      const pl = state.playlists.find((p) => p.id === state.activePlaylistId);
      if (pl) openAddToPlaylistModal(pl);
    });

    $('#btn-edit-active-pl')?.addEventListener('click', () => {
      const pl = state.playlists.find((p) => p.id === state.activePlaylistId);
      if (pl) openPlaylistModal(pl);
    });

    $('#btn-play-active-pl')?.addEventListener('click', async () => {
      const pl = state.playlists.find((p) => p.id === state.activePlaylistId);
      if (!pl) return;
      const matching = state.songs.filter((s) => (pl.songIds || []).includes(s.id));
      if (!matching.length) {
        toast('Esta carpeta aún no tiene canciones');
        return;
      }
      await loadAndPlaySong(matching[0], true);
    });

    $('#btn-cancel-pl-modal')?.addEventListener('click', closePlaylistModal);

    $('#btn-confirm-pl-modal')?.addEventListener('click', async () => {
      if (!store) return;
      const name = ($('#playlist-name-input')?.value || '').trim();
      if (!name) {
        toast('Escribe un nombre para la carpeta');
        return;
      }
      const coverFile = $('#playlist-cover-input')?.files?.[0] || null;
      const existing = state.editingPlaylistId
        ? state.playlists.find((p) => p.id === state.editingPlaylistId)
        : null;

      await store.savePlaylist(
        name,
        existing ? existing.songIds : [],
        existing ? existing.id : null,
        coverFile || undefined
      );

      state.playlists = await store.getPlaylists();
      closePlaylistModal();
      renderLibrary();
      toast(existing ? 'Carpeta actualizada' : 'Carpeta creada');
    });

    $('#btn-cancel-add-pl')?.addEventListener('click', closeAddToPlaylistModal);

    $('#btn-confirm-add-pl')?.addEventListener('click', async () => {
      if (!store || !state.addingToPlaylistId) return;
      const pl = state.playlists.find((p) => p.id === state.addingToPlaylistId);
      if (!pl) return;

      const selectedIds = Array.from(
        $$('#add-to-playlist-list input[type="checkbox"]:checked')
      ).map((el) => el.dataset.songId);

      await store.savePlaylist(
        pl.name,
        selectedIds,
        pl.id,
        pl.coverBlob instanceof Blob ? pl.coverBlob : null
      );

      state.playlists = await store.getPlaylists();
      closeAddToPlaylistModal();
      renderLibrary();
      toast('Canciones guardadas en la carpeta');
    });

    // Pantalla de acceso
    $('#btn-open-auth-gate')?.addEventListener('click', () => {
      applyUserProfileUI();
      showAuthGate(true, isSpectatorMode() ? 'welcome' : 'login');
    });

    $('#btn-go-login-from-spectator')?.addEventListener('click', () => {
      applyUserProfileUI();
      showAuthGate(true, 'login');
    });

    $('#btn-show-register')?.addEventListener('click', () => {
      setAuthMode('register');
    });

    $('#btn-show-login')?.addEventListener('click', () => {
      setAuthMode('login');
    });

    $('#btn-back-welcome')?.addEventListener('click', () => {
      setAuthMode('welcome');
    });

    // Modo espectador: solo escuchar, no puede subir música
    $('#btn-gate-direct')?.addEventListener('click', async () => {
      state.user = {
        id: 'guest',
        username: 'Espectador',
        email: '',
        provider: 'spectator'
      };
      state.sessionMode = 'spectator';
      state.isLoggedIn = true;
      await persistSessionState();
      applyUserProfileUI();
      renderAllViews();
      showAuthGate(false);
      toast('Modo espectador · solo escuchar');
    });

    $('#btn-gate-google')?.addEventListener('click', () => signInWithSocialProvider('google'));
    $('#btn-gate-facebook')?.addEventListener('click', () => signInWithSocialProvider('facebook'));

    $('#btn-auth-submit')?.addEventListener('click', async () => {
      const mode = $('#auth-form-box')?.dataset.mode || 'login';
      const usernameInput = ($('#gate-username-input')?.value || '').trim();
      const email = ($('#gate-email-input')?.value || '').trim().toLowerCase();
      const password = $('#gate-password-input')?.value || '';

      if (mode === 'register') {
        if (!usernameInput || !email || !password) {
          toast('Completa usuario, correo y contraseña');
          return;
        }
        const ownerId = buildUserId(usernameInput, email, 'local');
        const idx = state.accounts.findIndex((a) => a.email === email);
        const record = { id: ownerId, username: usernameInput, email, password, provider: 'local' };
        if (idx >= 0) state.accounts[idx] = record;
        else state.accounts.push(record);

        state.user = { id: ownerId, username: usernameInput, email, provider: 'local' };
        state.sessionMode = 'account';
        state.isLoggedIn = true;

        if (store) {
          await store.setSetting('sakura_accounts_list', state.accounts);
          await persistSessionState();
        }

        applyUserProfileUI();
        renderAllViews();
        showAuthGate(false);
        toast(`Cuenta creada · Hola, ${usernameInput}`);
        return;
      }

      if (email && password) {
        const found = state.accounts.find((a) => a.email === email);
        if (found) {
          if (found.password && found.password !== password) {
            toast('Contraseña incorrecta');
            return;
          }
          const finalName = usernameInput || found.username || 'Tú';
          const ownerId = found.id || buildUserId(finalName, found.email, found.provider || 'local');
          state.user = {
            id: ownerId,
            username: finalName,
            email: found.email,
            provider: found.provider || 'local'
          };
        } else {
          const fallbackName = usernameInput || email.split('@')[0] || 'Tú';
          const ownerId = buildUserId(fallbackName, email, 'local');
          state.accounts.push({ id: ownerId, username: fallbackName, email, password, provider: 'local' });
          state.user = { id: ownerId, username: fallbackName, email, provider: 'local' };
          if (store) await store.setSetting('sakura_accounts_list', state.accounts);
        }
      } else {
        const quickName = usernameInput || (state.user?.username && state.user.username !== 'Espectador' ? state.user.username : 'Tú');
        const quickEmail = email || state.user?.email || '';
        const ownerId = buildUserId(quickName, quickEmail, 'local');
        state.user = {
          id: ownerId,
          username: quickName,
          email: quickEmail,
          provider: 'local'
        };
      }

      state.sessionMode = 'account';
      state.isLoggedIn = true;
      await persistSessionState();
      applyUserProfileUI();
      renderAllViews();
      showAuthGate(false);
      toast(`Sesión iniciada · ${state.user.username}`);
    });

    $('#gate-autologin-toggle')?.addEventListener('change', async (e) => {
      state.autoLogin = Boolean(e.target.checked);
      await persistSessionState();
      applyUserProfileUI();
    });

    $('#btn-logout-account')?.addEventListener('click', async () => {
      state.isLoggedIn = false;
      state.sessionMode = 'spectator';
      state.user = { id: 'guest', username: 'Espectador', email: '', provider: 'spectator' };
      await persistSessionState();
      applyUserProfileUI();
      renderAllViews();
      showAuthGate(true, 'welcome');
      toast('Sesión cerrada');
    });

    $('#search-input')?.addEventListener('input', renderSearch);

    $('#mini-info')?.addEventListener('click', () => $('#full-player')?.classList.add('open'));
    $('#btn-close-full')?.addEventListener('click', () => $('#full-player')?.classList.remove('open'));
    $('#btn-lyrics')?.addEventListener('click', () => {
      const panel = $('#lyrics-panel');
      if (panel) panel.hidden = !panel.hidden;
    });

    $('#btn-edit-current')?.addEventListener('click', () => {
      if (state.currentSong) openEditModal(state.currentSong);
    });

    $('#btn-delete-current')?.addEventListener('click', () => {
      if (state.currentSong) handleDeleteSong(state.currentSong);
    });

    $('#btn-cancel-edit')?.addEventListener('click', closeEditModal);

    $('#btn-confirm-edit')?.addEventListener('click', async () => {
      if (!state.editingSongId) return;
      const id = state.editingSongId;
      const title = ($('#edit-title')?.value || '').trim();
      const artist = ($('#edit-artist')?.value || '').trim();
      const uploadedBy = ($('#edit-uploader')?.value || '').trim();
      const isShared = Boolean($('#edit-shared')?.checked);
      const savedInLibrary = Boolean($('#edit-saved')?.checked);
      const audioFile = $('#edit-audio')?.files?.[0] || null;
      const coverFile = $('#edit-cover')?.files?.[0] || null;
      const lyricsFile = $('#edit-lyrics-file')?.files?.[0] || null;
      const lyricsTextarea = $('#edit-lyrics-text')?.value;

      let lyrics = lyricsTextarea;
      if (lyricsFile) {
        lyrics = await lyricsFile.text();
      }

      const patch = { title, artist, uploadedBy, isShared, savedInLibrary };
      if (audioFile) {
        patch.audioBlob = audioFile;
        patch.offline = true;
      }
      if (coverFile) patch.coverBlob = coverFile;
      if (lyrics !== undefined) patch.lyrics = lyrics;

      closeEditModal();
      await saveSongEdits(id, patch);
    });

    $('#mini-play')?.addEventListener('click', (e) => {
      e.stopPropagation();
      togglePlay();
    });
    $('#btn-play')?.addEventListener('click', togglePlay);
    $('#btn-next')?.addEventListener('click', playNext);
    $('#btn-prev')?.addEventListener('click', playPrev);

    $('#btn-shuffle')?.addEventListener('click', () => {
      state.shuffle = !state.shuffle;
      $('#btn-shuffle')?.classList.toggle('on', state.shuffle);
      toast(state.shuffle ? 'Aleatorio activado' : 'Aleatorio desactivado');
    });

    $('#btn-repeat')?.addEventListener('click', () => {
      const order = ['off', 'all', 'one'];
      state.repeatMode = order[(order.indexOf(state.repeatMode) + 1) % order.length];
      const btn = $('#btn-repeat');
      btn?.classList.toggle('on', state.repeatMode !== 'off');
      const labels = { off: 'Repetir desactivado', all: 'Repetir lista', one: 'Repetir canción' };
      toast(labels[state.repeatMode]);
    });

    $('#seek')?.addEventListener('input', (e) => {
      const pct = Number(e.target.value) || 0;
      e.target.style.setProperty('--p', `${pct}%`);
      if (audio.duration) {
        audio.currentTime = (pct / 100) * audio.duration;
      }
    });

    audio.addEventListener('timeupdate', () => {
      if (!audio.duration) return;
      const pct = (audio.currentTime / audio.duration) * 100;
      const seekEl = $('#seek');
      const miniBar = $('#mini-progress-bar');
      if (seekEl) {
        seekEl.value = String(pct);
        seekEl.style.setProperty('--p', `${pct}%`);
      }
      if (miniBar) miniBar.style.width = `${pct}%`;
      $('#t-current').textContent = formatTime(audio.currentTime);
      $('#t-total').textContent = formatTime(audio.duration);
      syncLyricsWithTime(audio.currentTime);
    });

    audio.addEventListener('play', () => updatePlayIcons(true));
    audio.addEventListener('pause', () => updatePlayIcons(false));
    audio.addEventListener('ended', async () => {
      if (state.repeatMode === 'one') {
        audio.currentTime = 0;
        await playCurrent();
      } else if (state.repeatMode === 'all' || state.shuffle || state.currentIndex < state.songs.length - 1) {
        await playNext();
      } else {
        updatePlayIcons(false);
      }
    });

    $('#btn-download')?.addEventListener('click', async () => {
      if (!state.currentSong || !store) return;
      const nextOffline = !state.currentSong.offline;
      await store.setSongOffline(state.currentSong.id, nextOffline);
      state.currentSong.offline = nextOffline;
      state.songs = await store.getAllSongs();
      updateOfflineUI(state.currentSong);
      renderAllViews();
      toast(nextOffline ? 'Guardada sin conexión' : 'Quitada de sin conexión');
    });

    $('#in-cat-photo')?.addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = async () => {
        const dataUrl = reader.result;
        applyCatPhoto(dataUrl);
        if (store) await store.setSetting('chochete_cat_photo', dataUrl);
        toast('Foto del gatito de Chochete guardada');
      };
      reader.readAsDataURL(file);
    });

    $('#btn-reset-cat')?.addEventListener('click', async () => {
      if ($('#in-cat-photo')) $('#in-cat-photo').value = '';
      applyCatPhoto(null);
      if (store) await store.setSetting('chochete_cat_photo', null);
      toast('Ilustración restaurada');
    });

    $('#in-audio')?.addEventListener('change', async (e) => {
      if (isSpectatorMode()) {
        e.target.value = '';
        toast('Modo espectador: inicia sesión para subir música');
        return;
      }
      const files = Array.from(e.target.files || []);
      if (!files.length) return;

      const firstMeta = await readAudioTags(files[0]);
      if (files.length === 1) {
        if ($('#in-title') && !$('#in-title').value.trim()) {
          $('#in-title').value = firstMeta.title;
        }
        if ($('#in-artist') && !$('#in-artist').value.trim()) {
          $('#in-artist').value = firstMeta.artist;
        }
        if (firstMeta.coverBlob && !$('#in-cover')?.files?.[0]) {
          showDetectedCoverPreview(firstMeta.coverBlob);
        }
        toast(`Detectado: ${firstMeta.title} · ${firstMeta.artist}`);
      } else {
        clearDetectedCoverPreview();
        toast(`${files.length} audios listos · se detectarán al guardar`);
      }
    });

    $('#in-cover')?.addEventListener('change', (e) => {
      if (e.target.files?.[0]) {
        clearDetectedCoverPreview();
      }
    });

    $('#btn-save-song')?.addEventListener('click', async () => {
      if (state.isSavingSong) return;

      if (isSpectatorMode()) {
        toast('Modo espectador: solo puedes escuchar. Inicia sesión para subir música');
        showAuthGate(true, 'login');
        return;
      }

      const audioFiles = Array.from($('#in-audio')?.files || []);
      const manualCoverFile = $('#in-cover')?.files?.[0] || null;
      const lyricsFile = $('#in-lyrics')?.files?.[0] || null;
      const titleInput = ($('#in-title')?.value || '').trim();
      const artistInput = ($('#in-artist')?.value || '').trim();
      const uploaderInput = ($('#in-uploader')?.value || '').trim() || state.user.username || 'Tú';
      const isShared = $('#in-shared') ? Boolean($('#in-shared').checked) : true;
      const ownerId = state.user.id || buildUserId(uploaderInput, state.user.email, state.user.provider);

      if (!audioFiles.length) {
        toast('Selecciona primero un archivo de audio');
        return;
      }

      state.isSavingSong = true;
      applyUserProfileUI();

      try {
        let lyricsText = '';
        if (lyricsFile) {
          lyricsText = await lyricsFile.text();
        }

        let lastSaved = null;
        for (let i = 0; i < audioFiles.length; i++) {
          const audioFile = audioFiles[i];
          const meta = await readAudioTags(audioFile);

          const finalTitle =
            audioFiles.length === 1 && titleInput
              ? titleInput
              : meta.title || audioFile.name.replace(/\.[^/.]+$/, '');

          const finalArtist =
            audioFiles.length === 1 && artistInput
              ? artistInput
              : meta.artist || 'Sakura Dúo';

          const finalCover =
            manualCoverFile ||
            (audioFiles.length === 1 ? state.detectedCoverBlob : null) ||
            meta.coverBlob ||
            null;

          lastSaved = await store.saveSong({
            title: finalTitle,
            artist: finalArtist,
            ownerId,
            uploadedBy: uploaderInput,
            uploadedByEmail: state.user.email || '',
            isShared,
            savedInLibrary: true,
            audioBlob: audioFile,
            coverBlob: finalCover,
            lyrics: audioFiles.length === 1 ? lyricsText : '',
            offline: true
          });

          if (lastSaved && fbSync && typeof fbSync.publishSongToFirebase === 'function' && navigator.onLine) {
            try {
              await fbSync.publishSongToFirebase(lastSaved);
            } catch {
              // Si falla el envío remoto, queda guardada localmente
            }
          }
        }

        $('#in-audio').value = '';
        $('#in-cover').value = '';
        $('#in-lyrics').value = '';
        $('#in-title').value = '';
        $('#in-artist').value = '';
        clearDetectedCoverPreview();

        state.songs = await store.getAllSongs();
        renderAllViews();

        if (lastSaved) {
          toast(
            audioFiles.length > 1
              ? `Guardadas ${audioFiles.length} canciones`
              : `Guardada: ${lastSaved.title}`
          );
          await loadAndPlaySong(lastSaved, true);
        }
      } finally {
        state.isSavingSong = false;
        applyUserProfileUI();
      }
    });

    $('#btn-new-playlist')?.addEventListener('click', () => {
      openPlaylistModal(null);
    });

    $('#btn-sync')?.addEventListener('click', () => {
      syncWithFirebase({ silent: false });
    });
  }

  async function registerServiceWorker() {
    if ('serviceWorker' in navigator) {
      try {
        await navigator.serviceWorker.register('./sw.js');
      } catch {
        // Sin bloqueo si el entorno local no permite SW
      }
    }
  }

  async function init() {
    bindEvents();
    registerServiceWorker();

    if (store) {
      await store.open();

      const savedAccounts = await store.getSetting('sakura_accounts_list', []);
      if (Array.isArray(savedAccounts)) {
        state.accounts = savedAccounts;
      }

      const savedSession = await store.getSetting('sakura_session', null);
      const savedProfile = await store.getSetting('sakura_user_profile', null);

      if (savedSession && typeof savedSession === 'object') {
        state.autoLogin = savedSession.autoLogin !== false;
        state.sessionMode = savedSession.sessionMode || 'spectator';
        const baseUser = savedSession.user || savedProfile || {};
        const provider = baseUser.provider || (state.sessionMode === 'spectator' ? 'spectator' : 'local');
        const username = provider === 'spectator' ? 'Espectador' : ((baseUser.username || 'Tú').trim() || 'Tú');
        const email = provider === 'spectator' ? '' : (baseUser.email || '').trim();
        state.user = {
          id: baseUser.id || buildUserId(username, email, provider),
          username,
          email,
          provider
        };
        state.isLoggedIn = Boolean(savedSession.isLoggedIn);
      } else if (savedProfile && typeof savedProfile === 'object') {
        const provider = savedProfile.provider || 'local';
        const username = (savedProfile.username || 'Tú').trim() || 'Tú';
        const email = (savedProfile.email || '').trim();
        state.user = {
          id: savedProfile.id || buildUserId(username, email, provider),
          username,
          email,
          provider
        };
        state.sessionMode = provider === 'spectator' ? 'spectator' : 'account';
        state.autoLogin = true;
        state.isLoggedIn = false;
      }

      applyUserProfileUI();
      const shouldShowGate = !(state.autoLogin && state.isLoggedIn);
      showAuthGate(shouldShowGate, 'welcome');

      const savedCat = await store.getSetting('chochete_cat_photo', null);
      if (savedCat) applyCatPhoto(savedCat);

      state.songs = await store.getAllSongs();
      state.playlists = await store.getPlaylists();
      renderAllViews();

      if (state.songs.length) {
        await loadAndPlaySong(state.songs[0], false);
      }

      syncWithFirebase({ silent: true });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
