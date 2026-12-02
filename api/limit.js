export default async function handler(req, res) {
  const REDIS_URL = process.env.UPSTASH_REDIS_REST_URL;
  const REDIS_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN;

  const redisCmd = async (commandArray) => {
    const r = await fetch(`${REDIS_URL}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${REDIS_TOKEN}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(commandArray)
    });
    return r.json();
  };

  const { action, deviceId, type } = req.method === 'GET' ? req.query : (req.body || {});
  if (!deviceId) return res.status(400).json({ error: 'deviceId wajib diisi' });

  const photoKey = `uhd:limit:${deviceId}:photo`;
  const videoKey = `uhd:limit:${deviceId}:video`;

  if (action === 'status' || req.method === 'GET') {
    const [pRes, vRes] = await Promise.all([
      redisCmd(['GET', photoKey]),
      redisCmd(['GET', videoKey])
    ]);
    const usedPhoto = parseInt(pRes.result || '0', 10);
    const usedVideo = parseInt(vRes.result || '0', 10);
    return res.status(200).json({
      remPhoto: Math.max(0, 3 - usedPhoto),
      remVideo: Math.max(0, 2 - usedVideo)
    });
  }

  if (action === 'consume') {
    const targetKey = type === 'video' ? videoKey : photoKey;
    const maxLimit = type === 'video' ? 2 : 3;
    const cur = await redisCmd(['GET', targetKey]);
    const used = parseInt(cur.result || '0', 10);

    if (used >= maxLimit) {
      return res.status(403).json({ error: 'Limit perangkat sudah habis', remaining: 0 });
    }

    const nextUsed = used + 1;
    await redisCmd(['SET', targetKey, String(nextUsed)]);
    return res.status(200).json({ remaining: Math.max(0, maxLimit - nextUsed) });
  }

  if (action === 'reset') {
    await Promise.all([
      redisCmd(['SET', photoKey, '0']),
      redisCmd(['SET', videoKey, '0'])
    ]);
    return res.status(200).json({ ok: true, remPhoto: 3, remVideo: 2 });
  }

  return res.status(400).json({ error: 'Action tidak valid' });
}
