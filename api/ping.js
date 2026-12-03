// api/ping.js
export default async function handler(req, res) {
  const globalStart = Date.now();
  const proto = req.headers['x-forwarded-proto'] || 'https';
  const host = req.headers.host || 'localhost:3000';
  const baseUrl = `${proto}://${host}`;

  const SUPABASE_URL = (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim().replace(/\/$/, '');
  const SUPABASE_KEY = (
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    ''
  ).trim();

  const UPSTASH_URL = (process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || '').trim().replace(/\/$/, '');
  const UPSTASH_TOKEN = (process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || '').trim();

  const KENZZSTORE_URL = (process.env.KENZZSTORE_URL || 'https://kenzzstore.web.id').trim();
  const WHATSAPP_CHANNEL_URL = (process.env.WHATSAPP_CHANNEL_URL || 'https://whatsapp.com/channel/0029VbBgwqRF6smwQktSGi1i').trim();

  function buildSupabaseHeaders(key) {
    const h = {
      apikey: key,
      'Content-Type': 'application/json'
    };
    if (key.startsWith('eyJ')) {
      h.Authorization = `Bearer ${key}`;
    }
    return h;
  }

  async function measure(fn) {
    const t0 = Date.now();
    try {
      const result = await fn();
      return { ...result, latencyMs: Date.now() - t0 };
    } catch (err) {
      return {
        ok: false,
        status: 'offline',
        detail: err.message || 'Timeout / Error',
        latencyMs: Date.now() - t0
      };
    }
  }

  // 1. Cek Supabase (Database + Storage)
  const checkSupabase = measure(async () => {
    if (!SUPABASE_URL || !SUPABASE_KEY) {
      return { ok: false, status: 'unconfigured', detail: 'SUPABASE_URL / KEY belum diisi di Vercel' };
    }
    const headers = buildSupabaseHeaders(SUPABASE_KEY);
    const [dbRes, stRes] = await Promise.all([
      fetch(`${SUPABASE_URL}/rest/v1/hd_history?select=id&limit=1`, { headers }),
      fetch(`${SUPABASE_URL}/storage/v1/bucket/hd-media`, { headers })
    ]);

    if (!dbRes.ok) {
      let errMsg = `DB HTTP ${dbRes.status}`;
      try {
        const errBody = await dbRes.json();
        if (errBody && errBody.message) errMsg = `HTTP ${dbRes.status}: ${errBody.message}`;
      } catch (e) {}
      return { ok: false, status: 'error', detail: errMsg };
    }

    const bucketNote = stRes.ok ? 'DB & Storage Aktif' : `DB Aktif (Storage HTTP ${stRes.status})`;
    return { ok: true, status: 'online', detail: bucketNote };
  });

  // 2. Cek Upstash Redis (Uptas)
  const checkUpstash = measure(async () => {
    if (!UPSTASH_URL || !UPSTASH_TOKEN) {
      return { ok: false, status: 'unconfigured', detail: 'UPSTASH_REDIS_REST_URL / TOKEN belum diisi' };
    }
    const uRes = await fetch(`${UPSTASH_URL}/ping`, {
      headers: { Authorization: `Bearer ${UPSTASH_TOKEN}` }
    });
    if (!uRes.ok) {
      return { ok: false, status: 'error', detail: `Upstash HTTP ${uRes.status}` };
    }
    const uJson = await uRes.json().catch(() => ({}));
    return { ok: true, status: 'online', detail: uJson.result === 'PONG' ? 'PONG (Connected)' : 'Connected' };
  });

  // 3. Cek AI API Key
  const checkApiKey = measure(async () => {
    let activeKey = process.env.AI_API_KEY || process.env.OPENAI_API_KEY || 'ht-sUTeg9S_d-OFnrWOBpthlv4TsrpIXAON9p2Sx_olfno';
    try {
      const cfgRes = await fetch(`${baseUrl}/api/config`);
      if (cfgRes.ok) {
        const cfg = await cfgRes.json();
        if (cfg.apiKey) activeKey = cfg.apiKey;
      }
    } catch (e) {}

    if (!activeKey) {
      return { ok: false, status: 'unconfigured', detail: 'API Key kosong' };
    }
    if (activeKey.startsWith('Ht-')) activeKey = 'ht-' + activeKey.slice(3);

    const chatRes = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        apiKey: activeKey,
        payload: {
          model: 'blenger/deepseek-v4.1-flash',
          messages: [{ role: 'user', content: 'ping' }],
          max_tokens: 3
        }
      })
    });
    if (!chatRes.ok) {
      return { ok: false, status: 'error', detail: `API Key ditolak / HTTP ${chatRes.status}` };
    }
    const masked = `${activeKey.slice(0, 6)}...${activeKey.slice(-4)}`;
    return { ok: true, status: 'online', detail: `Valid (${masked})` };
  });

  // 4. Cek KenzzStore (kenzzstore.web.id)
  const checkKenzzStore = measure(async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    try {
      const kRes = await fetch(KENZZSTORE_URL, {
        method: 'GET',
        redirect: 'follow',
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; StudioPingBot/1.0)' },
        signal: controller.signal
      });
      if (kRes.status >= 500) {
        return { ok: false, status: 'error', url: KENZZSTORE_URL, detail: `HTTP ${kRes.status}` };
      }
      return {
        ok: true,
        status: 'online',
        url: KENZZSTORE_URL,
        detail: `kenzzstore.web.id (HTTP ${kRes.status})`
      };
    } finally {
      clearTimeout(timer);
    }
  });

  // 5. Cek Channel WhatsApp
  const checkWhatsappChannel = measure(async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    try {
      const waRes = await fetch(WHATSAPP_CHANNEL_URL, {
        method: 'GET',
        redirect: 'follow',
        headers: {
          'User-Agent': 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36'
        },
        signal: controller.signal
      });
      if (waRes.status >= 500) {
        return { ok: false, status: 'error', url: WHATSAPP_CHANNEL_URL, detail: `HTTP ${waRes.status}` };
      }
      return {
        ok: true,
        status: 'online',
        url: WHATSAPP_CHANNEL_URL,
        detail: `Channel Aktif (HTTP ${waRes.status})`
      };
    } finally {
      clearTimeout(timer);
    }
  });

  // 6. Cek Semua Halaman & Endpoint Internal
  const pageTargets = [
    { name: 'Menu Utama (index.html)', path: '/index.html' },
    { name: 'HD Foto 4K (hd.html)', path: '/hd.html' },
    { name: 'HD Video 4K (video.html)', path: '/video.html' },
    { name: 'Potret AI (potret.html)', path: '/potret.html' },
    { name: 'Panel Owner (owner.html)', path: '/owner.html' },
    { name: 'API Config (/api/config)', path: '/api/config' },
    { name: 'API Limit (/api/limit)', path: '/api/limit?username=ping_check' },
    { name: 'API History (/api/history)', path: '/api/history?username=ping_check' }
  ];

  const checkPages = Promise.all(
    pageTargets.map(async (item) => {
      const resMeasure = await measure(async () => {
        const pRes = await fetch(`${baseUrl}${item.path}`, { method: 'GET' });
        const isApiCheck = item.path.startsWith('/api/');
        const alive = pRes.ok || (isApiCheck && (pRes.status === 400 || pRes.status === 404));
        return {
          ok: alive,
          status: alive ? 'online' : 'error',
          detail: `HTTP ${pRes.status}`
        };
      });
      return { name: item.name, path: item.path, ...resMeasure };
    })
  );

  const [supabase, upstash, apikey, kenzzstore, whatsapp, pages] = await Promise.all([
    checkSupabase,
    checkUpstash,
    checkApiKey,
    checkKenzzStore,
    checkWhatsappChannel,
    checkPages
  ]);

  const allCoreOk = supabase.ok && apikey.ok && kenzzstore.ok && whatsapp.ok;
  return res.status(200).json({
    ok: allCoreOk,
    status: allCoreOk ? 'online' : 'degraded',
    totalLatencyMs: Date.now() - globalStart,
    timestamp: new Date().toISOString(),
    services: {
      supabase,
      upstash,
      apikey,
      kenzzstore,
      whatsapp
    },
    pages
  });
}
