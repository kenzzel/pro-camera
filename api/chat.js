export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const { apiKey, payload } = req.body || {};
    let finalKey = (apiKey || process.env.AI_API_KEY || '').trim();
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

    const data = await upstream.json();
    return res.status(upstream.status).json(data);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}
