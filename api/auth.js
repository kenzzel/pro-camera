import crypto from 'crypto';

function getTodayWIB() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });
}

function getTimeWIB() {
  return new Date().toLocaleTimeString('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit' });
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

  async function pushLog(text) {
    try {
      await redisCmd(['LPUSH', 'uhd:activity_logs', `[${getTimeWIB()} WIB] ${text}`]);
      await redisCmd(['LTRIM', 'uhd:activity_logs', 0, 29]);
    } catch (e) {}
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const { action, username, password, newPassword } = req.body || {};
    const cleanUser = (username || '').trim().toLowerCase().replace(/[^a-z0-9._-]/g, '');
    const cleanPass = (password || '').trim();

    if (cleanUser.length < 3) {
      return res.status(400).json({ error: 'Username minimal 3 karakter (huruf/angka).' });
    }
    if (cleanPass.length < 4) {
      return res.status(400).json({ error: 'Password minimal 4 karakter.' });
    }

    const cfgRes = await redisCmd(['GET', 'uhd:global_config']);
    const cfg = cfgRes.result ? JSON.parse(cfgRes.result) : {};
    const MAX_DAILY = Math.max(1, Math.min(50, Number(cfg.dailyLimit) || 5));

    const passHash = crypto.createHash('sha256').update(cleanPass).digest('hex');
    const accountKey = `uhd:account:${cleanUser}`;
    const existing = await redisCmd(['GET', accountKey]);
    const todayWIB = getTodayWIB();

    if (action === 'register') {
      if (existing.result) {
        return res.status(409).json({ error: 'Username sudah terdaftar. Silakan gunakan menu Masuk.' });
      }
      const newAccount = {
        username: cleanUser,
        passHash,
        usedPhoto: 0,
        usedVideo: 0,
        bonusPhoto: 0,
        bonusVideo: 0,
        blocked: false,
        lastResetDate: todayWIB,
        createdAt: new Date().toISOString()
      };
      await Promise.all([
        redisCmd(['SET', accountKey, JSON.stringify(newAccount)]),
        redisCmd(['SADD', 'uhd:accounts_list', cleanUser]),
        pushLog(`Akun baru terdaftar: @${cleanUser}`)
      ]);
      return res.status(200).json({
        ok: true,
        username: cleanUser,
        dailyLimit: MAX_DAILY,
        remPhoto: MAX_DAILY,
        remVideo: MAX_DAILY
      });
    }

    if (action === 'login') {
      if (!existing.result) {
        return res.status(404).json({ error: 'Akun tidak ditemukan. Silakan Daftar terlebih dahulu.' });
      }
      const acc = JSON.parse(existing.result);
      if (acc.blocked) {
        return res.status(403).json({ error: 'Akun ini telah diblokir oleh Owner.' });
      }
      if (acc.passHash !== passHash) {
        return res.status(401).json({ error: 'Password salah.' });
      }

      if (acc.lastResetDate !== todayWIB) {
        acc.usedPhoto = 0;
        acc.usedVideo = 0;
        acc.bonusPhoto = 0;
        acc.bonusVideo = 0;
        acc.lastResetDate = todayWIB;
      }

      await Promise.all([
        redisCmd(['SET', accountKey, JSON.stringify(acc)]),
        redisCmd(['SADD', 'uhd:accounts_list', acc.username])
      ]);

      const totalPhotoCap = MAX_DAILY + (acc.bonusPhoto || 0);
      const totalVideoCap = MAX_DAILY + (acc.bonusVideo || 0);

      return res.status(200).json({
        ok: true,
        username: acc.username,
        dailyLimit: MAX_DAILY,
        remPhoto: Math.max(0, totalPhotoCap - (acc.usedPhoto || 0)),
        remVideo: Math.max(0, totalVideoCap - (acc.usedVideo || 0))
      });
    }

    if (action === 'change_password') {
      if (!existing.result) {
        return res.status(404).json({ error: 'Akun tidak ditemukan.' });
      }
      const acc = JSON.parse(existing.result);
      if (acc.passHash !== passHash) {
        return res.status(401).json({ error: 'Password lama salah.' });
      }
      const cleanNew = (newPassword || '').trim();
      if (cleanNew.length < 4) {
        return res.status(400).json({ error: 'Password baru minimal 4 karakter.' });
      }
      acc.passHash = crypto.createHash('sha256').update(cleanNew).digest('hex');
      await Promise.all([
        redisCmd(['SET', accountKey, JSON.stringify(acc)]),
        pushLog(`@${cleanUser} mengganti password akun`)
      ]);
      return res.status(200).json({ ok: true });
    }

    return res.status(400).json({ error: 'Action tidak valid' });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}
