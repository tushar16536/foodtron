// Unified API adapter for Foodtron:
// - Uses local Express/Node /api/* when running on localhost
// - Calls live Supabase (Postgres + PostGIS + Storage + Auth) and OpenStreetMap
//   Nominatim directly when deployed on GitHub Pages or any static HTTPS host.
//   Uses ONLY the safe publishable key (never service_role). All security is
//   enforced by Postgres Row Level Security (RLS) + Supabase Auth JWTs.

const SUPABASE_URL = 'https://wxepkbswwzjacikzcmvw.supabase.co';
const SUPABASE_KEY = 'sb_publishable_wCWCaILbYkis9UoIiOxUgQ_p5zXx73-';
const SUPABASE_BUCKET = 'food-photos';

const IS_LOCAL_SERVER =
  typeof window !== 'undefined' &&
  (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') &&
  window.location.port === '3000';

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

function sbHeaders(token = null, extra = {}) {
  const h = { apikey: SUPABASE_KEY, ...extra };
  if (token) h.Authorization = `Bearer ${token}`;
  return h;
}

function trimTime(t) {
  return t ? String(t).slice(0, 5) : '';
}

function isOpenNow(startTime, endTime) {
  if (!startTime || !endTime) return false;
  const now = new Date();
  const cur = now.getHours() * 60 + now.getMinutes();
  const [sh, sm] = String(startTime).split(':').map(Number);
  const [eh, em] = String(endTime).split(':').map(Number);
  if ([sh, sm, eh, em].some(Number.isNaN)) return false;
  const s = sh * 60 + sm;
  const e = eh * 60 + em;
  return e >= s ? cur >= s && cur <= e : cur >= s || cur <= e;
}

function mapRow(row) {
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
    isOpenNow: isOpenNow(startTime, endTime),
  };
}

function makeResponse(ok, status, data) {
  return { ok, status, data };
}

function randomHex(len = 6) {
  const arr = new Uint8Array(len);
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function fetchAuthUserDirect(token) {
  if (!token) return null;
  const res = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: sbHeaders(token) });
  if (!res.ok) return null;
  const user = await res.json();
  return { user, isVerifier: user?.app_metadata?.role === 'verifier' };
}

