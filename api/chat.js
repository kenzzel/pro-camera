export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const { apiKey, payload } = req.body || {};
    let finalKey = (apiKey || process.env.AI_API_KEY || '').trim();

    // Ambil key terbaru dari Upstash Redis jika tersedia
    if (!finalKey && process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN) {
      try {
        const r = await fetch(process.env.UPSTASH_REDIS_REST_URL, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${process.env.UPSTASH_REDIS_REST_TOKEN}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify(['GET', 'uhd:global_config'])
        });
        const redisData = await r.json();
        if (redisData.result) {
          const saved = JSON.parse(redisData.result);
          if (saved.apiKey) finalKey = saved.apiKey.trim();
        }
      } catch (e) {}
    }

    if (finalKey.startsWith('Ht-')) finalKey = 'ht-' + finalKey.slice(3);

    if (!finalKey) {
      return res.status(401).json({ error: 'API Key AI belum dikonfigurasi.' });
    }

    const upstream = await fetch('https://api.hitam.tech/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${finalKey}`
      },
      body: JSON.stringify(payload)
    });

    const rawText = await upstream.text();
    let data;
    try {
      data = JSON.parse(rawText);
    } catch {
      return res.status(upstream.status || 502).json({
        error: `Server AI (api.hitam.tech) mengembalikan respons tidak valid (HTTP ${upstream.status}).`,
        detail: rawText.slice(0, 200)
      });
    }

    return res.status(upstream.status).json(data);
  } catch (err) {
    return res.status(502).json({
      error: `Gagal terhubung ke server AI (api.hitam.tech): ${err.message}`
    });
  }
}
