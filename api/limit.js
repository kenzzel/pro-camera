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

  try {
    const { action, username, type } = req.method === 'GET' ? req.query : (req.body || {});
    const cleanUser = (username || '').trim().toLowerCase();
    if (!cleanUser) return res.status(400).json({ error: 'Akun belum login' });

    const accountKey = `uhd:account:${cleanUser}`;
    const existing = await redisCmd(['GET', accountKey]);
    if (!existing.result) {
      return res.status(404).json({ error: 'Akun tidak ditemukan di database' });
    }

    const acc = JSON.parse(existing.result);

    if (action === 'status' || req.method === 'GET') {
      return res.status(200).json({
        username: acc.username,
        remPhoto: Math.max(0, 3 - (acc.usedPhoto || 0)),
        remVideo: Math.max(0, 2 - (acc.usedVideo || 0))
      });
    }

    if (action === 'consume') {
      const isVideo = type === 'video';
      const maxLimit = isVideo ? 2 : 3;
      const usedNow = isVideo ? (acc.usedVideo || 0) : (acc.usedPhoto || 0);

      if (usedNow >= maxLimit) {
        return res.status(403).json({ error: 'Limit akun sudah habis', remaining: 0 });
      }

      if (isVideo) acc.usedVideo = usedNow + 1;
      else acc.usedPhoto = usedNow + 1;

      await redisCmd(['SET', accountKey, JSON.stringify(acc)]);
      return res.status(200).json({
        remaining: Math.max(0, maxLimit - (usedNow + 1))
      });
    }

    if (action === 'reset') {
      acc.usedPhoto = 0;
      acc.usedVideo = 0;
      await redisCmd(['SET', accountKey, JSON.stringify(acc)]);
      return res.status(200).json({ ok: true, username: acc.username, remPhoto: 3, remVideo: 2 });
    }

    return res.status(400).json({ error: 'Action tidak valid' });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}
