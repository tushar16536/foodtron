import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, 'public');

// Zero-dependency .env loader
function loadEnvFile(envPath) {
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) {
      process.env[key] = val;
    }
  }
}

loadEnvFile(path.join(__dirname, '.env'));

const SUPABASE_URL = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const SUPABASE_KEY = process.env.SUPABASE_PUBLISHABLE_KEY || '';
const SUPABASE_BUCKET = process.env.SUPABASE_BUCKET || 'food-photos';
const PORT = Number(process.env.PORT) || 3000;

if (!SUPABASE_URL || !SUPABASE_KEY) {
  console.error('\n  Missing SUPABASE_URL or SUPABASE_PUBLISHABLE_KEY in d:\\foodtron\\.env\n');
  process.exit(1);
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
};

const SAMPLE_IMAGE_NAMES = new Set([
  'meal-langar.jpg',
  'meal-packed-boxes.jpg',
  'meal-breakfast.jpg',
  'meal-khichdi.jpg',
]);

const FALLBACK_PLACES = [
  { shortName: 'New Delhi', displayName: 'New Delhi, Delhi, India', city: 'New Delhi', lat: 28.6139, lng: 77.209 },
  { shortName: 'Connaught Place', displayName: 'Connaught Place, New Delhi, India', city: 'New Delhi', lat: 28.6315, lng: 77.2167 },
  { shortName: 'India Gate', displayName: 'India Gate, New Delhi, India', city: 'New Delhi', lat: 28.6129, lng: 77.2295 },
  { shortName: 'Karol Bagh', displayName: 'Karol Bagh, New Delhi, India', city: 'New Delhi', lat: 28.6519, lng: 77.1909 },
  { shortName: 'AIIMS Delhi', displayName: 'AIIMS, Ansari Nagar, New Delhi, India', city: 'New Delhi', lat: 28.5672, lng: 77.21 },
  { shortName: 'Mumbai', displayName: 'Mumbai, Maharashtra, India', city: 'Mumbai', lat: 19.076, lng: 72.8777 },
  { shortName: 'Bengaluru', displayName: 'Bengaluru, Karnataka, India', city: 'Bengaluru', lat: 12.9716, lng: 77.5946 },
  { shortName: 'Hyderabad', displayName: 'Hyderabad, Telangana, India', city: 'Hyderabad', lat: 17.385, lng: 78.4867 },
  { shortName: 'Chennai', displayName: 'Chennai, Tamil Nadu, India', city: 'Chennai', lat: 13.0827, lng: 80.2707 },
  { shortName: 'Kolkata', displayName: 'Kolkata, West Bengal, India', city: 'Kolkata', lat: 22.5726, lng: 88.3639 },
  { shortName: 'Pune', displayName: 'Pune, Maharashtra, India', city: 'Pune', lat: 18.5204, lng: 73.8567 },
  { shortName: 'London', displayName: 'London, United Kingdom', city: 'London', lat: 51.5072, lng: -0.1276 },
  { shortName: 'New York', displayName: 'New York, NY, United States', city: 'New York', lat: 40.7128, lng: -74.006 },
];

// ---------- Supabase REST / Storage / Auth Helpers ----------
function sbHeaders(token = null, extra = {}) {
  const headers = {
    apikey: SUPABASE_KEY,
    ...extra,
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

function getBearerToken(req) {
  const auth = req.headers.authorization || '';
  if (!auth.toLowerCase().startsWith('bearer ')) return null;
  const tok = auth.slice(7).trim();
  return tok || null;
}

async function fetchAuthUser(token) {
  if (!token) return null;
  const res = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    headers: sbHeaders(token),
  });
  if (!res.ok) return null;
  const user = await res.json();
  const isVerifier = user?.app_metadata?.role === 'verifier';
  return { user, isVerifier };
}

