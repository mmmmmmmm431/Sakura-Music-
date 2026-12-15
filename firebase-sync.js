(() => {
  const DB_URL = 'https://sakura-music-95b95-default-rtdb.firebaseio.com';

  // Completa estos datos desde Firebase Console -> Configuración del proyecto -> Tus apps (Web)
  const FIREBASE_CONFIG = {
    apiKey: '',
    authDomain: '',
    databaseURL: DB_URL,
    projectId: '',
    storageBucket: '',
    messagingSenderId: '',
    appId: ''
  };

  function songEndpoint(id = '') {
    return id
      ? `${DB_URL}/songs/${encodeURIComponent(id)}.json`
      : `${DB_URL}/songs.json`;
  }

  async function fetchRemoteSongs() {
    const res = await fetch(songEndpoint(), { cache: 'no-store' });
    if (!res.ok) throw new Error('No se pudieron leer las canciones de Firebase');
    const data = await res.json();
    if (!data || typeof data !== 'object') return [];

    return Object.entries(data).map(([id, item]) => ({
      id: item?.id || id,
      title: item?.title || 'Sin título',
      artist: item?.artist || 'Sakura Dúo',
      ownerId: item?.ownerId || '',
      uploadedBy: item?.uploadedBy || 'Anónimo',
      uploadedByEmail: item?.uploadedByEmail || '',
      isShared: item?.isShared !== false,
      savedInLibrary: item?.savedInLibrary !== false,
      lyrics: item?.lyrics || '',
      coverDataUrl: item?.coverDataUrl || '',
      audioDataUrl: item?.audioDataUrl || '',
      offline: false,
      createdAt: item?.createdAt || Date.now(),
      lastPlayedAt: item?.lastPlayedAt || 0
    }));
  }

  function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      if (!(blob instanceof Blob)) {
        resolve('');
        return;
      }
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(reader.error || new Error('Error leyendo archivo'));
      reader.readAsDataURL(blob);
    });
  }

  async function publishSongToFirebase(song) {
    if (!song || !song.id) return false;

    // Nota: en Realtime Database conviene cuidar el tamaño de los audios en base64;
    // si un archivo es muy pesado, conviene usar Storage y guardar solo su URL.
    const coverDataUrl = song.coverBlob instanceof Blob ? await blobToDataUrl(song.coverBlob) : '';
    const payload = {
      id: song.id,
      title: song.title,
      artist: song.artist,
      ownerId: song.ownerId || '',
      uploadedBy: song.uploadedBy || 'Anónimo',
      uploadedByEmail: song.uploadedByEmail || '',
      isShared: song.isShared !== false,
      savedInLibrary: song.savedInLibrary !== false,
      lyrics: song.lyrics || '',
      coverDataUrl,
      createdAt: song.createdAt || Date.now()
    };

    const res = await fetch(songEndpoint(song.id), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    if (!res.ok) throw new Error('No se pudo publicar la canción en Firebase');
    return true;
  }

  async function deleteSongFromFirebase(songId) {
    if (!songId) return false;
    const res = await fetch(songEndpoint(songId), { method: 'DELETE' });
    if (!res.ok) throw new Error('No se pudo borrar la canción en Firebase');
    return true;
  }

  window.sakuraFirebaseSync = {
    config: FIREBASE_CONFIG,
    databaseUrl: DB_URL,
    fetchRemoteSongs,
    publishSongToFirebase,
    deleteSongFromFirebase
  };
})();