export const api = {
  isLocalServer: IS_LOCAL_SERVER,

  async getStats(token = '') {
    if (IS_LOCAL_SERVER) {
      const r = await fetch('/api/stats', {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      return makeResponse(r.ok, r.status, await r.json().catch(() => ({})));
    }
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
      const info = await fetchAuthUserDirect(token);
      if (info?.isVerifier) {
        const allRes = await fetch(`${SUPABASE_URL}/rest/v1/food_listings?select=status`, {
          headers: sbHeaders(token),
        });
        if (allRes.ok) {
          const rows = await allRes.json();
          stats.pendingCount = rows.filter((x) => x.status === 'pending').length;
          stats.rejectedCount = rows.filter((x) => x.status === 'rejected').length;
        }
      }
    }
    return makeResponse(true, 200, stats);
  },

  async listListings({ status = 'verified', lat, lng, radiusKm = 20, foodType, openNow = false, token = '' }) {
    if (IS_LOCAL_SERVER) {
      const params = new URLSearchParams({ status });
      if (lat !== undefined && lng !== undefined) {
        params.set('lat', String(lat));
        params.set('lng', String(lng));
        params.set('radiusKm', String(radiusKm));
      }
      if (foodType && foodType !== 'All') params.set('foodType', foodType);
      if (openNow) params.set('openNow', 'true');
      const r = await fetch(`/api/listings?${params.toString()}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      return makeResponse(r.ok, r.status, await r.json().catch(() => ({})));
    }

    const hasCoords = lat !== undefined && lng !== undefined && !Number.isNaN(Number(lat)) && !Number.isNaN(Number(lng));
    if (status === 'verified' && hasCoords) {
      const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/nearby_food_listings`, {
        method: 'POST',
        headers: sbHeaders(null, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          user_lat: Number(lat),
          user_lng: Number(lng),
          radius_km: Math.max(1, Math.min(200, Number(radiusKm) || 20)),
          food_type_filter: foodType && foodType !== 'All' ? foodType : null,
        }),
      });
      if (!r.ok) return makeResponse(false, r.status, { error: 'Database search error.' });
      let items = ((await r.json()) || []).map(mapRow);
      if (openNow) items = items.filter((i) => i.isOpenNow);
      return makeResponse(true, 200, { count: items.length, radiusKm: Number(radiusKm), items });
    }

    if (status !== 'verified') {
      const info = await fetchAuthUserDirect(token);
      if (!info?.isVerifier) {
        return makeResponse(false, 401, { error: 'Verifier sign-in required.' });
      }
    }

    const qs = new URLSearchParams({
      select:
        'id,title,food_types,food_description,why_serving,schedule_type,serve_date,start_time,end_time,approx_meals,served_by,organizer_type,contact_phone,address,city,lat,lng,photos,safety_pledge,status,verified_by,verified_at,verification_note,verification_checks,is_sample,created_at',
      order: 'created_at.desc',
    });
    if (status !== 'all') qs.set('status', `eq.${status}`);
    const r = await fetch(`${SUPABASE_URL}/rest/v1/food_listings?${qs.toString()}`, {
      headers: sbHeaders(status !== 'verified' ? token : null),
    });
    if (!r.ok) return makeResponse(false, r.status, { error: 'Could not load food drives.' });
    let items = ((await r.json()) || []).map(mapRow);
    if (foodType && foodType !== 'All') items = items.filter((i) => i.foodTypes.includes(foodType));
    if (openNow) items = items.filter((i) => i.isOpenNow);
    return makeResponse(true, 200, { count: items.length, radiusKm: null, items });
  },

  async getListing(id, token = '') {
    if (IS_LOCAL_SERVER) {
      const r = await fetch(`/api/listings/${encodeURIComponent(id)}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      return makeResponse(r.ok, r.status, await r.json().catch(() => ({})));
    }
    const qs = new URLSearchParams({
      select:
        'id,title,food_types,food_description,why_serving,schedule_type,serve_date,start_time,end_time,approx_meals,served_by,organizer_type,contact_phone,address,city,lat,lng,photos,safety_pledge,status,verified_by,verified_at,verification_note,verification_checks,is_sample,created_at',
      id: `eq.${id}`,
      limit: '1',
    });
    const r = await fetch(`${SUPABASE_URL}/rest/v1/food_listings?${qs.toString()}`, {
      headers: sbHeaders(token || null),
    });
    if (!r.ok) return makeResponse(false, r.status, { error: 'Could not load food drive.' });
    const rows = await r.json();
    if (!rows?.length) return makeResponse(false, 404, { error: 'Food drive not found.' });
    return makeResponse(true, 200, mapRow(rows[0]));
  },

  async submitListing(payload, photoFiles) {
    if (IS_LOCAL_SERVER) {
      const fd = new FormData();
      Object.entries(payload).forEach(([k, v]) => {
        fd.append(k, typeof v === 'object' ? JSON.stringify(v) : String(v ?? ''));
      });
      photoFiles.forEach((file) => fd.append('photos', file));
      const r = await fetch('/api/listings', { method: 'POST', body: fd });
      return makeResponse(r.ok, r.status, await r.json().catch(() => ({})));
    }

    // Upload photos directly to Supabase Storage (submissions/ folder)
    const photoUrls = [];
    for (const file of photoFiles) {
      const rawExt = (file.name || 'photo.jpg').split('.').pop().toLowerCase();
      const safeExt = ['jpg', 'jpeg', 'png', 'webp', 'gif'].includes(rawExt) ? rawExt : 'jpg';
      const objectPath = `submissions/${Date.now()}-${randomHex(6)}.${safeExt}`;
      const upRes = await fetch(`${SUPABASE_URL}/storage/v1/object/${SUPABASE_BUCKET}/${objectPath}`, {
        method: 'POST',
        headers: sbHeaders(null, {
          'Content-Type': file.type || 'image/jpeg',
          'x-upsert': 'false',
        }),
        body: file,
      });
      if (!upRes.ok) {
        return makeResponse(false, upRes.status, { error: 'Photo upload failed. Please try a smaller JPG/PNG image.' });
      }
      photoUrls.push(`${SUPABASE_URL}/storage/v1/object/public/${SUPABASE_BUCKET}/${objectPath}`);
    }

    const id = `ft-${Date.now().toString(36)}-${randomHex(2)}`;
    const generatedTitle = payload.title?.trim()
      ? payload.title.trim()
      : `Free ${payload.foodTypes.slice(0, 2).join(' & ')} — ${payload.servedBy.trim()}`;

    const insertRow = {
      id,
      title: generatedTitle,
      food_types: payload.foodTypes,
      food_description: payload.foodDescription || '',
      why_serving: payload.whyServing,
      schedule_type: payload.scheduleType || 'Today Only',
      serve_date: payload.serveDate || new Date().toISOString().slice(0, 10),
      start_time: payload.startTime,
      end_time: payload.endTime,
      approx_meals: payload.approxMeals ? Math.max(1, Number(payload.approxMeals) || 0) : null,
      served_by: payload.servedBy,
      organizer_type: payload.organizerType || 'Individual / Family',
      contact_phone: payload.contactPhone || '',
      address: payload.address,
      city: payload.city || '',
      lat: Number(Number(payload.lat).toFixed(6)),
      lng: Number(Number(payload.lng).toFixed(6)),
      photos: photoUrls,
      safety_pledge: true,
      status: 'pending',
      is_sample: false,
    };

    const insRes = await fetch(`${SUPABASE_URL}/rest/v1/food_listings`, {
      method: 'POST',
      headers: sbHeaders(null, {
        'Content-Type': 'application/json',
        Prefer: 'return=minimal',
      }),
      body: JSON.stringify(insertRow),
    });

    if (!insRes.ok) {
      const errTxt = await insRes.text();
      return makeResponse(false, insRes.status, { error: `Could not save submission: ${errTxt}` });
    }

    return makeResponse(true, 201, mapRow({ ...insertRow, created_at: new Date().toISOString() }));
  },

  async login(email, password) {
    if (IS_LOCAL_SERVER) {
      const r = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      return makeResponse(r.ok, r.status, await r.json().catch(() => ({})));
    }
    const r = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: sbHeaders(null, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ email: String(email).trim(), password: String(password) }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) {
      return makeResponse(false, r.status, { error: d.msg || d.error_description || 'Invalid email or password.' });
    }
    if (d.user?.app_metadata?.role !== 'verifier') {
      return makeResponse(false, 403, { error: 'This account does not have verifier access.' });
    }
    return makeResponse(true, 200, {
      accessToken: d.access_token,
      refreshToken: d.refresh_token,
      expiresAt: d.expires_at,
      user: { id: d.user.id, email: d.user.email, role: 'verifier' },
    });
  },

  async refresh(refreshToken) {
    if (IS_LOCAL_SERVER) {
      const r = await fetch('/api/auth/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken }),
      });
      return makeResponse(r.ok, r.status, await r.json().catch(() => ({})));
    }
    const r = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`, {
      method: 'POST',
      headers: sbHeaders(null, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ refresh_token: refreshToken }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || d.user?.app_metadata?.role !== 'verifier') {
      return makeResponse(false, 401, { error: 'Session expired. Please sign in again.' });
    }
    return makeResponse(true, 200, {
      accessToken: d.access_token,
      refreshToken: d.refresh_token,
      expiresAt: d.expires_at,
      user: { id: d.user.id, email: d.user.email, role: 'verifier' },
    });
  },

  async logout(token) {
    if (IS_LOCAL_SERVER) {
      await fetch('/api/auth/logout', {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      }).catch(() => {});
      return;
    }
    if (token) {
      await fetch(`${SUPABASE_URL}/auth/v1/logout`, {
        method: 'POST',
        headers: sbHeaders(token),
      }).catch(() => {});
    }
  },

  async verifyListing(id, { action, verifiedBy, note, checks }, token) {
    if (IS_LOCAL_SERVER) {
      const r = await fetch(`/api/listings/${encodeURIComponent(id)}/verify`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ action, verifiedBy, note, checks }),
      });
      return makeResponse(r.ok, r.status, await r.json().catch(() => ({})));
    }
    const info = await fetchAuthUserDirect(token);
    if (!info?.isVerifier) return makeResponse(false, 401, { error: 'Verifier sign-in required.' });
    const nextStatus = action === 'approve' ? 'verified' : action === 'reject' ? 'rejected' : 'pending';
    const patchBody =
      nextStatus === 'pending'
        ? { status: 'pending', verified_by: null, verified_by_uid: null, verified_at: null, verification_note: '', verification_checks: null }
        : {
            status: nextStatus,
            verified_by: verifiedBy || info.user.email || 'Foodtron Verifier',
            verified_by_uid: info.user.id,
            verified_at: new Date().toISOString(),
            verification_note: note || '',
            verification_checks: checks,
          };
    const r = await fetch(`${SUPABASE_URL}/rest/v1/food_listings?id=eq.${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: sbHeaders(token, { 'Content-Type': 'application/json', Prefer: 'return=representation' }),
      body: JSON.stringify(patchBody),
    });
    if (!r.ok) return makeResponse(false, r.status, { error: 'Verification update failed.' });
    const rows = await r.json();
    if (!rows?.length) return makeResponse(false, 404, { error: 'Listing not found.' });

    await fetch(`${SUPABASE_URL}/rest/v1/verification_logs`, {
      method: 'POST',
      headers: sbHeaders(token, { 'Content-Type': 'application/json', Prefer: 'return=minimal' }),
      body: JSON.stringify({
        listing_id: id,
        action,
        actor_uid: info.user.id,
        actor_email: info.user.email || '',
        actor_name: verifiedBy || info.user.email || 'Foodtron Verifier',
        note: note || '',
        checks,
      }),
    }).catch(() => {});

    return makeResponse(true, 200, mapRow(rows[0]));
  },

  async deleteListing(id, token) {
    if (IS_LOCAL_SERVER) {
      const r = await fetch(`/api/listings/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      return makeResponse(r.ok, r.status, await r.json().catch(() => ({})));
    }
    const info = await fetchAuthUserDirect(token);
    if (!info?.isVerifier) return makeResponse(false, 401, { error: 'Verifier sign-in required.' });
    const r = await fetch(`${SUPABASE_URL}/rest/v1/food_listings?id=eq.${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: sbHeaders(token, { Prefer: 'return=representation' }),
    });
    if (!r.ok) return makeResponse(false, r.status, { error: 'Delete failed.' });
    const rows = await r.json();
    if (!rows?.length) return makeResponse(false, 404, { error: 'Listing not found.' });

    const marker = `/storage/v1/object/public/${SUPABASE_BUCKET}/`;
    const paths = (rows[0].photos || [])
      .filter((u) => u.includes(marker))
      .map((u) => u.split(marker)[1])
      .filter((p) => p && !SAMPLE_IMAGE_NAMES.has(p.split('/').pop()));
    if (paths.length) {
      await fetch(`${SUPABASE_URL}/storage/v1/object/${SUPABASE_BUCKET}`, {
        method: 'DELETE',
        headers: sbHeaders(token, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({ prefixes: paths }),
      }).catch(() => {});
    }
    return makeResponse(true, 200, { deleted: true, id });
  },

  async geocode(q) {
    if (IS_LOCAL_SERVER) {
      const r = await fetch(`/api/geocode?q=${encodeURIComponent(q)}`);
      return makeResponse(r.ok, r.status, await r.json().catch(() => []));
    }
    try {
      const r = await fetch(
        `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&addressdetails=1&q=${encodeURIComponent(q)}`,
        { headers: { Accept: 'application/json' } }
      );
      if (r.ok) {
        const data = await r.json();
        return makeResponse(
          true,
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
      }
    } catch {
      // fall through
    }
    const lower = q.toLowerCase();
    return makeResponse(
      true,
      200,
      FALLBACK_PLACES.filter(
        (p) => p.shortName.toLowerCase().includes(lower) || p.displayName.toLowerCase().includes(lower)
      )
    );
  },

  async reverseGeocode(lat, lng) {
    if (IS_LOCAL_SERVER) {
      const r = await fetch(`/api/reverse-geocode?lat=${lat}&lng=${lng}`);
      return makeResponse(r.ok, r.status, await r.json().catch(() => ({})));
    }
    try {
      const r = await fetch(
        `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lng)}`,
        { headers: { Accept: 'application/json' } }
      );
      if (r.ok) {
        const d = await r.json();
        return makeResponse(true, 200, {
          displayName: d.display_name || `${lat.toFixed(5)}, ${lng.toFixed(5)}`,
          city: d.address?.city || d.address?.town || d.address?.village || d.address?.state || '',
        });
      }
    } catch {
      // fall through
    }
    return makeResponse(true, 200, {
      displayName: `Pinned location (${Number(lat).toFixed(5)}, ${Number(lng).toFixed(5)})`,
      city: '',
    });
  },
};
