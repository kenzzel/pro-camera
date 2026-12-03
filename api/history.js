// api/history.js
export default async function handler(req, res) {
  const SUPABASE_URL = (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim().replace(/\/$/, '');
  const SUPABASE_KEY = (
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    ''
  ).trim();

  if (!SUPABASE_URL || !SUPABASE_KEY) {
    return res.status(500).json({ error: 'Konfigurasi SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY belum diisi di Vercel.' });
  }

  const headers = {
    apikey: SUPABASE_KEY,
    'Content-Type': 'application/json'
  };
  if (SUPABASE_KEY.startsWith('eyJ')) {
    headers.Authorization = `Bearer ${SUPABASE_KEY}`;
  }

  try {
    // 1. AMBIL DAFTAR RIWAYAT MILIK AKUN TERTENTU
    if (req.method === 'GET') {
      const username = String(req.query.username || '').trim().toLowerCase();
      if (!username) return res.status(400).json({ error: 'Username wajib diisi' });

      const queryUrl = `${SUPABASE_URL}/rest/v1/hd_history?username=eq.${encodeURIComponent(username)}&order=created_at.desc&limit=30`;
      const dbRes = await fetch(queryUrl, { headers });
      const items = await dbRes.json();

      if (!dbRes.ok) throw new Error(items.message || `Supabase HTTP ${dbRes.status}`);
      return res.status(200).json({ items: Array.isArray(items) ? items : [] });
    }

    // 2. BUAT SIGNED UPLOAD URL ATAU SIMPAN METADATA RIWAYAT
    if (req.method === 'POST') {
      const { action, username, mediaType, resolutionLabel, fileExt, fileUrl, storagePath } = req.body || {};
      const cleanUser = String(username || '').trim().toLowerCase();
      if (!cleanUser) return res.status(400).json({ error: 'Username tidak valid' });

      if (action === 'sign_upload') {
        const ext = (fileExt || (mediaType === 'video' ? 'webm' : 'jpg')).replace(/[^a-z0-9]/gi, '');
        const objectPath = `${cleanUser}/${Date.now()}-${Math.random().toString(36).slice(2, 7)}.${ext}`;

        const signRes = await fetch(`${SUPABASE_URL}/storage/v1/object/upload/sign/hd-media/${objectPath}`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ expiresIn: 300 })
        });
        const signData = await signRes.json();
        if (!signRes.ok) throw new Error(signData.message || 'Gagal membuat Signed URL Storage');

        const signedUrl = signData.url.startsWith('http')
          ? signData.url
          : `${SUPABASE_URL}/storage/v1${signData.url}`;
        const publicUrl = `${SUPABASE_URL}/storage/v1/object/public/hd-media/${objectPath}`;

        return res.status(200).json({ signedUrl, publicUrl, storagePath: objectPath });
      }

      if (action === 'save_record') {
        if (!fileUrl || !storagePath) return res.status(400).json({ error: 'URL file wajib ada' });

        const insertRes = await fetch(`${SUPABASE_URL}/rest/v1/hd_history`, {
          method: 'POST',
          headers: { ...headers, Prefer: 'return=representation' },
          body: JSON.stringify({
            username: cleanUser,
            media_type: mediaType === 'video' ? 'video' : 'photo',
            resolution_label: resolutionLabel || 'Ultra HD',
            file_url: fileUrl,
            storage_path: storagePath
          })
        });
        const inserted = await insertRes.json();
        if (!insertRes.ok) throw new Error(inserted.message || 'Gagal menyimpan riwayat ke database');

        return res.status(200).json({ ok: true, record: inserted[0] || null });
      }

      return res.status(400).json({ error: 'Action tidak dikenal' });
    }

    // 3. HAPUS RIWAYAT & FILE DI STORAGE
    if (req.method === 'DELETE') {
      const { id, username, storagePath } = req.body || {};
      const cleanUser = String(username || '').trim().toLowerCase();
      if (!id || !cleanUser) return res.status(400).json({ error: 'ID dan username wajib diisi' });

      if (storagePath) {
        await fetch(`${SUPABASE_URL}/storage/v1/object/hd-media/${storagePath}`, {
          method: 'DELETE',
          headers
        }).catch(() => {});
      }

      const delRes = await fetch(
        `${SUPABASE_URL}/rest/v1/hd_history?id=eq.${encodeURIComponent(id)}&username=eq.${encodeURIComponent(cleanUser)}`,
        { method: 'DELETE', headers }
      );
      if (!delRes.ok) throw new Error('Gagal menghapus riwayat');

      return res.status(200).json({ ok: true });
    }

    return res.status(405).json({ error: 'Method tidak diizinkan' });
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Server error' });
  }
}
