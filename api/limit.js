function getTodayWIB() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });
}

function getTimeWIB() {
  return new Date().toLocaleTimeString('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit' });
}

const DAILY_CLAIM_PHOTO = 5;
const DAILY_CLAIM_VIDEO = 3;

export default async function handler(req, res) {
  try {
    // Bersihkan URL & Token dari tanda kutip atau spasi tidak sengaja
    const REDIS_URL = (process.env.UPSTASH_REDIS_REST_URL || '').replace(/^["']|["']$/g, '').trim();
    const REDIS_TOKEN = (process.env.UPSTASH_REDIS_REST_TOKEN || '').replace(/^["']|["']$/g, '').trim();

    if (!REDIS_URL || !REDIS_URL.startsWith('https://')) {
      return res.status(500).json({ 
        error: `UPSTASH_REDIS_REST_URL belum terbaca atau format salah: "${REDIS_URL}"` 
      });
    }
    if (!REDIS_TOKEN) {
      return res.status(500).json({ 
        error: 'UPSTASH_REDIS_REST_TOKEN kosong atau belum terbaca oleh Vercel.' 
      });
    }

    const redisCmd = async (commandArray) => {
      const r = await fetch(REDIS_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${REDIS_TOKEN}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(commandArray)
      });
      const text = await r.text();
      try {
        return JSON.parse(text);
      } catch (e) {
        throw new Error(`Upstash Error (${r.status}): ${text.slice(0, 100)}`);
      }
    };

    async function pushLog(text) {
      try {
        await redisCmd(['LPUSH', 'uhd:activity_logs', `[${getTimeWIB()} WIB] ${text}`]);
        await redisCmd(['LTRIM', 'uhd:activity_logs', 0, 29]);
      } catch (e) {}
    }

    function resolveTokenBalances(acc) {
      let changed = false;
      if (typeof acc.photoTokens !== 'number') {
        acc.photoTokens = Math.max(0, 5 - (acc.usedPhoto || 0) + (acc.bonusPhoto || 0));
        changed = true;
      }
      if (typeof acc.videoTokens !== 'number') {
        acc.videoTokens = Math.max(0, 3 - (acc.usedVideo || 0) + (acc.bonusVideo || 0));
        changed = true;
      }
      return changed;
    }

    // Pastikan body ter-parse meskipun header Content-Type berbeda
    let bodyData = req.body || {};
    if (typeof bodyData === 'string') {
      try { bodyData = JSON.parse(bodyData); } catch (e) { bodyData = {}; }
    }

    const payload = req.method === 'GET' ? (req.query || {}) : bodyData;
    const { action, username, email, password, pin, type, code, bonusAmount, maxUses } = payload;
    const todayWIB = getTodayWIB();

    const cfgRes = await redisCmd(['GET', 'uhd:global_config']);
    if (cfgRes.error) {
      return res.status(500).json({ error: `Redis Error: ${cfgRes.error}` });
    }
    const cfg = cfgRes.result ? JSON.parse(cfgRes.result) : {};
    const MAIN_PIN = cfg.mainPin || 'kenzz2026';

    // 1. STATISTIK HARIAN & LOG AKTIVITAS (OWNER)
    if (action === 'stats') {
      const [statsRes, logsRes, vouchersRes] = await Promise.all([
        redisCmd(['GET', `uhd:stats:${todayWIB}`]),
        redisCmd(['LRANGE', 'uhd:activity_logs', 0, 19]),
        redisCmd(['SMEMBERS', 'uhd:vouchers_list'])
      ]);
      const dayStats = statsRes.result ? JSON.parse(statsRes.result) : { photoCount: 0, videoCount: 0 };
      const logs = Array.isArray(logsRes.result) ? logsRes.result : [];
      const voucherCodes = Array.isArray(vouchersRes.result) ? vouchersRes.result : [];

      let vouchers = [];
      if (voucherCodes.length > 0) {
        const vKeys = voucherCodes.map(c => `uhd:voucher:${c}`);
        const vVals = await redisCmd(['MGET', ...vKeys]);
        if (Array.isArray(vVals.result)) {
          vouchers = vVals.result.filter(Boolean).map(v => JSON.parse(v));
        }
      }

      return res.status(200).json({
        todayWIB,
        photoCount: dayStats.photoCount || 0,
        videoCount: dayStats.videoCount || 0,
        logs,
        vouchers
      });
    }

    // 2. BUAT KODE VOUCHER TOKEN (OWNER)
    if (action === 'create_voucher') {
      const cleanCode = (code || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
      const bonus = Math.max(1, Math.min(500, Number(bonusAmount) || 5));
      const limitUses = Math.max(1, Math.min(500, Number(maxUses) || 10));

      if (cleanCode.length < 3) {
        return res.status(400).json({ error: 'Kode voucher minimal 3 karakter.' });
      }
      const voucherObj = {
        code: cleanCode,
        bonus,
        maxUses: limitUses,
        usedBy: []
      };
      await Promise.all([
        redisCmd(['SET', `uhd:voucher:${cleanCode}`, JSON.stringify(voucherObj)]),
        redisCmd(['SADD', 'uhd:vouchers_list', cleanCode]),
        pushLog(`Owner membuat voucher ${cleanCode} (+${bonus} Token)`)
      ]);
      return res.status(200).json({ ok: true, voucher: voucherObj });
    }

    // 3. HAPUS KODE VOUCHER (OWNER)
    if (action === 'delete_voucher') {
      const cleanCode = (code || '').trim().toUpperCase();
      await Promise.all([
        redisCmd(['DEL', `uhd:voucher:${cleanCode}`]),
        redisCmd(['SREM', 'uhd:vouchers_list', cleanCode])
      ]);
      return res.status(200).json({ ok: true });
    }

    // 4. DAFTAR SEMUA AKUN (OWNER)
    if (action === 'list') {
      const membersRes = await redisCmd(['SMEMBERS', 'uhd:accounts_list']);
      const usernames = Array.isArray(membersRes.result) ? membersRes.result : [];

      if (usernames.length === 0) {
        return res.status(200).json({ accounts: [] });
      }

      const keys = usernames.map(u => `uhd:account:${u}`);
      const valuesRes = await redisCmd(['MGET', ...keys]);
      const rawList = Array.isArray(valuesRes.result) ? valuesRes.result : [];

      const accounts = [];
      for (const item of rawList) {
        if (!item) continue;
        const acc = JSON.parse(item);
        const migrated = resolveTokenBalances(acc);
        if (migrated) {
          await redisCmd(['SET', `uhd:account:${acc.username}`, JSON.stringify(acc)]);
        }
        accounts.push({
          username: acc.username,
          photoTokens: acc.photoTokens,
          videoTokens: acc.videoTokens,
          claimedToday: acc.lastClaimDate === todayWIB,
          blocked: !!acc.blocked,
          createdAt: acc.createdAt || null
        });
      }

      accounts.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
      return res.status(200).json({ accounts });
    }

    // 5. TAMBAH BONUS TOKEN KE SEMUA AKUN (OWNER)
    if (action === 'reset_all') {
      const membersRes = await redisCmd(['SMEMBERS', 'uhd:accounts_list']);
      const usernames = Array.isArray(membersRes.result) ? membersRes.result : [];
      if (usernames.length > 0) {
        const keys = usernames.map(u => `uhd:account:${u}`);
        const valuesRes = await redisCmd(['MGET', ...keys]);
        const rawList = Array.isArray(valuesRes.result) ? valuesRes.result : [];
        for (const item of rawList) {
          if (!item) continue;
          const acc = JSON.parse(item);
          resolveTokenBalances(acc);
          acc.photoTokens += DAILY_CLAIM_PHOTO;
          acc.videoTokens += DAILY_CLAIM_VIDEO;
          await redisCmd(['SET', `uhd:account:${acc.username}`, JSON.stringify(acc)]);
        }
      }
      await pushLog(`Owner membagikan +${DAILY_CLAIM_PHOTO} Token Foto & +${DAILY_CLAIM_VIDEO} Token Video ke semua akun`);
      return res.status(200).json({ ok: true });
    }

    // 6. LOGIN / DAFTAR / SINKRONISASI OAUTH
    const cleanUser = (username || '').trim().toLowerCase().replace(/[^a-z0-9_]/g, '');
    if (!cleanUser) return res.status(400).json({ error: 'Username wajib diisi' });
    const accountKey = `uhd:account:${cleanUser}`;

    if (action === 'oauth_sync') {
      const existingOAuth = await redisCmd(['GET', accountKey]);
      if (existingOAuth.result) {
        const acc = JSON.parse(existingOAuth.result);
        if (acc.blocked) {
          return res.status(403).json({ error: 'Akun Anda telah diblokir oleh Owner.', blocked: true });
        }
        resolveTokenBalances(acc);
        if (email && !acc.email) {
          acc.email = String(email).trim().toLowerCase();
          await redisCmd(['SET', accountKey, JSON.stringify(acc)]);
        }
        return res.status(200).json({
          ok: true,
          username: acc.username,
          photoTokens: acc.photoTokens,
          videoTokens: acc.videoTokens
        });
      }

      const newOAuthAcc = {
        username: cleanUser,
        email: email ? String(email).trim().toLowerCase() : '',
        authProvider: 'oauth',
        photoTokens: 0,
        videoTokens: 0,
        lastClaimDate: '',
        blocked: false,
        createdAt: new Date().toISOString()
      };

      await Promise.all([
        redisCmd(['SET', accountKey, JSON.stringify(newOAuthAcc)]),
        redisCmd(['SADD', 'uhd:accounts_list', cleanUser]),
        pushLog(`Akun Google/Email masuk: @${cleanUser}`)
      ]);

      return res.status(200).json({
        ok: true,
        username: cleanUser,
        photoTokens: 0,
        videoTokens: 0
      });
    }

    if (action === 'register') {
      if (!/^[a-z0-9_]{3,20}$/.test(cleanUser)) {
        return res.status(400).json({ error: 'Username harus 3-20 huruf kecil, angka, atau garis bawah.' });
      }
      if (!password || String(password).length < 4) {
        return res.status(400).json({ error: 'Password minimal 4 karakter.' });
      }
      if (String(pin || '').trim() !== MAIN_PIN) {
        return res.status(403).json({ error: 'PIN Akses Studio salah!' });
      }
      const checkExist = await redisCmd(['GET', accountKey]);
      if (checkExist.result) {
        return res.status(409).json({ error: 'Username sudah terdaftar. Silakan masuk akun.' });
      }

      const newAcc = {
        username: cleanUser,
        password: String(password),
        photoTokens: 0,
        videoTokens: 0,
        lastClaimDate: '',
        blocked: false,
        createdAt: new Date().toISOString()
      };

      await Promise.all([
        redisCmd(['SET', accountKey, JSON.stringify(newAcc)]),
        redisCmd(['SADD', 'uhd:accounts_list', cleanUser]),
        pushLog(`Akun baru terdaftar: @${cleanUser}`)
      ]);

      return res.status(200).json({ ok: true, username: cleanUser });
    }

    if (action === 'login') {
      const existing = await redisCmd(['GET', accountKey]);
      if (!existing.result) {
        return res.status(404).json({ error: 'Username belum terdaftar.' });
      }
      const acc = JSON.parse(existing.result);
      if (acc.password && acc.password !== String(password)) {
        return res.status(401).json({ error: 'Password akun salah.' });
      }
      if (acc.blocked) {
        return res.status(403).json({ error: 'Akun Anda telah diblokir oleh Owner.' });
      }
      return res.status(200).json({ ok: true, username: cleanUser });
    }

    const existing = await redisCmd(['GET', accountKey]);
    if (!existing.result) {
      return res.status(404).json({ error: 'Akun tidak ditemukan di database' });
    }

    const acc = JSON.parse(existing.result);
    const migrated = resolveTokenBalances(acc);

    if (action === 'toggle_block') {
      acc.blocked = !acc.blocked;
      await Promise.all([
        redisCmd(['SET', accountKey, JSON.stringify(acc)]),
        pushLog(`Owner ${acc.blocked ? 'memblokir' : 'membuka blokir'} akun @${acc.username}`)
      ]);
      return res.status(200).json({ ok: true, blocked: acc.blocked });
    }

    if (acc.blocked && action !== 'delete' && action !== 'reset') {
      return res.status(403).json({ error: 'Akun Anda telah diblokir oleh Owner.', blocked: true });
    }

    if (action === 'claim_daily') {
      if (acc.lastClaimDate === todayWIB) {
        return res.status(400).json({
          error: 'Token harian hari ini sudah diklaim. Kembali lagi besok pukul 00:00 WIB!',
          canClaimDaily: false,
          photoTokens: acc.photoTokens,
          videoTokens: acc.videoTokens
        });
      }

      acc.photoTokens += DAILY_CLAIM_PHOTO;
      acc.videoTokens += DAILY_CLAIM_VIDEO;
      acc.lastClaimDate = todayWIB;

      await Promise.all([
        redisCmd(['SET', accountKey, JSON.stringify(acc)]),
        pushLog(`@${cleanUser} klaim harian (+${DAILY_CLAIM_PHOTO} Token Foto, +${DAILY_CLAIM_VIDEO} Token Video)`)
      ]);

      return res.status(200).json({
        ok: true,
        addedPhoto: DAILY_CLAIM_PHOTO,
        addedVideo: DAILY_CLAIM_VIDEO,
        photoTokens: acc.photoTokens,
        videoTokens: acc.videoTokens,
        canClaimDaily: false
      });
    }

    if (action === 'redeem' || action === 'redeem_voucher') {
      const cleanCode = (code || '').trim().toUpperCase();
      if (!cleanCode) return res.status(400).json({ error: 'Masukkan kode promo.' });

      const vRaw = await redisCmd(['GET', `uhd:voucher:${cleanCode}`]);
      if (!vRaw.result) return res.status(404).json({ error: 'Kode promo tidak ditemukan atau kedaluwarsa.' });

      const voucher = JSON.parse(vRaw.result);
      voucher.usedBy = Array.isArray(voucher.usedBy) ? voucher.usedBy : [];

      if (voucher.usedBy.includes(cleanUser)) {
        return res.status(400).json({ error: 'Akun Anda sudah pernah menukarkan kode promo ini.' });
      }
      if (voucher.usedBy.length >= (voucher.maxUses || 10)) {
        return res.status(400).json({ error: 'Kuota penukaran kode promo ini sudah habis.' });
      }

      const bonusVal = Number(voucher.bonus) || 5;
      voucher.usedBy.push(cleanUser);
      acc.photoTokens += bonusVal;
      acc.videoTokens += bonusVal;

      await Promise.all([
        redisCmd(['SET', `uhd:voucher:${cleanCode}`, JSON.stringify(voucher)]),
        redisCmd(['SET', accountKey, JSON.stringify(acc)]),
        pushLog(`@${cleanUser} menukar kode promo ${cleanCode} (+${bonusVal} Token)`)
      ]);

      return res.status(200).json({
        ok: true,
        bonus: bonusVal,
        photoTokens: acc.photoTokens,
        videoTokens: acc.videoTokens
      });
    }

    if (action === 'status' || req.method === 'GET') {
      if (migrated) await redisCmd(['SET', accountKey, JSON.stringify(acc)]);
      return res.status(200).json({
        username: acc.username,
        photoTokens: acc.photoTokens,
        videoTokens: acc.videoTokens,
        canClaimDaily: acc.lastClaimDate !== todayWIB,
        dailyClaimPhoto: DAILY_CLAIM_PHOTO,
        dailyClaimVideo: DAILY_CLAIM_VIDEO
      });
    }

    if (action === 'consume') {
      const isVideo = type === 'video';
      const currentBalance = isVideo ? acc.videoTokens : acc.photoTokens;

      if (currentBalance <= 0) {
        if (migrated) await redisCmd(['SET', accountKey, JSON.stringify(acc)]);
        return res.status(403).json({
          error: `Token ${isVideo ? 'HD Video' : 'HD Foto'} habis (0). Klaim token harian di halaman utama!`,
          remaining: 0,
          photoTokens: acc.photoTokens,
          videoTokens: acc.videoTokens
        });
      }

      if (isVideo) acc.videoTokens -= 1;
      else acc.photoTokens -= 1;

      const statsKey = `uhd:stats:${todayWIB}`;
      const statsRaw = await redisCmd(['GET', statsKey]);
      const dayStats = statsRaw.result ? JSON.parse(statsRaw.result) : { photoCount: 0, videoCount: 0 };
      if (isVideo) dayStats.videoCount = (dayStats.videoCount || 0) + 1;
      else dayStats.photoCount = (dayStats.photoCount || 0) + 1;

      await Promise.all([
        redisCmd(['SET', accountKey, JSON.stringify(acc)]),
        redisCmd(['SET', statsKey, JSON.stringify(dayStats)]),
        pushLog(`@${cleanUser} memakai 1 Token ${isVideo ? 'HD Video' : 'HD Foto'}`)
      ]);

      return res.status(200).json({
        remaining: isVideo ? acc.videoTokens : acc.photoTokens,
        photoTokens: acc.photoTokens,
        videoTokens: acc.videoTokens
      });
    }

    if (action === 'reset') {
      acc.photoTokens += DAILY_CLAIM_PHOTO;
      acc.videoTokens += DAILY_CLAIM_VIDEO;
      await Promise.all([
        redisCmd(['SET', accountKey, JSON.stringify(acc)]),
        pushLog(`Owner menambahkan +${DAILY_CLAIM_PHOTO} Token Foto & +${DAILY_CLAIM_VIDEO} Token Video ke @${acc.username}`)
      ]);
      return res.status(200).json({
        ok: true,
        username: acc.username,
        photoTokens: acc.photoTokens,
        videoTokens: acc.videoTokens
      });
    }

    if (action === 'delete') {
      await Promise.all([
        redisCmd(['DEL', accountKey]),
        redisCmd(['SREM', 'uhd:accounts_list', cleanUser]),
        pushLog(`Owner menghapus akun @${cleanUser}`)
      ]);
      return res.status(200).json({ ok: true });
    }

    return res.status(400).json({ error: 'Action tidak valid' });
  } catch (err) {
    return res.status(500).json({ error: `Server Exception: ${err.message}` });
  }
}