function isCurrentlyOpen(startTime, endTime) {
  if (!startTime || !endTime) return false;
  const now = new Date();
  const minutesNow = now.getHours() * 60 + now.getMinutes();
  const [sh, sm] = String(startTime).split(':').map(Number);
  const [eh, em] = String(endTime).split(':').map(Number);
  if ([sh, sm, eh, em].some((n) => Number.isNaN(n))) return false;
  const startMin = sh * 60 + sm;
  const endMin = eh * 60 + em;
  if (endMin >= startMin) {
    return minutesNow >= startMin && minutesNow <= endMin;
  }
  return minutesNow >= startMin || minutesNow <= endMin;
}

function trimTime(t) {
  return t ? String(t).slice(0, 5) : '';
}

function mapDbRowToApi(row) {
  const startTime = trimTime(row.start_time);
  const endTime = trimTime(row.end_time);
  const hasVerification = Boolean(row.verified_at || row.verified_by);
  return {
    id: row.id,
    title: row.title,
    foodTypes: row.food_types || [],
    foodDescription: row.food_description || '',
    whyServing: row.why_serving || '',
    scheduleType: row.schedule_type || 'Today Only',
    serveDate: row.serve_date || '',
    startTime,
    endTime,
    approxMeals: row.approx_meals ?? null,
    servedBy: row.served_by || '',
    organizerType: row.organizer_type || 'Individual / Family',
    contactPhone: row.contact_phone || '',
    address: row.address || '',
    city: row.city || '',
    lat: Number(row.lat),
    lng: Number(row.lng),
    photos: row.photos || [],
    safetyPledge: Boolean(row.safety_pledge),
    status: row.status || 'pending',
    verification: hasVerification
      ? {
          verifiedBy: row.verified_by || 'Foodtron Verifier',
          verifiedAt: row.verified_at,
          note: row.verification_note || '',
          checks: row.verification_checks || null,
        }
      : null,
    createdAt: row.created_at,
    isSample: Boolean(row.is_sample),
    distanceKm:
      row.distance_km !== undefined && row.distance_km !== null
        ? Number(Number(row.distance_km).toFixed(2))
        : null,
    isOpenNow: isCurrentlyOpen(startTime, endTime),
  };
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readRawBody(req, maxBytes = 40 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        req.destroy();
        reject(new Error('Upload too large (max 40 MB total).'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function parseMultipart(buffer, contentType) {
  const boundaryMatch = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentType || '');
  if (!boundaryMatch) {
    throw new Error('Invalid multipart form-data header.');
  }
  const boundary = boundaryMatch[1] || boundaryMatch[2];
  const boundaryBuf = Buffer.from(`--${boundary}`);
  const headerEndSep = Buffer.from('\r\n\r\n');

  const fields = {};
  const files = [];

  let cursor = buffer.indexOf(boundaryBuf);
  while (cursor !== -1) {
    const partStart = cursor + boundaryBuf.length;
    if (buffer[partStart] === 0x2d && buffer[partStart + 1] === 0x2d) break;
    const nextBoundary = buffer.indexOf(boundaryBuf, partStart);
    if (nextBoundary === -1) break;

    let part = buffer.subarray(partStart, nextBoundary);
    if (part[0] === 0x0d && part[1] === 0x0a) part = part.subarray(2);
    if (part.length >= 2 && part[part.length - 2] === 0x0d && part[part.length - 1] === 0x0a) {
      part = part.subarray(0, part.length - 2);
    }

    const sepIdx = part.indexOf(headerEndSep);
    if (sepIdx !== -1) {
      const headerStr = part.subarray(0, sepIdx).toString('utf8');
      const content = part.subarray(sepIdx + 4);
      const nameMatch = /name="([^"]+)"/i.exec(headerStr);
      const filenameMatch = /filename="([^"]*)"/i.exec(headerStr);
      const ctMatch = /Content-Type:\s*([^\r\n]+)/i.exec(headerStr);

      if (nameMatch) {
        const fieldName = nameMatch[1];
        if (filenameMatch && filenameMatch[1]) {
          files.push({
            fieldName,
            originalName: filenameMatch[1],
            mimeType: (ctMatch ? ctMatch[1].trim() : 'application/octet-stream').toLowerCase(),
            data: content,
          });
        } else {
          fields[fieldName] = content.toString('utf8');
        }
      }
    }

    cursor = nextBoundary;
  }

  return { fields, files };
}

