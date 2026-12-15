const DB_NAME = 'sakura_duo_db';
const DB_VERSION = 2;

class OfflineStore {
  constructor() {
    this.db = null;
  }

  open() {
    if (this.db) return Promise.resolve(this.db);

    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);

      req.onupgradeneeded = (e) => {
        const db = e.target.result;

        if (!db.objectStoreNames.contains('songs')) {
          const songs = db.createObjectStore('songs', { keyPath: 'id' });
          songs.createIndex('createdAt', 'createdAt', { unique: false });
          songs.createIndex('offline', 'offline', { unique: false });
        }

        if (!db.objectStoreNames.contains('playlists')) {
          db.createObjectStore('playlists', { keyPath: 'id' });
        }

        if (!db.objectStoreNames.contains('settings')) {
          db.createObjectStore('settings', { keyPath: 'key' });
        }
      };

      req.onsuccess = (e) => {
        this.db = e.target.result;
        resolve(this.db);
      };

      req.onerror = () => reject(req.error);
    });
  }

  async _tx(storeName, mode, fn) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, mode);
      const store = tx.objectStore(storeName);
      const request = fn(store);

      tx.oncomplete = () => resolve(request ? request.result : true);
      tx.onerror = () => reject(tx.error);
    });
  }

  async saveSong(song) {
    const hasAudio = song.audioBlob instanceof Blob;
    const item = {
      id: song.id || `song_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      title: (song.title || 'Sin título').trim(),
      artist: (song.artist || 'Sakura Dúo').trim(),
      ownerId: (song.ownerId || '').trim(),
      uploadedBy: (song.uploadedBy || 'Tú').trim(),
      uploadedByEmail: (song.uploadedByEmail || '').trim(),
      isShared: song.isShared !== undefined ? Boolean(song.isShared) : true,
      savedInLibrary: song.savedInLibrary !== undefined ? Boolean(song.savedInLibrary) : true,
      audioBlob: hasAudio ? song.audioBlob : null,
      coverBlob: song.coverBlob instanceof Blob ? song.coverBlob : null,
      lyrics: song.lyrics || '',
      offline: hasAudio ? (song.offline !== undefined ? Boolean(song.offline) : true) : false,
      createdAt: song.createdAt || Date.now(),
      updatedAt: Date.now(),
      lastPlayedAt: song.lastPlayedAt || null
    };
    await this._tx('songs', 'readwrite', (store) => store.put(item));
    return item;
  }

  async updateSong(id, patch = {}) {
    const existing = await this._tx('songs', 'readonly', (store) => store.get(id));
    if (!existing) return null;

    const nextAudioBlob =
      patch.audioBlob instanceof Blob
        ? patch.audioBlob
        : patch.audioBlob === null
          ? null
          : existing.audioBlob;

    const nextCoverBlob =
      patch.coverBlob instanceof Blob
        ? patch.coverBlob
        : patch.coverBlob === null
          ? null
          : existing.coverBlob;

    const updated = {
      ...existing,
      title: patch.title !== undefined ? (String(patch.title).trim() || existing.title) : existing.title,
      artist: patch.artist !== undefined ? (String(patch.artist).trim() || existing.artist) : existing.artist,
      ownerId:
        patch.ownerId !== undefined
          ? String(patch.ownerId).trim()
          : (existing.ownerId || ''),
      uploadedBy:
        patch.uploadedBy !== undefined
          ? (String(patch.uploadedBy).trim() || existing.uploadedBy)
          : (existing.uploadedBy || 'Tú'),
      uploadedByEmail:
        patch.uploadedByEmail !== undefined
          ? String(patch.uploadedByEmail).trim()
          : (existing.uploadedByEmail || ''),
      isShared: patch.isShared !== undefined ? Boolean(patch.isShared) : (existing.isShared ?? true),
      savedInLibrary:
        patch.savedInLibrary !== undefined
          ? Boolean(patch.savedInLibrary)
          : (existing.savedInLibrary ?? true),
      lyrics: patch.lyrics !== undefined ? patch.lyrics : existing.lyrics,
      audioBlob: nextAudioBlob,
      coverBlob: nextCoverBlob,
      offline:
        patch.offline !== undefined
          ? Boolean(patch.offline && nextAudioBlob instanceof Blob)
          : Boolean(existing.offline && nextAudioBlob instanceof Blob),
      createdAt: patch.createdAt !== undefined ? patch.createdAt : existing.createdAt,
      lastPlayedAt: patch.lastPlayedAt !== undefined ? patch.lastPlayedAt : existing.lastPlayedAt,
      updatedAt: Date.now()
    };

    await this._tx('songs', 'readwrite', (store) => store.put(updated));
    return updated;
  }

  async toggleSavedInLibrary(id) {
    const existing = await this._tx('songs', 'readonly', (store) => store.get(id));
    if (!existing) return null;
    const nextSaved = !(existing.savedInLibrary ?? true);
    return this.updateSong(id, { savedInLibrary: nextSaved });
  }

  async getAllSongs() {
    const songs = await this._tx('songs', 'readonly', (store) => store.getAll());
    return (songs || []).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  }

  async getRecentSongs(limit = 8) {
    const all = await this.getAllSongs();
    return all
      .filter((s) => s.lastPlayedAt)
      .sort((a, b) => (b.lastPlayedAt || 0) - (a.lastPlayedAt || 0))
      .slice(0, limit);
  }

  async getOfflineSongs() {
    const all = await this.getAllSongs();
    return all.filter((s) => Boolean(s.offline) && Boolean(s.audioBlob));
  }

  async setSongOffline(id, offline) {
    return this.updateSong(id, { offline: Boolean(offline) });
  }

  async markSongPlayed(id) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('songs', 'readwrite');
      const store = tx.objectStore('songs');
      const getReq = store.get(id);

      getReq.onsuccess = () => {
        const song = getReq.result;
        if (!song) return resolve(null);
        song.lastPlayedAt = Date.now();
        store.put(song);
      };

      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
  }

  async deleteSong(id) {
    await this._tx('songs', 'readwrite', (store) => store.delete(id));
    const playlists = await this.getPlaylists();
    for (const pl of playlists) {
      if (Array.isArray(pl.songIds) && pl.songIds.includes(id)) {
        const nextIds = pl.songIds.filter((sid) => sid !== id);
        await this.savePlaylist(pl.name, nextIds, pl.id, pl.coverBlob || null);
      }
    }
    return true;
  }

  async savePlaylist(name, songIds = [], existingId = null, coverBlob = undefined) {
    const prev = existingId
      ? await this._tx('playlists', 'readonly', (store) => store.get(existingId))
      : null;

    let nextCover = prev?.coverBlob instanceof Blob ? prev.coverBlob : null;
    if (coverBlob instanceof Blob) {
      nextCover = coverBlob;
    } else if (coverBlob === null) {
      nextCover = null;
    }

    const playlist = {
      id: prev?.id || `pl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: (name || 'Nueva carpeta').trim(),
      songIds: Array.from(new Set(songIds)),
      coverBlob: nextCover,
      createdAt: prev?.createdAt || Date.now(),
      updatedAt: Date.now()
    };
    await this._tx('playlists', 'readwrite', (store) => store.put(playlist));
    return playlist;
  }

  async addSongsToPlaylist(playlistId, songIds = []) {
    const pl = await this._tx('playlists', 'readonly', (store) => store.get(playlistId));
    if (!pl) return null;
    return this.savePlaylist(
      pl.name,
      [...(pl.songIds || []), ...songIds],
      pl.id,
      pl.coverBlob instanceof Blob ? pl.coverBlob : null
    );
  }

  async removeSongFromPlaylist(playlistId, songId) {
    const pl = await this._tx('playlists', 'readonly', (store) => store.get(playlistId));
    if (!pl) return null;
    const nextIds = (pl.songIds || []).filter((id) => id !== songId);
    return this.savePlaylist(
      pl.name,
      nextIds,
      pl.id,
      pl.coverBlob instanceof Blob ? pl.coverBlob : null
    );
  }

  async deletePlaylist(playlistId) {
    return this._tx('playlists', 'readwrite', (store) => store.delete(playlistId));
  }

  async getPlaylists() {
    const list = await this._tx('playlists', 'readonly', (store) => store.getAll());
    return (list || []).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  }

  async setSetting(key, value) {
    return this._tx('settings', 'readwrite', (store) => store.put({ key, value }));
  }

  async getSetting(key, fallback = null) {
    const record = await this._tx('settings', 'readonly', (store) => store.get(key));
    return record ? record.value : fallback;
  }

  async estimateStorage() {
    if (navigator.storage && navigator.storage.estimate) {
      const { usage = 0, quota = 0 } = await navigator.storage.estimate();
      return {
        usage,
        quota,
        percent: quota > 0 ? Math.min(100, Math.round((usage / quota) * 100)) : 0
      };
    }
    return { usage: 0, quota: 0, percent: 0 };
  }
}

window.offlineStore = new OfflineStore();
