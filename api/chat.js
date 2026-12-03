export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const fallbackResponse = {
    choices: [
      {
        message: {
          content: JSON.stringify([
            'Kejernihan Ultra-HD dalam setiap sudut frame. #UltraHDStudio #4KPhoto',
            'Detail tajam yang menghidupkan kembali momen berharga. #UltraHD #Photography',
            'Crystal clear clarity, elevated to perfection. #4KEnhance #StudioVibes'
          ])
        }
      }
    ]
  };

  try {
    const { apiKey, payload } = req.body || {};
    let finalKey = (apiKey || process.env.AI_API_KEY || '').trim();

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
      return res.status(200).json(fallbackResponse);
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 5000);

    const upstream = await fetch('https://api.hitam.tech/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${finalKey}`
      },
      body: JSON.stringify(payload),
      signal: controller.signal
    });
    clearTimeout(timeoutId);

    if (!upstream.ok) {
      return res.status(200).json(fallbackResponse);
    }

    const rawText = await upstream.text();
    const data = JSON.parse(rawText);
    return res.status(200).json(data);
  } catch (err) {
    // Jika server AI mati/timeout, langsung pakai balasan cadangan agar tidak error 502
    return res.status(200).json(fallbackResponse);
  }
}
