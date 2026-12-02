function getTodayWIB() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });
}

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
    const todayWIB = getTodayWIB();

    const cfgRes = await redisCmd(['GET', 'uhd:global_config']);
    const cfg = cfgRes.result ? JSON.parse(cfgRes.result) : {};
    const MAX_DAILY = Math.max(1, Math.min(50, Number(cfg.dailyLimit) || 5));

    if (action === 'list') {
      const membersRes = await redisCmd(['SMEMBERS', 'uhd:accounts_list']);
      const usernames = Array.isArray(membersRes.result) ? membersRes.result : [];

      if (usernames.length === 0) {
        return res.status(200).json({ accounts: [], dailyLimit: MAX_DAILY });
      }

      const keys = usernames.map(u => `uhd:account:${u}`);
      const valuesRes = await redisCmd(['MGET', ...keys]);
      const rawList = Array.isArray(valuesRes.result) ? valuesRes.result : [];

      const accounts = [];
      for (const item of rawList) {
        if (!item) continue;
        const acc = JSON.parse(item);
        if (acc.lastResetDate !== todayWIB) {
          acc.usedPhoto = 0;
          acc.usedVideo = 0;
          acc.lastResetDate = todayWIB;
          await redisCmd(['SET', `uhd:account:${acc.username}`, JSON.stringify(acc)]);
        }
        accounts.push({
          username: acc.username,
          remPhoto: Math.max(0, MAX_DAILY - (acc.usedPhoto || 0)),
          remVideo: Math.max(0, MAX_DAILY - (acc.usedVideo || 0)),
          createdAt: acc.createdAt || null
        });
      }

      accounts.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
      return res.status(200).json({ accounts, dailyLimit: MAX_DAILY });
    }

    const cleanUser = (username || '').trim().toLowerCase();
    if (!cleanUser) return res.status(400).json({ error: 'Akun belum login' });

    const accountKey = `uhd:account:${cleanUser}`;
    const existing = await redisCmd(['GET', accountKey]);
    if (!existing.result) {
      return res.status(404).json({ error: 'Akun tidak ditemukan di database' });
    }

    const acc = JSON.parse(existing.result);
    let changed = false;

    if (acc.lastResetDate !== todayWIB) {
      acc.usedPhoto = 0;
      acc.usedVideo = 0;
      acc.lastResetDate = todayWIB;
      changed = true;
    }

    if (action === 'status' || req.method === 'GET') {
      if (changed) await redisCmd(['SET', accountKey, JSON.stringify(acc)]);
      return res.status(200).json({
        username: acc.username,
        dailyLimit: MAX_DAILY,
        remPhoto: Math.max(0, MAX_DAILY - (acc.usedPhoto || 0)),
        remVideo: Math.max(0, MAX_DAILY - (acc.usedVideo || 0))
      });
    }

    if (action === 'consume') {
      const isVideo = type === 'video';
      const usedNow = isVideo ? (acc.usedVideo || 0) : (acc.usedPhoto || 0);

      if (usedNow >= MAX_DAILY) {
        if (changed) await redisCmd(['SET', accountKey, JSON.stringify(acc)]);
        return res.status(403).json({ error: 'Limit harian sudah habis (reset pukul 00:00 WIB)', remaining: 0, dailyLimit: MAX_DAILY });
      }

      if (isVideo) acc.usedVideo = usedNow + 1;
      else acc.usedPhoto = usedNow + 1;

      await redisCmd(['SET', accountKey, JSON.stringify(acc)]);
      return res.status(200).json({
        remaining: Math.max(0, MAX_DAILY - (usedNow + 1)),
        dailyLimit: MAX_DAILY
      });
    }

    if (action === 'reset') {
      acc.usedPhoto = 0;
      acc.usedVideo = 0;
      acc.lastResetDate = todayWIB;
      await redisCmd(['SET', accountKey, JSON.stringify(acc)]);
      return res.status(200).json({ ok: true, username: acc.username, dailyLimit: MAX_DAILY, remPhoto: MAX_DAILY, remVideo: MAX_DAILY });
    }

    if (action === 'delete') {
      await Promise.all([
        redisCmd(['DEL', accountKey]),
        redisCmd(['SREM', 'uhd:accounts_list', cleanUser])
      ]);
      return res.status(200).json({ ok: true });
    }

    return res.status(400).json({ error: 'Action tidak valid' });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}
