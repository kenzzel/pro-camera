// supabase-history.js
window.StudioHistory = {
  async saveMediaToAccount({ username, mediaType, resolutionLabel, fileBlob, fileExt }) {
    if (!username || !fileBlob) return null;
    try {
      // 1. Minta Signed URL dari /api/history
      const signRes = await fetch('/api/history', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'sign_upload',
          username,
          mediaType,
          fileExt
        })
      });
      if (!signRes.ok) return null;
      const { signedUrl, publicUrl, storagePath } = await signRes.json();

      // 2. Upload langsung file Blob ke Supabase Storage
      const uploadRes = await fetch(signedUrl, {
        method: 'PUT',
        headers: { 'Content-Type': fileBlob.type || 'application/octet-stream' },
        body: fileBlob
      });
      if (!uploadRes.ok) return null;

      // 3. Simpan metadata riwayat ke database Supabase
      const saveRes = await fetch('/api/history', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'save_record',
          username,
          mediaType,
          resolutionLabel,
          fileUrl: publicUrl,
          storagePath
        })
      });
      if (!saveRes.ok) return null;
      return await saveRes.json();
    } catch (e) {
      console.warn('Gagal menyinkronkan riwayat Supabase:', e);
      return null;
    }
  },

  async fetchAccountHistory(username) {
    if (!username) return [];
    try {
      const res = await fetch(`/api/history?username=${encodeURIComponent(username)}`);
      if (!res.ok) return [];
      const data = await res.json();
      return data.items || [];
    } catch (e) {
      return [];
    }
  },

  async deleteHistoryItem(id, username, storagePath) {
    const res = await fetch('/api/history', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, username, storagePath })
    });
    return res.ok;
  }
};
