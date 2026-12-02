import crypto from 'crypto';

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

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const { action, username, password } = req.body || {};
    const cleanUser = (username || '').trim().toLowerCase().replace(/[^a-z0-9._-]/g, '');
    const cleanPass = (password || '').trim();

    if (cleanUser.length < 3) {
      return res.status(400).json({ error: 'Username minimal 3 karakter (huruf/angka).' });
    }
    if (cleanPass.length < 4) {
      return res.status(400).json({ error: 'Password minimal 4 karakter.' });
    }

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
        lastResetDate: todayWIB,
        createdAt: new Date().toISOString()
      };
      await Promise.all([
        redisCmd(['SET', accountKey, JSON.stringify(newAccount)]),
        redisCmd(['SADD', 'uhd:accounts_list', cleanUser])
      ]);
      return res.status(200).json({
        ok: true,
        username: cleanUser,
        remPhoto: 5,
        remVideo: 5
      });
    }

    if (action === 'login') {
      if (!existing.result) {
        return res.status(404).json({ error: 'Akun tidak ditemukan. Silakan Daftar terlebih dahulu.' });
      }
      const acc = JSON.parse(existing.result);
      if (acc.passHash !== passHash) {
        return res.status(401).json({ error: 'Password salah.' });
      }

      if (acc.lastResetDate !== todayWIB) {
        acc.usedPhoto = 0;
        acc.usedVideo = 0;
        acc.lastResetDate = todayWIB;
      }

      await Promise.all([
        redisCmd(['SET', accountKey, JSON.stringify(acc)]),
        redisCmd(['SADD', 'uhd:accounts_list', acc.username])
      ]);

      return res.status(200).json({
        ok: true,
        username: acc.username,
        remPhoto: Math.max(0, 5 - (acc.usedPhoto || 0)),
        remVideo: Math.max(0, 5 - (acc.usedVideo || 0))
      });
    }

    return res.status(400).json({ error: 'Action tidak valid' });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}