function serveStaticFile(res, baseDir, relPath) {
  const safePath = path.normalize(relPath).replace(/^(\.\.(\/|\\|$))+/, '');
  const fullPath = path.join(baseDir, safePath);
  if (!fullPath.startsWith(baseDir)) {
    sendJson(res, 403, { error: 'Forbidden' });
    return true;
  }
  if (!fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
    return false;
  }
  const ext = path.extname(fullPath).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
  fs.createReadStream(fullPath).pipe(res);
  return true;
}

const server = http.createServer(async (req, res) => {
  const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const pathname = decodeURIComponent(reqUrl.pathname);
  const method = (req.method || 'GET').toUpperCase();

  try {
    // 1. Public health & backend status
    if (method === 'GET' && pathname === '/api/config') {
      sendJson(res, 200, {
        backend: 'supabase',
        connected: true,
        region: 'ap-south-1',
        bucket: SUPABASE_BUCKET,
      });
      return;
    }

    // 2. Auth: Verifier Sign-In (Supabase Auth email/password)
    if (method === 'POST' && pathname === '/api/auth/login') {
      const raw = await readRawBody(req, 64 * 1024);
      const { email, password } = JSON.parse(raw.toString('utf8') || '{}');
      if (!email || !password) {
        sendJson(res, 400, { error: 'Please enter both email and password.' });
        return;
      }

      const authRes = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
        method: 'POST',
        headers: sbHeaders(null, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({ email: String(email).trim(), password: String(password) }),
      });

      const authData = await authRes.json().catch(() => ({}));
      if (!authRes.ok) {
        sendJson(res, 401, {
          error: authData.msg || authData.error_description || 'Invalid email or password.',
        });
        return;
      }

      const isVerifier = authData.user?.app_metadata?.role === 'verifier';
      if (!isVerifier) {
        sendJson(res, 403, {
          error:
            'This account does not have verifier access. Ask an admin to set app_metadata.role = "verifier" in Supabase Auth.',
        });
        return;
      }

      sendJson(res, 200, {
        accessToken: authData.access_token,
        refreshToken: authData.refresh_token,
        expiresAt: authData.expires_at,
        user: {
          id: authData.user.id,
          email: authData.user.email,
          role: 'verifier',
        },
      });
      return;
    }

    // 3. Auth: Refresh session
    if (method === 'POST' && pathname === '/api/auth/refresh') {
      const raw = await readRawBody(req, 64 * 1024);
      const { refreshToken } = JSON.parse(raw.toString('utf8') || '{}');
      if (!refreshToken) {
        sendJson(res, 400, { error: 'Missing refresh token.' });
        return;
      }
      const authRes = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`, {
        method: 'POST',
        headers: sbHeaders(null, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({ refresh_token: refreshToken }),
      });
      const authData = await authRes.json().catch(() => ({}));
      if (!authRes.ok || authData.user?.app_metadata?.role !== 'verifier') {
        sendJson(res, 401, { error: 'Session expired. Please sign in again.' });
        return;
      }
      sendJson(res, 200, {
        accessToken: authData.access_token,
        refreshToken: authData.refresh_token,
        expiresAt: authData.expires_at,
        user: { id: authData.user.id, email: authData.user.email, role: 'verifier' },
      });
      return;
    }

    // 4. Auth: Check current session
    if (method === 'GET' && pathname === '/api/auth/me') {
      const token = getBearerToken(req);
      const info = await fetchAuthUser(token);
      if (!info || !info.isVerifier) {
        sendJson(res, 401, { authenticated: false });
        return;
      }
      sendJson(res, 200, {
        authenticated: true,
        user: { id: info.user.id, email: info.user.email, role: 'verifier' },
      });
      return;
    }

    // 5. Auth: Logout
    if (method === 'POST' && pathname === '/api/auth/logout') {
      const token = getBearerToken(req);
      if (token) {
        await fetch(`${SUPABASE_URL}/auth/v1/logout`, {
          method: 'POST',
          headers: sbHeaders(token),
        }).catch(() => {});
      }
      sendJson(res, 200, { ok: true });
      return;
    }

    // 6. GET /api/stats (public counts via RLS-safe RPC; pending/rejected only for signed-in verifiers)
    if (method === 'GET' && pathname === '/api/stats') {
      const token = getBearerToken(req);
      const pubRes = await fetch(`${SUPABASE_URL}/rest/v1/rpc/get_public_foodtron_stats`, {
        method: 'POST',
        headers: sbHeaders(null, { 'Content-Type': 'application/json' }),
        body: '{}',
      });
      const pubRows = pubRes.ok ? await pubRes.json() : [];
      const stats = {
        verifiedCount: Number(pubRows?.[0]?.verified_count || 0),
        totalMealsEstimated: Number(pubRows?.[0]?.total_meals_estimated || 0),
        pendingCount: 0,
        rejectedCount: 0,
      };

      if (token) {
        const info = await fetchAuthUser(token);
        if (info?.isVerifier) {
          const allRes = await fetch(
            `${SUPABASE_URL}/rest/v1/food_listings?select=status`,
            { headers: sbHeaders(token) }
          );
          if (allRes.ok) {
            const rows = await allRes.json();
            stats.pendingCount = rows.filter((r) => r.status === 'pending').length;
            stats.rejectedCount = rows.filter((r) => r.status === 'rejected').length;
          }
        }
      }

      sendJson(res, 200, stats);
      return;
    }

    // 7. GET /api/listings (PostGIS 20km radius search for public; full queue for signed-in verifiers)
    if (method === 'GET' && pathname === '/api/listings') {
      const status = reqUrl.searchParams.get('status') || 'verified';
      const latStr = reqUrl.searchParams.get('lat');
      const lngStr = reqUrl.searchParams.get('lng');
      const radiusStr = reqUrl.searchParams.get('radiusKm') || '20';
      const foodType = reqUrl.searchParams.get('foodType') || '';
      const openNow = reqUrl.searchParams.get('openNow') === 'true';
      const search = (reqUrl.searchParams.get('search') || '').trim().toLowerCase();

      const hasCoords =
        latStr !== null &&
        lngStr !== null &&
        latStr !== '' &&
        lngStr !== '' &&
        !Number.isNaN(Number(latStr)) &&
        !Number.isNaN(Number(lngStr));

      if (status === 'verified' && hasCoords) {
        const radius = Math.max(1, Math.min(200, Number(radiusStr) || 20));
        const rpcRes = await fetch(`${SUPABASE_URL}/rest/v1/rpc/nearby_food_listings`, {
          method: 'POST',
          headers: sbHeaders(null, { 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            user_lat: Number(latStr),
            user_lng: Number(lngStr),
            radius_km: radius,
            food_type_filter: foodType && foodType !== 'All' ? foodType : null,
          }),
        });
        if (!rpcRes.ok) {
          const errText = await rpcRes.text();
          sendJson(res, 502, { error: `Database search error: ${errText}` });
          return;
        }
        const rows = await rpcRes.json();
        let items = (rows || []).map(mapDbRowToApi);
        if (openNow) items = items.filter((i) => i.isOpenNow);
        if (search) {
          items = items.filter(
            (i) =>
              i.title.toLowerCase().includes(search) ||
              i.address.toLowerCase().includes(search) ||
              i.servedBy.toLowerCase().includes(search) ||
              i.whyServing.toLowerCase().includes(search)
          );
        }
        sendJson(res, 200, { count: items.length, radiusKm: radius, items });
        return;
      }

      // Non-public status views strictly require verifier JWT (enforced here AND by Postgres RLS)
      let token = null;
      if (status !== 'verified') {
        token = getBearerToken(req);
        const info = await fetchAuthUser(token);
        if (!info?.isVerifier) {
          sendJson(res, 401, { error: 'Verifier sign-in required to view pending or rejected submissions.' });
          return;
        }
      }

      const qs = new URLSearchParams({
        select:
          'id,title,food_types,food_description,why_serving,schedule_type,serve_date,start_time,end_time,approx_meals,served_by,organizer_type,contact_phone,address,city,lat,lng,photos,safety_pledge,status,verified_by,verified_at,verification_note,verification_checks,is_sample,created_at',
        order: 'created_at.desc',
      });
      if (status !== 'all') {
        qs.set('status', `eq.${status}`);
      }

      const dbRes = await fetch(`${SUPABASE_URL}/rest/v1/food_listings?${qs.toString()}`, {
        headers: sbHeaders(token),
      });
      if (!dbRes.ok) {
        const errText = await dbRes.text();
        sendJson(res, 502, { error: `Database error: ${errText}` });
        return;
      }
      const rows = await dbRes.json();
      let items = (rows || []).map(mapDbRowToApi);
      if (foodType && foodType !== 'All') {
        items = items.filter((i) => i.foodTypes.includes(foodType));
      }
      if (openNow) items = items.filter((i) => i.isOpenNow);
      sendJson(res, 200, { count: items.length, radiusKm: null, items });
      return;
    }

    // 8. GET /api/listings/:id
    const detailMatch = /^\/api\/listings\/([^/]+)$/.exec(pathname);
    if (method === 'GET' && detailMatch) {
      const id = detailMatch[1];
      const token = getBearerToken(req);
      const qs = new URLSearchParams({
        select:
          'id,title,food_types,food_description,why_serving,schedule_type,serve_date,start_time,end_time,approx_meals,served_by,organizer_type,contact_phone,address,city,lat,lng,photos,safety_pledge,status,verified_by,verified_at,verification_note,verification_checks,is_sample,created_at',
        id: `eq.${id}`,
        limit: '1',
      });
      const dbRes = await fetch(`${SUPABASE_URL}/rest/v1/food_listings?${qs.toString()}`, {
        headers: sbHeaders(token),
      });
      if (!dbRes.ok) {
        sendJson(res, 502, { error: 'Could not load food drive.' });
        return;
      }
      const rows = await dbRes.json();
      if (!rows?.length) {
        sendJson(res, 404, { error: 'Food drive not found.' });
        return;
      }
      sendJson(res, 200, mapDbRowToApi(rows[0]));
      return;
    }

    // 9. POST /api/listings (uploads real photos to Supabase Storage + inserts pending row into Postgres)
    if (method === 'POST' && pathname === '/api/listings') {
      const raw = await readRawBody(req);
      const { fields, files } = parseMultipart(raw, req.headers['content-type']);

      const validImages = files.filter((f) => f.mimeType.startsWith('image/') && f.data.length > 0);
      if (validImages.length === 0) {
        sendJson(res, 400, {
          error: 'Please upload at least one clear photo of the food you are serving for verification.',
        });
        return;
      }
      if (validImages.length > 5) {
        sendJson(res, 400, { error: 'You can upload up to 5 food photos.' });
        return;
      }
      for (const img of validImages) {
        if (img.data.length > 8 * 1024 * 1024) {
          sendJson(res, 400, { error: `Photo "${img.originalName}" exceeds the 8 MB limit.` });
          return;
        }
      }

      let parsedFoodTypes = [];
      try {
        parsedFoodTypes = JSON.parse(fields.foodTypes || '[]');
      } catch {
        parsedFoodTypes = String(fields.foodTypes || '')
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
      }

      const numLat = Number(fields.lat);
      const numLng = Number(fields.lng);

      if (!parsedFoodTypes.length) {
        sendJson(res, 400, { error: 'Please select at least one type of food.' });
        return;
      }
      if (!fields.whyServing || fields.whyServing.trim().length < 10) {
        sendJson(res, 400, { error: 'Please explain why you are serving (at least 10 characters).' });
        return;
      }
      if (!fields.servedBy || fields.servedBy.trim().length < 2) {
        sendJson(res, 400, { error: 'Please enter who is serving the food.' });
        return;
      }
      if (!fields.startTime || !fields.endTime) {
        sendJson(res, 400, { error: 'Please enter both start and end serving timings.' });
        return;
      }
      if (!fields.address || Number.isNaN(numLat) || Number.isNaN(numLng)) {
        sendJson(res, 400, { error: 'Please pin your real location on the map.' });
        return;
      }
      if (String(fields.safetyPledge) !== 'true') {
        sendJson(res, 400, { error: 'Please confirm the hygiene and free-service pledge.' });
        return;
      }

      // Upload each photo directly to Supabase Storage (submissions/ folder)
      const photoUrls = [];
      for (const img of validImages) {
        const ext = path.extname(img.originalName || '.jpg').toLowerCase();
        const safeExt = ['.jpg', '.jpeg', '.png', '.webp', '.gif'].includes(ext) ? ext : '.jpg';
        const objectPath = `submissions/${Date.now()}-${crypto.randomBytes(6).toString('hex')}${safeExt}`;
        const upRes = await fetch(
          `${SUPABASE_URL}/storage/v1/object/${SUPABASE_BUCKET}/${objectPath}`,
          {
            method: 'POST',
            headers: sbHeaders(null, {
              'Content-Type': img.mimeType || 'image/jpeg',
              'x-upsert': 'false',
            }),
            body: img.data,
          }
        );
        if (!upRes.ok) {
          const errText = await upRes.text();
          sendJson(res, 502, { error: `Photo upload to Supabase Storage failed: ${errText}` });
          return;
        }
        photoUrls.push(`${SUPABASE_URL}/storage/v1/object/public/${SUPABASE_BUCKET}/${objectPath}`);
      }

      const id = `ft-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;
      const generatedTitle =
        fields.title && fields.title.trim()
          ? fields.title.trim()
          : `Free ${parsedFoodTypes.slice(0, 2).join(' & ')} — ${fields.servedBy.trim()}`;

      const insertPayload = {
        id,
        title: generatedTitle,
        food_types: parsedFoodTypes,
        food_description: String(fields.foodDescription || '').trim(),
        why_serving: String(fields.whyServing).trim(),
        schedule_type: String(fields.scheduleType || 'Today Only').trim(),
        serve_date: String(fields.serveDate || new Date().toISOString().slice(0, 10)).trim(),
        start_time: String(fields.startTime).trim(),
        end_time: String(fields.endTime).trim(),
        approx_meals: fields.approxMeals ? Math.max(1, Number(fields.approxMeals) || 0) : null,
        served_by: String(fields.servedBy).trim(),
        organizer_type: String(fields.organizerType || 'Individual / Family').trim(),
        contact_phone: String(fields.contactPhone || '').trim(),
        address: String(fields.address).trim(),
        city: String(fields.city || '').trim(),
        lat: Number(numLat.toFixed(6)),
        lng: Number(numLng.toFixed(6)),
        photos: photoUrls,
        safety_pledge: true,
        status: 'pending',
        is_sample: false,
      };

      // Use Prefer: return=minimal because anon cannot SELECT pending rows under RLS!
      const insRes = await fetch(`${SUPABASE_URL}/rest/v1/food_listings`, {
        method: 'POST',
        headers: sbHeaders(null, {
          'Content-Type': 'application/json',
          Prefer: 'return=minimal',
        }),
        body: JSON.stringify(insertPayload),
      });

      if (!insRes.ok) {
        const errText = await insRes.text();
        sendJson(res, 400, { error: `Could not save submission: ${errText}` });
        return;
      }

      sendJson(res, 201, mapDbRowToApi({ ...insertPayload, created_at: new Date().toISOString() }));
      return;
    }

    // 10. PATCH /api/listings/:id/verify (Verifier-only, enforced by Supabase Auth JWT + RLS!)
    const verifyMatch = /^\/api\/listings\/([^/]+)\/verify$/.exec(pathname);
    if (method === 'PATCH' && verifyMatch) {
      const token = getBearerToken(req);
      const info = await fetchAuthUser(token);
      if (!info?.isVerifier) {
        sendJson(res, 401, { error: 'Verifier sign-in required to approve or reject submissions.' });
        return;
      }

      const id = verifyMatch[1];
      const raw = await readRawBody(req, 1024 * 1024);
      const body = JSON.parse(raw.toString('utf8') || '{}');
      const validActions = { approve: 'verified', reject: 'rejected', pending: 'pending' };

      if (!validActions[body.action]) {
        sendJson(res, 400, { error: 'Invalid verification action.' });
        return;
      }

      const nextStatus = validActions[body.action];
      const actorName = String(body.verifiedBy || info.user.email || 'Foodtron Verifier').trim();
      const note = String(body.note || '').trim();
      const checks =
        body.checks || {
          photosAuthentic: nextStatus === 'verified',
          locationValid: nextStatus === 'verified',
          timingsClear: nextStatus === 'verified',
          hygienePledge: nextStatus === 'verified',
        };

      const patchPayload =
        nextStatus === 'pending'
          ? {
              status: 'pending',
              verified_by: null,
              verified_by_uid: null,
              verified_at: null,
              verification_note: '',
              verification_checks: null,
            }
          : {
              status: nextStatus,
              verified_by: actorName,
              verified_by_uid: info.user.id,
              verified_at: new Date().toISOString(),
              verification_note: note,
              verification_checks: checks,
            };

      const patchRes = await fetch(
        `${SUPABASE_URL}/rest/v1/food_listings?id=eq.${encodeURIComponent(id)}`,
        {
          method: 'PATCH',
          headers: sbHeaders(token, {
            'Content-Type': 'application/json',
            Prefer: 'return=representation',
          }),
          body: JSON.stringify(patchPayload),
        }
      );

      if (!patchRes.ok) {
        const errText = await patchRes.text();
        sendJson(res, 400, { error: `Verification update failed: ${errText}` });
        return;
      }

      const updatedRows = await patchRes.json();
      if (!updatedRows?.length) {
        sendJson(res, 404, { error: 'Listing not found or permission denied.' });
        return;
      }

      // Write audit record to verification_logs
      await fetch(`${SUPABASE_URL}/rest/v1/verification_logs`, {
        method: 'POST',
        headers: sbHeaders(token, {
          'Content-Type': 'application/json',
          Prefer: 'return=minimal',
        }),
        body: JSON.stringify({
          listing_id: id,
          action: body.action,
          actor_uid: info.user.id,
          actor_email: info.user.email || '',
          actor_name: actorName,
          note,
          checks,
        }),
      }).catch(() => {});

      sendJson(res, 200, mapDbRowToApi(updatedRows[0]));
      return;
    }

    // 11. DELETE /api/listings/:id (Verifier-only, removes row + uploaded Storage photos)
    if (method === 'DELETE' && detailMatch) {
      const token = getBearerToken(req);
      const info = await fetchAuthUser(token);
      if (!info?.isVerifier) {
        sendJson(res, 401, { error: 'Verifier sign-in required to delete submissions.' });
        return;
      }

      const id = detailMatch[1];
      const delRes = await fetch(
        `${SUPABASE_URL}/rest/v1/food_listings?id=eq.${encodeURIComponent(id)}`,
        {
          method: 'DELETE',
          headers: sbHeaders(token, { Prefer: 'return=representation' }),
        }
      );
      if (!delRes.ok) {
        sendJson(res, 400, { error: 'Could not delete submission.' });
        return;
      }
      const deletedRows = await delRes.json();
      if (!deletedRows?.length) {
        sendJson(res, 404, { error: 'Listing not found.' });
        return;
      }

      // Best-effort cleanup of non-sample uploaded files in Supabase Storage
      const marker = `/storage/v1/object/public/${SUPABASE_BUCKET}/`;
      const objectPaths = (deletedRows[0].photos || [])
        .filter((url) => url.includes(marker))
        .map((url) => url.split(marker)[1])
        .filter((p) => p && !SAMPLE_IMAGE_NAMES.has(path.basename(p)));

      if (objectPaths.length) {
        await fetch(`${SUPABASE_URL}/storage/v1/object/${SUPABASE_BUCKET}`, {
          method: 'DELETE',
          headers: sbHeaders(token, { 'Content-Type': 'application/json' }),
          body: JSON.stringify({ prefixes: objectPaths }),
        }).catch(() => {});
      }

      sendJson(res, 200, { deleted: true, id });
      return;
    }

    // 12. GET /api/geocode (OpenStreetMap Nominatim real worldwide lookup)
    if (method === 'GET' && pathname === '/api/geocode') {
      const q = (reqUrl.searchParams.get('q') || '').trim();
      if (q.length < 2) {
        sendJson(res, 200, []);
        return;
      }
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 6000);
        const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&addressdetails=1&q=${encodeURIComponent(q)}`;
        const upstream = await fetch(url, {
          signal: controller.signal,
          headers: {
            'User-Agent': 'FoodtronCommunityMap/1.0 (http://localhost:3000)',
            Accept: 'application/json',
          },
        });
        clearTimeout(timer);
        if (upstream.ok) {
          const data = await upstream.json();
          sendJson(
            res,
            200,
            (data || []).map((item) => ({
              displayName: item.display_name,
              shortName: item.name || item.display_name.split(',')[0],
              city:
                item.address?.city ||
                item.address?.town ||
                item.address?.village ||
                item.address?.state_district ||
                item.address?.state ||
                '',
              lat: Number(item.lat),
              lng: Number(item.lon),
            }))
          );
          return;
        }
      } catch {
        // fall through to offline city list
      }

      const lower = q.toLowerCase();
      sendJson(
        res,
        200,
        FALLBACK_PLACES.filter(
          (p) =>
            p.shortName.toLowerCase().includes(lower) || p.displayName.toLowerCase().includes(lower)
        )
      );
      return;
    }

    // 13. GET /api/reverse-geocode
    if (method === 'GET' && pathname === '/api/reverse-geocode') {
      const lat = Number(reqUrl.searchParams.get('lat'));
      const lng = Number(reqUrl.searchParams.get('lng'));
      if (Number.isNaN(lat) || Number.isNaN(lng)) {
        sendJson(res, 400, { error: 'Valid lat and lng are required.' });
        return;
      }
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5000);
        const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lng)}`;
        const upstream = await fetch(url, {
          signal: controller.signal,
          headers: {
            'User-Agent': 'FoodtronCommunityMap/1.0 (http://localhost:3000)',
            Accept: 'application/json',
          },
        });
        clearTimeout(timer);
        if (upstream.ok) {
          const data = await upstream.json();
          sendJson(res, 200, {
            displayName: data.display_name || `${lat.toFixed(5)}, ${lng.toFixed(5)}`,
            city:
              data.address?.city ||
              data.address?.town ||
              data.address?.village ||
              data.address?.state_district ||
              data.address?.state ||
              '',
          });
          return;
        }
      } catch {
        // fallback to coordinates
      }
      sendJson(res, 200, {
        displayName: `Pinned location (${lat.toFixed(5)}, ${lng.toFixed(5)})`,
        city: '',
      });
      return;
    }

    // 14. Static frontend
    if (pathname.startsWith('/api/')) {
      sendJson(res, 404, { error: 'API route not found.' });
      return;
    }

    const requested = pathname === '/' ? 'index.html' : pathname.slice(1);
    if (serveStaticFile(res, PUBLIC_DIR, requested)) return;
    serveStaticFile(res, PUBLIC_DIR, 'index.html');
  } catch (err) {
    console.error('Foodtron server error:', err);
    sendJson(res, 500, { error: err.message || 'Internal server error.' });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`\n  =============================================`);
  console.log(`  Foodtron is live at: http://localhost:${PORT}`);
  console.log(`  Connected to Supabase: ${SUPABASE_URL}`);
  console.log(`  =============================================\n`);
});
