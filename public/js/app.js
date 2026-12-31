import {
  DEFAULT_CENTER,
  FOOD_TYPES,
  ORGANIZER_TYPES,
  QUICK_CITIES,
  SCHEDULE_TYPES,
  WHY_SUGGESTIONS,
  escapeHtml,
  formatDate,
  formatDistance,
  formatTime12h,
  googleMapsDirectionsUrl,
  googleMapsViewUrl,
  ICONS,
} from './utils.js';
import { mountFoodtronMap } from './map.js';

const state = {
  page: 'home', // 'home' | 'find' | 'serve' | 'verify'
  mobileMenuOpen: false,
  stats: { verifiedCount: 0, pendingCount: 0, rejectedCount: 0, totalMealsEstimated: 0 },
  verifiedAll: [],

  // Find Food state
  find: {
    location: { ...DEFAULT_CENTER },
    radiusKm: 20,
    foodFilter: 'All',
    openNow: false,
    listings: [],
    loading: false,
    selectedId: null,
    mobileView: 'list', // 'list' | 'map'
  },

  // Serve Food wizard state
  serve: {
    step: 1,
    pickedLocation: null,
    address: '',
    city: '',
    foodTypes: ['Hot Meal', 'Vegetarian'],
    title: '',
    foodDescription: '',
    whyServing: '',
    scheduleType: 'Today Only',
    serveDate: new Date().toISOString().slice(0, 10),
    startTime: '12:00',
    endTime: '14:30',
    approxMeals: '100',
    servedBy: '',
    organizerType: 'Individual / Family',
    contactPhone: '',
    photos: [], // { file, preview }
    safetyPledge: false,
    error: '',
    submitting: false,
    submitted: null,
  },

  // Verify Console state (protected by Supabase Auth)
  auth: {
    accessToken: sessionStorage.getItem('ft_access_token') || '',
    refreshToken: sessionStorage.getItem('ft_refresh_token') || '',
    user: (() => {
      try {
        return JSON.parse(sessionStorage.getItem('ft_user') || 'null');
      } catch {
        return null;
      }
    })(),
    loginEmail: '',
    loginPassword: '',
    loginError: '',
    loggingIn: false,
  },

  verify: {
    tab: 'pending',
    items: [],
    loading: false,
    verifierName: 'Foodtron Verifier',
    notes: {},
    checks: {},
    banner: '',
    busyId: null,
  },
};

function authHeaders(extra = {}) {
  const h = { ...extra };
  if (state.auth.accessToken) {
    h.Authorization = `Bearer ${state.auth.accessToken}`;
  }
  return h;
}

function saveAuthSession(data) {
  state.auth.accessToken = data.accessToken || '';
  state.auth.refreshToken = data.refreshToken || '';
  state.auth.user = data.user || null;
  if (data.accessToken) {
    sessionStorage.setItem('ft_access_token', data.accessToken);
    sessionStorage.setItem('ft_refresh_token', data.refreshToken || '');
    sessionStorage.setItem('ft_user', JSON.stringify(data.user || null));
  } else {
    sessionStorage.removeItem('ft_access_token');
    sessionStorage.removeItem('ft_refresh_token');
    sessionStorage.removeItem('ft_user');
  }
}

function clearAuthSession(msg = '') {
  saveAuthSession({ accessToken: '', refreshToken: '', user: null });
  state.auth.loginError = msg;
  state.verify.items = [];
  state.stats.pendingCount = 0;
  state.stats.rejectedCount = 0;
}

let activeMaps = [];
let findMapHandle = null;
let serveMapHandle = null;

function destroyMaps() {
  activeMaps.forEach((m) => {
    try {
      m?.destroy?.();
    } catch {
      // ignore
    }
  });
  activeMaps = [];
  findMapHandle = null;
  serveMapHandle = null;
}

function logoHtml(showTagline = false) {
  return `
    <div class="brand-mark">
      <img src="/images/foodtron-logo.jpg" alt="Foodtron logo" onerror="this.src='/foodtron-mark.svg'" />
    </div>
    <div>
      <div class="brand-wordmark">Food<span>tron</span></div>
      ${showTagline ? `<div class="brand-tagline">Verified Free Food Map</div>` : ''}
    </div>`;
}

async function fetchStatsAndVerified() {
  try {
    const [statsRes, listRes] = await Promise.all([
      fetch('/api/stats', { headers: authHeaders() }),
      fetch('/api/listings?status=verified'),
    ]);
    if (statsRes.ok) state.stats = await statsRes.json();
    if (listRes.ok) {
      const data = await listRes.json();
      state.verifiedAll = data.items || [];
    }
  } catch {
    // ignore transient error
  }
}

async function fetchFindListings() {
  state.find.loading = true;
  render();
  try {
    const params = new URLSearchParams({
      status: 'verified',
      lat: String(state.find.location.lat),
      lng: String(state.find.location.lng),
      radiusKm: String(state.find.radiusKm),
    });
    if (state.find.foodFilter !== 'All') params.set('foodType', state.find.foodFilter);
    if (state.find.openNow) params.set('openNow', 'true');
    const res = await fetch(`/api/listings?${params.toString()}`);
    const data = await res.json();
    state.find.listings = data.items || [];
    if (!state.find.listings.some((i) => i.id === state.find.selectedId)) {
      state.find.selectedId = state.find.listings[0]?.id || null;
    }
  } catch {
    state.find.listings = [];
  } finally {
    state.find.loading = false;
    render();
  }
}

async function fetchVerifyListings() {
  if (!state.auth.accessToken) {
    state.verify.items = [];
    state.verify.loading = false;
    render();
    return;
  }
  state.verify.loading = true;
  render();
  try {
    const res = await fetch('/api/listings?status=all', { headers: authHeaders() });
    if (res.status === 401 || res.status === 403) {
      // Try refreshing session once
      if (state.auth.refreshToken) {
        const refRes = await fetch('/api/auth/refresh', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ refreshToken: state.auth.refreshToken }),
        });
        if (refRes.ok) {
          const refData = await refRes.json();
          saveAuthSession(refData);
          const retry = await fetch('/api/listings?status=all', { headers: authHeaders() });
          if (retry.ok) {
            const d = await retry.json();
            state.verify.items = d.items || [];
            return;
          }
        }
      }
      clearAuthSession('Your verifier session expired. Please sign in again.');
      return;
    }
    const data = await res.json();
    state.verify.items = data.items || [];
  } catch {
    state.verify.items = [];
  } finally {
    state.verify.loading = false;
    render();
  }
}

function navigate(nextPage) {
  state.page = nextPage;
  state.mobileMenuOpen = false;
  window.scrollTo({ top: 0, behavior: 'smooth' });
  if (nextPage === 'home') {
    fetchStatsAndVerified().then(render);
    render();
  } else if (nextPage === 'find') {
    fetchFindListings();
  } else if (nextPage === 'verify') {
    fetchVerifyListings();
  } else {
    render();
  }
}

// ---------- SHARED LOCATION SEARCH WIDGET ----------
function locationSearchHtml(prefix, placeholder, initialVal = '', showQuickCities = false) {
  return `
    <div id="${prefix}-loc-widget">
      <div class="search-row">
        <div class="search-input-wrap">
          <span class="search-input-icon">${ICONS.search}</span>
          <input
            type="text"
            id="${prefix}-loc-input"
            class="search-input"
            value="${escapeHtml(initialVal)}"
            placeholder="${escapeHtml(placeholder)}"
            autocomplete="off"
          />
          <button type="button" id="${prefix}-loc-search-btn" class="search-submit-btn">Search</button>
          <div id="${prefix}-loc-dropdown" class="search-dropdown" style="display:none;"></div>
        </div>
        <button type="button" id="${prefix}-loc-gps-btn" class="btn btn-outline-green">
          ${ICONS.nav}
          <span>Use My Location</span>
        </button>
      </div>
      <div id="${prefix}-loc-error" class="search-error" style="display:none;"></div>
      ${
        showQuickCities
          ? `<div class="quick-cities">
              <span class="quick-cities-label">Quick jump:</span>
              ${QUICK_CITIES.map(
                (c) =>
                  `<button type="button" class="chip-btn" data-quick-city="${escapeHtml(c.label)}" data-lat="${c.lat}" data-lng="${c.lng}">${escapeHtml(c.label)}</button>`
              ).join('')}
            </div>`
          : ''
      }
    </div>`;
}

function bindLocationSearch(prefix, onSelect) {
  const widget = document.getElementById(`${prefix}-loc-widget`);
  if (!widget) return;

  const input = document.getElementById(`${prefix}-loc-input`);
  const searchBtn = document.getElementById(`${prefix}-loc-search-btn`);
  const gpsBtn = document.getElementById(`${prefix}-loc-gps-btn`);
  const dropdown = document.getElementById(`${prefix}-loc-dropdown`);
  const errBox = document.getElementById(`${prefix}-loc-error`);

  function showErr(msg) {
    errBox.textContent = msg;
    errBox.style.display = msg ? 'block' : 'none';
  }

  async function doSearch() {
    const q = input.value.trim();
    if (q.length < 2) {
      showErr('Please type at least 2 characters to search a location.');
      return;
    }
    showErr('');
    searchBtn.disabled = true;
    searchBtn.textContent = '...';
    try {
      const res = await fetch(`/api/geocode?q=${encodeURIComponent(q)}`);
      const data = await res.json();
      if (!res.ok || !Array.isArray(data) || !data.length) {
        dropdown.style.display = 'none';
        showErr(data.error || 'No matching location found. Try a nearby landmark or click the map.');
      } else {
        dropdown.innerHTML = data
          .map(
            (r, idx) => `
              <button type="button" class="search-dropdown-item" data-idx="${idx}">
                <span style="color:var(--forest);margin-top:2px;">${ICONS.pin}</span>
                <div style="min-width:0;">
                  <div style="font-size:13.5px;font-weight:700;color:var(--ink);">${escapeHtml(r.shortName)}</div>
                  <div style="font-size:12px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(r.displayName)}</div>
                </div>
              </button>`
          )
          .join('');
        dropdown.style.display = 'block';
        dropdown.querySelectorAll('[data-idx]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const chosen = data[Number(btn.getAttribute('data-idx'))];
            input.value = chosen.displayName;
            dropdown.style.display = 'none';
            showErr('');
            onSelect({
              lat: chosen.lat,
              lng: chosen.lng,
              label: chosen.displayName,
              city: chosen.city || '',
            });
          });
        });
      }
    } catch {
      showErr('Address lookup is unavailable right now. Click directly on the map instead.');
    } finally {
      searchBtn.disabled = false;
      searchBtn.textContent = 'Search';
    }
  }

  searchBtn.addEventListener('click', doSearch);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      doSearch();
    }
  });

  gpsBtn.addEventListener('click', () => {
    if (!navigator.geolocation) {
      showErr('Your browser does not support GPS location. Please type your area instead.');
      return;
    }
    showErr('');
    gpsBtn.disabled = true;
    const span = gpsBtn.querySelector('span');
    span.textContent = 'Locating...';
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        let label = `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
        let city = '';
        try {
          const r = await fetch(`/api/reverse-geocode?lat=${lat}&lng=${lng}`);
          if (r.ok) {
            const d = await r.json();
            if (d.displayName) label = d.displayName;
            city = d.city || '';
          }
        } catch {
          // keep coordinates
        }
        input.value = label;
        gpsBtn.disabled = false;
        span.textContent = 'Use My Location';
        onSelect({ lat, lng, label, city });
      },
      (geoErr) => {
        gpsBtn.disabled = false;
        span.textContent = 'Use My Location';
        showErr(
          geoErr.code === 1
            ? 'Location access denied. Type your area above or click on the map.'
            : 'Could not detect your GPS location. Please type your area above.'
        );
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  });

  widget.querySelectorAll('[data-quick-city]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const label = btn.getAttribute('data-quick-city');
      const lat = Number(btn.getAttribute('data-lat'));
      const lng = Number(btn.getAttribute('data-lng'));
      input.value = label;
      showErr('');
      dropdown.style.display = 'none';
      onSelect({ lat, lng, label, city: label });
    });
  });

  document.addEventListener('click', (e) => {
    if (!widget.contains(e.target)) {
      dropdown.style.display = 'none';
    }
  });
}

// ---------- DETAIL MODAL ----------
async function openDetailModal(id) {
  let item =
    state.find.listings.find((i) => i.id === id) ||
    state.verifiedAll.find((i) => i.id === id) ||
    state.verify.items.find((i) => i.id === id);

  try {
    const res = await fetch(`/api/listings/${encodeURIComponent(id)}`);
    if (res.ok) item = await res.json();
  } catch {
    // use cached copy
  }
  if (!item) return;

  const modalRoot = document.getElementById('modal-root');
  const photos = item.photos?.length ? item.photos : ['/images/meal-langar.jpg'];
  let activePhotoIdx = 0;

  function renderModal() {
    const statusBadge =
      item.status === 'verified'
        ? `<span class="badge badge-solid-green" style="padding:6px 12px;font-size:12px;">✓ Photo-Verified Free Food</span>`
        : item.status === 'pending'
        ? `<span class="badge badge-amber">Awaiting Verification</span>`
        : `<span class="badge badge-red">Rejected</span>`;

    modalRoot.innerHTML = `
      <div class="modal-backdrop" id="detail-backdrop">
        <div class="modal-panel" role="dialog" aria-modal="true">
          <button type="button" class="modal-close" id="detail-close-btn" aria-label="Close">×</button>
          <div style="position:relative;">
            <img src="${escapeHtml(photos[activePhotoIdx])}" alt="${escapeHtml(item.title)}" class="modal-hero-img" />
            <div style="position:absolute;top:14px;left:14px;display:flex;gap:8px;flex-wrap:wrap;">
              ${statusBadge}
              ${
                item.distanceKm !== null && item.distanceKm !== undefined
                  ? `<span style="background:#fff;color:var(--ink);padding:5px 11px;border-radius:999px;font-size:12px;font-weight:800;box-shadow:var(--shadow-sm);">${escapeHtml(formatDistance(item.distanceKm))}</span>`
                  : ''
              }
            </div>
          </div>
          ${
            photos.length > 1
              ? `<div class="modal-thumbs">
                  ${photos
                    .map(
                      (p, idx) =>
                        `<button type="button" class="modal-thumb ${idx === activePhotoIdx ? 'active' : ''}" data-thumb="${idx}">
                          <img src="${escapeHtml(p)}" alt="Food photo ${idx + 1}" />
                        </button>`
                    )
                    .join('')}
                </div>`
              : ''
          }
          <div class="modal-content">
            <div>
              <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px;">
                ${(item.foodTypes || [])
                  .map((t) => `<span class="badge badge-neutral" style="color:var(--forest);font-weight:700;">${escapeHtml(t)}</span>`)
                  .join('')}
                ${item.isSample ? `<span class="badge badge-neutral">Sample Demo Entry</span>` : ''}
              </div>
              <h2 style="font-size:22px;font-weight:800;line-height:1.25;">${escapeHtml(item.title)}</h2>
              ${
                item.foodDescription
                  ? `<p style="margin-top:8px;font-size:14px;color:var(--ink-soft);line-height:1.55;">${escapeHtml(item.foodDescription)}</p>`
                  : ''
              }
            </div>

            <div class="info-grid-2">
              <div class="info-tile">
                <div class="info-tile-label">Serving Timings</div>
                <div class="info-tile-value">${escapeHtml(formatTime12h(item.startTime))} – ${escapeHtml(formatTime12h(item.endTime))}</div>
                <div class="info-tile-sub">${escapeHtml(item.scheduleType)}${item.serveDate ? ` (${escapeHtml(item.serveDate)})` : ''}</div>
              </div>
              <div class="info-tile">
                <div class="info-tile-label">Who Is Serving</div>
                <div class="info-tile-value">${escapeHtml(item.servedBy)}</div>
                <div class="info-tile-sub">${escapeHtml(item.organizerType)}${item.approxMeals ? ` · ~${escapeHtml(item.approxMeals)} meals` : ''}</div>
              </div>
            </div>

            <div class="info-tile" style="background:#fff;">
              <div class="info-tile-label" style="color:var(--saffron);">Why They Are Serving</div>
              <p style="margin-top:6px;font-size:13.5px;color:var(--ink-soft);line-height:1.55;">${escapeHtml(item.whyServing)}</p>
            </div>

            <div class="info-tile" style="background:#fff;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px;">
              <div>
                <div class="info-tile-label">Exact Location</div>
                <div style="margin-top:4px;font-size:13.5px;font-weight:600;color:var(--ink);">${escapeHtml(item.address)}</div>
                <div style="margin-top:2px;font-size:11.5px;color:var(--muted-light);">GPS: ${Number(item.lat).toFixed(5)}, ${Number(item.lng).toFixed(5)}</div>
              </div>
              <a href="${googleMapsViewUrl(item.lat, item.lng)}" target="_blank" rel="noopener noreferrer" style="font-size:12.5px;font-weight:700;color:var(--forest);text-decoration:none;">
                View on Google Maps ↗
              </a>
            </div>

            ${
              item.verification
                ? `<div style="background:var(--forest-soft);border:1px solid var(--forest-border);border-radius:15px;padding:13px 15px;">
                    <div style="font-size:13px;font-weight:800;color:var(--forest-text);">✓ Foodtron Verification Summary</div>
                    <div style="margin-top:3px;font-size:12px;color:#14532d;">Reviewed by <strong>${escapeHtml(item.verification.verifiedBy)}</strong> on ${escapeHtml(formatDate(item.verification.verifiedAt))}.</div>
                    ${item.verification.note ? `<div style="margin-top:4px;font-size:12px;color:#14532d;font-style:italic;">“${escapeHtml(item.verification.note)}”</div>` : ''}
                  </div>`
                : ''
            }

            <div style="display:flex;flex-wrap:wrap;gap:10px;padding-top:4px;">
              <a href="${googleMapsDirectionsUrl(item.lat, item.lng)}" target="_blank" rel="noopener noreferrer" class="btn btn-primary btn-lg" style="flex:1;">
                ${ICONS.nav}
                <span>Get Directions in Google Maps</span>
              </a>
              ${
                item.contactPhone
                  ? `<a href="tel:${escapeHtml(item.contactPhone)}" class="btn btn-outline btn-lg">
                      ${ICONS.phone}
                      <span>${escapeHtml(item.contactPhone)}</span>
                    </a>`
                  : ''
              }
            </div>
          </div>
        </div>
      </div>`;

    document.getElementById('detail-close-btn').addEventListener('click', closeModal);
    document.getElementById('detail-backdrop').addEventListener('click', (e) => {
      if (e.target.id === 'detail-backdrop') closeModal();
    });
    modalRoot.querySelectorAll('[data-thumb]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activePhotoIdx = Number(btn.getAttribute('data-thumb'));
        renderModal();
      });
    });
  }

  function closeModal() {
    modalRoot.innerHTML = '';
  }

  renderModal();
}

function openLightbox(photoUrl) {
  const root = document.getElementById('lightbox-root');
  root.innerHTML = `
    <div class="lightbox-backdrop" id="lb-close">
      <button type="button" class="modal-close" style="top:20px;right:20px;" aria-label="Close">×</button>
      <img src="${escapeHtml(photoUrl)}" alt="Food verification zoom" />
    </div>`;
  document.getElementById('lb-close').addEventListener('click', () => {
    root.innerHTML = '';
  });
}

// ---------- PAGE RENDERERS ----------
function renderHome() {
  return `
    <section class="hero-section">
      <div class="container">
        <div class="hero-grid">
          <div>
            <span class="badge badge-green">
              ${ICONS.shield}
              Photo-verified free community meals
            </span>
            <h1 class="hero-title">
              Free, fresh food — <span>verified</span> and close by.
            </h1>
            <p class="hero-subtitle">
              Foodtron connects people serving free meals with neighbors who need them.
              Every food spot is pinned on a real map with photos verified before going live.
            </p>

            <div class="choice-grid">
              <button type="button" class="choice-card choice-card-find" data-nav="find">
                <div class="choice-top">
                  <div class="choice-icon">${ICONS.search}</div>
                  <span>${ICONS.arrowRight}</span>
                </div>
                <div>
                  <div class="choice-title">I Need Food</div>
                  <p class="choice-desc">Enter your location &amp; see verified free food within 20 km.</p>
                </div>
              </button>

              <button type="button" class="choice-card choice-card-serve" data-nav="serve">
                <div class="choice-top">
                  <div class="choice-icon">${ICONS.heart}</div>
                  <span style="color:var(--saffron);">${ICONS.arrowRight}</span>
                </div>
                <div>
                  <div class="choice-title">I Want to Serve</div>
                  <p class="choice-desc">Pin your exact spot, upload food photos &amp; get verified fast.</p>
                </div>
              </button>
            </div>

            <div class="hero-stats">
              <div class="hero-stat"><span style="color:var(--forest);">${ICONS.pin}</span> <strong>${state.stats.verifiedCount}</strong> verified spots live</div>
              <div class="hero-stat"><span style="color:var(--saffron);">${ICONS.users}</span> <strong>~${state.stats.totalMealsEstimated}</strong> meals shared</div>
              <div class="hero-stat"><span style="color:var(--forest);">${ICONS.clock}</span> <strong>20 km</strong> search radius</div>
            </div>
          </div>

          <div class="hero-photo-card">
            <img src="/images/hero-community.jpg" alt="Volunteers serving free hot meals warmly" />
            <div class="hero-photo-overlay">
              <div class="hero-photo-tag">${ICONS.shield} Dignified, free &amp; safe</div>
              <p class="hero-photo-caption">Every meal is checked with real photos before appearing on the map.</p>
            </div>
          </div>
        </div>
      </div>
    </section>

    <section class="section-block" style="padding-top:8px;">
      <div class="container">
        <div class="section-header-center">
          <h2>Simple enough for everyone</h2>
          <p>No confusing menus and no login required to find a meal. Just three clear steps.</p>
        </div>

        <div class="steps-grid">
          <div class="step-card">
            <div class="step-card-top">
              <div class="step-icon" style="background:var(--saffron-badge);color:var(--saffron);">${ICONS.camera}</div>
              <span class="step-num">01</span>
            </div>
            <h3>Share &amp; Pin Your Location</h3>
            <p>Serving free food? Drop a real pin on the map, enter food type, timings, why you are serving, and upload photos of the food.</p>
          </div>

          <div class="step-card">
            <div class="step-card-top">
              <div class="step-icon" style="background:var(--forest-badge);color:var(--forest);">${ICONS.shield}</div>
              <span class="step-num">02</span>
            </div>
            <h3>Foodtron Verifies Photos</h3>
            <p>Every submission goes through a quick verification check confirming authentic food photos, real location, clear timings, and the hygiene pledge.</p>
          </div>

          <div class="step-card">
            <div class="step-card-top">
              <div class="step-icon" style="background:var(--blue-badge);color:var(--blue-text);">${ICONS.nav}</div>
              <span class="step-num">03</span>
            </div>
            <h3>Find Food Within 20 km</h3>
            <p>Anyone needing a meal taps “Use My Location” or types their area to see verified food nearby with one-tap Google Maps directions.</p>
          </div>
        </div>
      </div>
    </section>

    <section class="section-block" style="padding-top:8px;">
      <div class="container">
        <div class="surface-card">
          <div class="find-top-row">
            <div>
              <div style="display:inline-flex;align-items:center;gap:6px;font-size:11.5px;font-weight:800;color:var(--forest);text-transform:uppercase;letter-spacing:0.05em;margin-bottom:6px;">
                ${ICONS.pin} Live Verified Food Map
              </div>
              <h2 style="font-size:clamp(22px,2.5vw,30px);font-weight:800;">See real pins across the neighborhood</h2>
              <p style="margin-top:4px;font-size:13.5px;color:var(--muted);">Tap any green bowl pin to view food photos, timings, who is serving, and directions.</p>
            </div>
            <button type="button" class="btn btn-primary" data-nav="find">
              <span>Open 20 km Search Map</span>
              ${ICONS.arrowRight}
            </button>
          </div>
          <div id="home-map" style="height:400px;width:100%;"></div>
          <div style="margin-top:12px;display:flex;flex-wrap:wrap;justify-content:space-between;gap:10px;font-size:12px;color:var(--muted);">
            <span>Includes sample verified drives around New Delhi so you can test the map right away.</span>
            ${
              state.stats.pendingCount > 0
                ? `<button type="button" data-nav="verify" style="background:none;border:none;color:var(--saffron);font-weight:700;padding:0;">${state.stats.pendingCount} submission${state.stats.pendingCount === 1 ? '' : 's'} waiting for verification →</button>`
                : ''
            }
          </div>
        </div>
      </div>
    </section>`;
}

function renderFoodCard(item) {
  const photo = item.photos?.[0] || '/images/meal-langar.jpg';
  const sel = state.find.selectedId === item.id;
  return `
    <article class="food-card ${sel ? 'selected' : ''}" data-select-card="${escapeHtml(item.id)}">
      <div class="food-card-photo">
        <img src="${escapeHtml(photo)}" alt="${escapeHtml(item.title)}" />
        <div class="food-card-photo-badge">
          <span class="badge-solid-green">✓ Verified</span>
        </div>
        ${
          item.photos?.length > 1
            ? `<span class="food-card-photo-count">+${item.photos.length - 1} photos</span>`
            : ''
        }
      </div>
      <div class="food-card-body">
        <div>
          <div class="food-card-top">
            <div class="food-card-tags">
              ${(item.foodTypes || [])
                .slice(0, 3)
                .map((t) => `<span class="badge badge-neutral">${escapeHtml(t)}</span>`)
                .join('')}
            </div>
            ${
              item.distanceKm !== null && item.distanceKm !== undefined
                ? `<span class="food-card-dist">${escapeHtml(formatDistance(item.distanceKm))}</span>`
                : ''
            }
          </div>
          <h3 class="food-card-title">${escapeHtml(item.title)}</h3>
          <div class="food-card-meta">
            <div class="food-card-meta-row">
              <span style="color:var(--saffron);">${ICONS.clock}</span>
              <strong style="color:var(--ink);">${escapeHtml(formatTime12h(item.startTime))} – ${escapeHtml(formatTime12h(item.endTime))}</strong>
              <span>· ${escapeHtml(item.scheduleType)}</span>
              ${
                item.isOpenNow
                  ? `<span style="margin-left:4px;background:var(--forest-badge);color:var(--forest-text);padding:1px 7px;border-radius:999px;font-size:10.5px;font-weight:800;display:inline-flex;align-items:center;gap:4px;"><span class="open-dot"></span>Open now</span>`
                  : ''
              }
            </div>
            <div class="food-card-meta-row">
              <span style="color:var(--forest);">${ICONS.heart}</span>
              <span>Served by <strong style="color:var(--ink);">${escapeHtml(item.servedBy)}</strong>${item.approxMeals ? ` · ~${escapeHtml(item.approxMeals)} meals` : ''}</span>
            </div>
            <div class="food-card-meta-row">
              <span>${ICONS.pin}</span>
              <span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(item.address)}</span>
            </div>
          </div>
        </div>
        <div class="food-card-actions">
          <button type="button" class="btn btn-primary btn-sm" style="flex:1;" data-open-detail="${escapeHtml(item.id)}">
            View Photos &amp; Details
          </button>
          <a href="${googleMapsDirectionsUrl(item.lat, item.lng)}" target="_blank" rel="noopener noreferrer" class="btn btn-outline btn-sm" data-stop-prop="1">
            ${ICONS.nav}
            Google Maps
          </a>
        </div>
      </div>
    </article>`;
}

function renderFind() {
  const f = state.find;
  return `
    <div class="container-wide page-pad">
      <div class="surface-card">
        <div class="find-top-row">
          <div>
            <div style="display:inline-flex;align-items:center;gap:6px;font-size:11.5px;font-weight:800;color:var(--forest);text-transform:uppercase;letter-spacing:0.05em;">
              ${ICONS.shield} Verified Free Meals Nearby
            </div>
            <h1 style="font-size:clamp(24px,3vw,32px);font-weight:800;margin-top:3px;">
              Find Free Food Within ${f.radiusKm} km
            </h1>
          </div>

          <div style="display:flex;align-items:center;gap:8px;">
            <span style="font-size:12.5px;font-weight:700;color:var(--muted);">Radius:</span>
            <div class="radius-switch">
              ${[5, 10, 20, 50]
                .map(
                  (r) =>
                    `<button type="button" class="radius-btn ${f.radiusKm === r ? 'active' : ''}" data-radius="${r}">${r} km</button>`
                )
                .join('')}
            </div>
          </div>
        </div>

        ${locationSearchHtml('find', 'Type your street, area, landmark, or city...', f.location.label, true)}

        <div class="filter-strip">
          <button type="button" class="chip-btn chip-btn-open ${f.openNow ? 'active' : ''}" id="toggle-open-now">
            <span class="open-dot" style="${f.openNow ? 'background:#86efac;' : ''}"></span>
            Open Now
          </button>
          ${['All', ...FOOD_TYPES]
            .map(
              (type) =>
                `<button type="button" class="chip-btn ${f.foodFilter === type ? 'active' : ''}" data-food-filter="${escapeHtml(type)}">${escapeHtml(type)}</button>`
            )
            .join('')}
        </div>
      </div>

      <div class="results-meta-bar">
        <div style="display:flex;align-items:center;gap:8px;">
          <span style="color:var(--forest);">${ICONS.pin}</span>
          ${
            f.loading
              ? `<span>Searching within ${f.radiusKm} km...</span>`
              : `<span>Found <strong style="color:var(--ink);">${f.listings.length}</strong> verified spot${f.listings.length === 1 ? '' : 's'} within <strong style="color:var(--forest);">${f.radiusKm} km</strong> of <strong style="color:var(--ink);">${escapeHtml(f.location.label)}</strong></span>`
          }
        </div>

        <div class="mobile-view-toggle">
          <button type="button" class="radius-btn ${f.mobileView === 'list' ? 'active' : ''}" data-mobile-view="list">List</button>
          <button type="button" class="radius-btn ${f.mobileView === 'map' ? 'active' : ''}" data-mobile-view="map">Map</button>
        </div>
      </div>

      <div class="find-split">
        <div class="find-list-col ${f.mobileView === 'map' ? 'mobile-hide' : ''}">
          ${
            f.loading
              ? `<div class="empty-card"><p style="color:var(--muted);font-weight:600;">Finding verified free meals near you...</p></div>`
              : f.listings.length === 0
              ? `<div class="empty-card">
                  <div class="empty-icon">${ICONS.pin}</div>
                  <h3 style="font-size:20px;font-weight:800;">No verified food spots within ${f.radiusKm} km yet</h3>
                  <p style="margin-top:8px;font-size:13.5px;color:var(--muted);max-width:420px;margin-left:auto;margin-right:auto;">
                    We searched within ${f.radiusKm} km of <strong>${escapeHtml(f.location.label)}</strong>. Try a different filter, view our sample city, or list a free food drive here.
                  </p>
                  <div class="empty-actions">
                    ${
                      f.foodFilter !== 'All' || f.openNow
                        ? `<button type="button" class="btn btn-outline btn-sm" id="clear-filters-btn">Clear Filters</button>`
                        : ''
                    }
                    <button type="button" class="btn btn-primary btn-sm" id="jump-delhi-btn">View New Delhi Sample Spots</button>
                    <button type="button" class="btn btn-amber btn-sm" data-nav="serve">Serve Food Here</button>
                  </div>
                </div>`
              : f.listings.map(renderFoodCard).join('')
          }
        </div>

        <div class="find-map-col ${f.mobileView === 'list' ? 'mobile-hide' : ''}">
          <div id="find-map" style="height:calc(100vh - 135px);min-height:460px;max-height:680px;width:100%;"></div>
          <p style="margin-top:8px;text-align:center;font-size:12px;color:var(--muted-light);">
            Dashed green circle shows your exact <strong>${f.radiusKm} km</strong> search radius. Tap any pin for details &amp; Google Maps directions.
          </p>
        </div>
      </div>
    </div>`;
}

function renderServe() {
  const s = state.serve;

  if (s.submitted) {
    const rec = s.submitted;
    return `
      <div class="container-narrow page-pad" style="padding-top:44px;">
        <div class="surface-card" style="text-align:center;padding:38px 28px;">
          <div style="width:66px;height:66px;border-radius:999px;background:var(--forest-badge);color:var(--forest);display:flex;align-items:center;justify-content:center;margin:0 auto 16px;font-size:32px;font-weight:800;">✓</div>
          <span class="badge badge-amber">Pending Photo Verification</span>
          <h1 style="margin-top:14px;font-size:28px;font-weight:800;">Thank you for sharing food!</h1>
          <p style="margin-top:10px;font-size:14.5px;color:var(--muted);max-width:500px;margin-left:auto;margin-right:auto;line-height:1.6;">
            Your food drive has been saved with Reference ID <strong style="font-family:monospace;color:var(--ink);">${escapeHtml(rec.id)}</strong>. Once verified in the Verification Queue, it goes live immediately on the 20 km map.
          </p>

          <div class="form-box" style="margin:24px auto;max-width:520px;display:flex;gap:14px;align-items:center;text-align:left;">
            <img src="${escapeHtml(rec.photos?.[0] || '')}" alt="Submitted food" style="width:92px;height:82px;object-fit:cover;border-radius:12px;flex-shrink:0;border:1px solid var(--line);" />
            <div style="min-width:0;">
              <div style="font-family:'Plus Jakarta Sans',sans-serif;font-weight:800;font-size:15px;">${escapeHtml(rec.title)}</div>
              <div style="font-size:12.5px;color:var(--muted);margin-top:3px;">${escapeHtml(rec.servedBy)} · ${escapeHtml(formatTime12h(rec.startTime))} – ${escapeHtml(formatTime12h(rec.endTime))}</div>
              <div style="font-size:12px;color:var(--muted-light);margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(rec.address)}</div>
            </div>
          </div>

          <div style="display:flex;flex-wrap:wrap;justify-content:center;gap:12px;">
            <button type="button" class="btn btn-primary btn-lg" data-nav="verify">${ICONS.shield} Open Verification Queue</button>
            <button type="button" class="btn btn-outline btn-lg" id="serve-reset-btn">Add Another Food Drive</button>
          </div>
        </div>
      </div>`;
  }

  return `
    <div class="container-narrow page-pad">
      <div style="text-align:center;max-width:600px;margin:0 auto;">
        <span class="badge badge-amber">${ICONS.heart} Serve Free Food</span>
        <h1 style="margin-top:10px;font-size:clamp(28px,3.5vw,38px);font-weight:800;">Pin your food spot in 3 easy steps</h1>
        <p style="margin-top:8px;font-size:14.5px;color:var(--muted);">We ask for your real location, meal details, and food photos so people in need can trust every pin they visit.</p>
      </div>

      <div class="stepper">
        ${[
          { num: 1, label: 'Location' },
          { num: 2, label: 'Food & Timings' },
          { num: 3, label: 'Photos & Verify' },
        ]
          .map(
            (st, i) => `
              <button type="button" class="stepper-btn ${s.step === st.num ? 'active' : s.step > st.num ? 'done' : ''}" data-go-step="${st.num}">
                <span class="stepper-num">${s.step > st.num ? '✓' : st.num}</span>
                <span>${st.label}</span>
              </button>
              ${i < 2 ? `<div class="stepper-line"></div>` : ''}`
          )
          .join('')}
      </div>

      ${s.error ? `<div class="alert-error"><span>⚠</span><span>${escapeHtml(s.error)}</span></div>` : ''}

      <div class="surface-card">
        ${
          s.step === 1
            ? `<div class="form-section">
                <div>
                  <h2 style="font-size:21px;font-weight:800;">Where are you serving free food?</h2>
                  <p style="font-size:13.5px;color:var(--muted);margin-top:4px;">Search your area, tap <strong>Use My Location</strong>, or click directly on the real map below to drop your pin.</p>
                </div>

                ${locationSearchHtml('serve', 'Search street, temple, landmark, or area...', s.address, false)}

                <div id="serve-map" style="height:370px;width:100%;"></div>

                <div>
                  <label class="form-label" for="serve-address">Exact Street Address / Landmark <span class="req">*</span></label>
                  <input type="text" id="serve-address" class="form-input" value="${escapeHtml(s.address)}" placeholder="e.g., Outside City Park Gate 2, near Bus Stop" />
                  <div id="serve-gps-readout" style="margin-top:6px;font-size:12px;font-weight:600;color:var(--forest-text);">
                    ${s.pickedLocation ? `✓ Real pin placed at GPS ${s.pickedLocation.lat.toFixed(5)}, ${s.pickedLocation.lng.toFixed(5)}` : ''}
                  </div>
                </div>

                <div class="form-footer" style="justify-content:flex-end;">
                  <button type="button" class="btn btn-primary btn-lg" id="serve-next-1">Next: Food &amp; Timings ${ICONS.arrowRight}</button>
                </div>
              </div>`
            : s.step === 2
            ? `<div class="form-section">
                <div>
                  <h2 style="font-size:21px;font-weight:800;">Tell us about the food, timings &amp; organizer</h2>
                  <p style="font-size:13.5px;color:var(--muted);margin-top:4px;">Clear details help people know what to expect before walking to your spot.</p>
                </div>

                <div>
                  <label class="form-label">Type of food you are serving <span class="req">*</span></label>
                  <div style="display:flex;flex-wrap:wrap;gap:8px;">
                    ${FOOD_TYPES.map((t) => {
                      const active = s.foodTypes.includes(t);
                      return `<button type="button" class="chip-btn ${active ? 'active-green' : ''}" data-toggle-food="${escapeHtml(t)}">${active ? '✓ ' : ''}${escapeHtml(t)}</button>`;
                    }).join('')}
                  </div>
                </div>

                <div class="form-grid-2">
                  <div>
                    <label class="form-label" for="serve-title">Short Title <span style="font-weight:400;color:var(--muted-light);">(optional)</span></label>
                    <input type="text" id="serve-title" class="form-input" value="${escapeHtml(s.title)}" placeholder="e.g., Sunday Hot Dal & Rice Drive" />
                  </div>
                  <div>
                    <label class="form-label" for="serve-meals">Approx. Meals Available</label>
                    <input type="number" id="serve-meals" class="form-input" min="1" max="10000" value="${escapeHtml(s.approxMeals)}" placeholder="100" />
                  </div>
                </div>

                <div>
                  <label class="form-label" for="serve-desc">What exact food items are being served?</label>
                  <input type="text" id="serve-desc" class="form-input" value="${escapeHtml(s.foodDescription)}" placeholder="e.g., Steamed rice, yellow dal, 2 rotis, mixed veg, and water" />
                </div>

                <div>
                  <label class="form-label" for="serve-why">Why are you serving this food? <span class="req">*</span></label>
                  <textarea id="serve-why" class="form-textarea" rows="3" placeholder="Share briefly why you are hosting this food drive...">${escapeHtml(s.whyServing)}</textarea>
                  <div style="margin-top:8px;display:flex;flex-wrap:wrap;gap:6px;">
                    ${WHY_SUGGESTIONS.map(
                      (w) => `<button type="button" class="chip-btn" style="font-size:11px;" data-why-chip="${escapeHtml(w)}">+ ${escapeHtml(w)}</button>`
                    ).join('')}
                  </div>
                </div>

                <div class="form-box">
                  <div style="font-size:13.5px;font-weight:800;margin-bottom:10px;">Serving Timings <span class="req">*</span></div>
                  <div class="form-grid-4">
                    <div>
                      <label class="form-label" style="font-size:12px;" for="serve-schedule">Frequency</label>
                      <select id="serve-schedule" class="form-select">
                        ${SCHEDULE_TYPES.map((t) => `<option value="${escapeHtml(t)}" ${s.scheduleType === t ? 'selected' : ''}>${escapeHtml(t)}</option>`).join('')}
                      </select>
                    </div>
                    <div>
                      <label class="form-label" style="font-size:12px;" for="serve-date">Date</label>
                      <input type="date" id="serve-date" class="form-input" value="${escapeHtml(s.serveDate)}" />
                    </div>
                    <div>
                      <label class="form-label" style="font-size:12px;" for="serve-start">Start Time</label>
                      <input type="time" id="serve-start" class="form-input" value="${escapeHtml(s.startTime)}" />
                    </div>
                    <div>
                      <label class="form-label" style="font-size:12px;" for="serve-end">End Time</label>
                      <input type="time" id="serve-end" class="form-input" value="${escapeHtml(s.endTime)}" />
                    </div>
                  </div>
                </div>

                <div class="form-box">
                  <div style="font-size:13.5px;font-weight:800;margin-bottom:10px;">Who is serving it? <span class="req">*</span></div>
                  <div class="form-grid-3">
                    <div>
                      <label class="form-label" style="font-size:12px;" for="serve-org-name">Name / Organization</label>
                      <input type="text" id="serve-org-name" class="form-input" value="${escapeHtml(s.servedBy)}" placeholder="e.g., Hope Kitchen / Sharma Family" />
                    </div>
                    <div>
                      <label class="form-label" style="font-size:12px;" for="serve-org-type">Type</label>
                      <select id="serve-org-type" class="form-select">
                        ${ORGANIZER_TYPES.map((t) => `<option value="${escapeHtml(t)}" ${s.organizerType === t ? 'selected' : ''}>${escapeHtml(t)}</option>`).join('')}
                      </select>
                    </div>
                    <div>
                      <label class="form-label" style="font-size:12px;" for="serve-phone">Contact Phone (optional)</label>
                      <input type="tel" id="serve-phone" class="form-input" value="${escapeHtml(s.contactPhone)}" placeholder="+91 98XXX XXXXX" />
                    </div>
                  </div>
                </div>

                <div class="form-footer">
                  <button type="button" class="btn btn-outline btn-lg" id="serve-back-2">${ICONS.arrowLeft} Back</button>
                  <button type="button" class="btn btn-primary btn-lg" id="serve-next-2">Next: Upload Photos ${ICONS.arrowRight}</button>
                </div>
              </div>`
            : `<div class="form-section">
                <div>
                  <h2 style="font-size:21px;font-weight:800;">Upload real photos of the food for verification</h2>
                  <p style="font-size:13.5px;color:var(--muted);margin-top:4px;">At least <strong>1 clear photo</strong> of the actual food is required. Foodtron checks every photo before showing the spot on the public map.</p>
                </div>

                <div class="dropzone" id="serve-dropzone">
                  <input type="file" id="serve-file-input" accept="image/*" multiple style="display:none;" />
                  <div class="dropzone-icon">${ICONS.upload}</div>
                  <div style="font-family:'Plus Jakarta Sans',sans-serif;font-weight:800;font-size:14.5px;">Click to upload food photos or drag &amp; drop here</div>
                  <p style="font-size:12px;color:var(--muted-light);margin-top:4px;">JPG, PNG, or WebP · Up to 5 photos (max 8 MB each) · Phone camera photos work great</p>
                </div>

                ${
                  s.photos.length
                    ? `<div>
                        <div style="font-size:12.5px;font-weight:700;color:var(--forest-text);margin-bottom:8px;">
                          ${s.photos.length} photo${s.photos.length === 1 ? '' : 's'} ready for verification
                        </div>
                        <div class="preview-grid">
                          ${s.photos
                            .map(
                              (p, idx) => `
                                <div class="preview-tile">
                                  <img src="${p.preview}" alt="Uploaded food ${idx + 1}" />
                                  <button type="button" class="preview-remove" data-remove-photo="${idx}" aria-label="Remove">×</button>
                                </div>`
                            )
                            .join('')}
                        </div>
                      </div>`
                    : ''
                }

                <div class="form-box form-grid-2" style="font-size:12.5px;">
                  <div><span style="color:var(--muted-light);font-weight:600;">Food:</span> <strong>${escapeHtml(s.foodTypes.join(', '))}</strong></div>
                  <div><span style="color:var(--muted-light);font-weight:600;">Timings:</span> <strong>${escapeHtml(formatTime12h(s.startTime))} – ${escapeHtml(formatTime12h(s.endTime))}</strong> (${escapeHtml(s.scheduleType)})</div>
                  <div><span style="color:var(--muted-light);font-weight:600;">Served by:</span> <strong>${escapeHtml(s.servedBy)}</strong> (${escapeHtml(s.organizerType)})</div>
                  <div style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;"><span style="color:var(--muted-light);font-weight:600;">Where:</span> <strong>${escapeHtml(s.address)}</strong></div>
                </div>

                <label class="pledge-box">
                  <input type="checkbox" id="serve-pledge" ${s.safetyPledge ? 'checked' : ''} />
                  <span><strong>Foodtron Verification &amp; Safety Pledge:</strong> I confirm these are real photos of the food being served, the food is fresh, clean, safely handled, and offered <strong>100% free of charge</strong>.</span>
                </label>

                <div class="form-footer">
                  <button type="button" class="btn btn-outline btn-lg" id="serve-back-3">${ICONS.arrowLeft} Back</button>
                  <button type="button" class="btn btn-amber btn-lg" id="serve-submit-btn" ${s.submitting ? 'disabled' : ''}>
                    ${ICONS.shield}
                    <span>${s.submitting ? 'Submitting...' : 'Submit for Verification'}</span>
                  </button>
                </div>
              </div>`
        }
      </div>
    </div>`;
}

function getVerifyChecks(id) {
  return (
    state.verify.checks[id] || {
      photosAuthentic: true,
      locationValid: true,
      timingsClear: true,
      hygienePledge: true,
    }
  );
}

function renderVerify() {
  if (!state.auth.accessToken || !state.auth.user) {
    return `
      <div class="container-narrow page-pad" style="padding-top:44px;">
        <div class="surface-card" style="max-width:460px;margin:0 auto;padding:34px 28px;">
          <div style="text-align:center;margin-bottom:22px;">
            <div style="width:54px;height:54px;border-radius:16px;background:var(--forest-badge);color:var(--forest);display:flex;align-items:center;justify-content:center;margin:0 auto 14px;">
              ${ICONS.shield}
            </div>
            <span class="badge badge-green">Protected Moderator Access</span>
            <h1 style="margin-top:10px;font-size:25px;font-weight:800;">Verifier Sign In</h1>
            <p style="margin-top:6px;font-size:13.5px;color:var(--muted);line-height:1.5;">
              Sign in with your Supabase Auth verifier account to review food photos, approve drives, and manage submissions.
            </p>
          </div>

          ${
            state.auth.loginError
              ? `<div class="alert-error"><span>⚠</span><span>${escapeHtml(state.auth.loginError)}</span></div>`
              : ''
          }

          <form id="verifier-login-form" class="form-section" style="gap:14px;">
            <div>
              <label class="form-label" for="v-login-email">Email</label>
              <input type="email" id="v-login-email" class="form-input" value="${escapeHtml(state.auth.loginEmail)}" placeholder="verifier@example.com" required autocomplete="username" />
            </div>
            <div>
              <label class="form-label" for="v-login-password">Password</label>
              <input type="password" id="v-login-password" class="form-input" value="${escapeHtml(state.auth.loginPassword)}" placeholder="Enter your password" required autocomplete="current-password" />
            </div>
            <button type="submit" class="btn btn-primary btn-lg" style="width:100%;" ${state.auth.loggingIn ? 'disabled' : ''}>
              ${ICONS.shield}
              <span>${state.auth.loggingIn ? 'Signing in...' : 'Sign In to Verify Queue'}</span>
            </button>
          </form>

          <div class="form-box" style="margin-top:20px;font-size:12px;color:var(--muted);line-height:1.55;">
            <strong style="color:var(--ink);">First time setting up a verifier?</strong><br/>
            Create a user in <strong>Supabase Auth → Users</strong> and set <code style="background:#fff;padding:1px 5px;border-radius:4px;border:1px solid var(--line);">app_metadata.role = "verifier"</code>. Row Level Security strictly blocks non-verifier accounts from reading pending rows or approving drives.
          </div>
        </div>
      </div>`;
  }

  const v = state.verify;
  const counts = {
    pending: v.items.filter((i) => i.status === 'pending').length,
    verified: v.items.filter((i) => i.status === 'verified').length,
    rejected: v.items.filter((i) => i.status === 'rejected').length,
  };
  const visible = v.items.filter((i) => i.status === v.tab);

  return `
    <div class="container page-pad">
      <div class="find-top-row" style="margin-bottom:6px;">
        <div>
          <div style="display:inline-flex;align-items:center;gap:6px;font-size:11.5px;font-weight:800;color:var(--forest);text-transform:uppercase;letter-spacing:0.05em;">
            ${ICONS.shield} Trust &amp; Photo Verification Console · Supabase RLS
          </div>
          <h1 style="font-size:clamp(26px,3vw,34px);font-weight:800;margin-top:3px;">Verify Food Submissions</h1>
          <p style="margin-top:4px;font-size:14px;color:var(--muted);">Inspect uploaded food photos, pinned locations, and organizer details before publishing to the live 20 km map.</p>
        </div>

        <div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px;">
          <div style="display:flex;align-items:center;gap:8px;background:#fff;border:1px solid var(--line);border-radius:12px;padding:8px 12px;">
            <span style="font-size:12px;font-weight:700;color:var(--muted-light);">Reviewer:</span>
            <input type="text" id="verifier-name-input" value="${escapeHtml(v.verifierName)}" style="border:none;font-size:12.5px;font-weight:700;color:var(--ink);width:130px;outline:none;" />
          </div>
          <button type="button" class="btn btn-outline btn-sm" id="verifier-logout-btn" title="${escapeHtml(state.auth.user.email)}">
            Sign Out
          </button>
        </div>
      </div>
      <div style="font-size:12px;color:var(--muted-light);margin-bottom:10px;">
        Signed in as <strong style="color:var(--ink);">${escapeHtml(state.auth.user.email)}</strong>
      </div>

      ${
        v.banner
          ? `<div class="alert-success">
              <span>✓ ${escapeHtml(v.banner)}</span>
              <button type="button" id="close-verify-banner" style="background:none;border:none;font-weight:800;color:var(--forest-text);font-size:16px;">×</button>
            </div>`
          : ''
      }

      <div class="verify-tabs">
        ${[
          { id: 'pending', label: 'Pending Review', badgeClass: 'badge-amber' },
          { id: 'verified', label: 'Verified & Live', badgeClass: 'badge-green' },
          { id: 'rejected', label: 'Rejected', badgeClass: 'badge-red' },
        ]
          .map(
            (t) => `
              <button type="button" class="verify-tab ${v.tab === t.id ? 'active' : ''}" data-verify-tab="${t.id}">
                <span>${t.label}</span>
                <span class="badge ${v.tab === t.id ? '' : t.badgeClass}" style="${v.tab === t.id ? 'background:rgba(255,255,255,0.22);color:#fff;' : ''}padding:2px 8px;font-size:11.5px;">${counts[t.id]}</span>
              </button>`
          )
          .join('')}
      </div>

      ${
        v.loading
          ? `<div class="empty-card"><p style="color:var(--muted);">Loading submissions...</p></div>`
          : visible.length === 0
          ? `<div class="empty-card">
              <div class="empty-icon" style="background:var(--forest-badge);color:var(--forest);">✓</div>
              <h3 style="font-size:19px;font-weight:800;">No submissions in this tab</h3>
              <p style="margin-top:6px;font-size:13.5px;color:var(--muted);">${v.tab === 'pending' ? 'All caught up! New food drives submitted through Serve Food will appear here.' : 'Nothing to show here yet.'}</p>
            </div>`
          : visible
              .map((item) => {
                const checks = getVerifyChecks(item.id);
                const allOk = Object.values(checks).every(Boolean);
                const busy = v.busyId === item.id;
                const photos = item.photos?.length ? item.photos : ['/images/meal-langar.jpg'];
                return `
                  <article class="verify-card">
                    <div class="verify-media">
                      <div>
                        <div class="info-tile-label" style="margin-bottom:8px;">Uploaded Food Photos (${photos.length})</div>
                        <div class="verify-photo-grid">
                          ${photos
                            .map(
                              (p, idx) => `
                                <button type="button" class="verify-photo-btn ${photos.length === 1 && idx === 0 ? 'single' : ''}" data-zoom="${escapeHtml(p)}">
                                  <img src="${escapeHtml(p)}" alt="Food photo ${idx + 1}" />
                                  <span class="verify-photo-zoom">Zoom</span>
                                </button>`
                            )
                            .join('')}
                        </div>
                      </div>
                      <div>
                        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
                          <span class="info-tile-label">Pinned Location</span>
                          <a href="${googleMapsViewUrl(item.lat, item.lng)}" target="_blank" rel="noopener noreferrer" style="font-size:11.5px;font-weight:700;color:var(--forest);text-decoration:none;">Google Maps ↗</a>
                        </div>
                        <div id="verify-map-${escapeHtml(item.id)}" style="height:175px;width:100%;"></div>
                      </div>
                    </div>

                    <div class="verify-body">
                      <div style="display:flex;flex-direction:column;gap:12px;">
                        <div style="display:flex;flex-wrap:wrap;justify-content:space-between;gap:8px;">
                          <div style="display:flex;flex-wrap:wrap;gap:6px;">
                            ${(item.foodTypes || [])
                              .map((t) => `<span class="badge badge-neutral" style="color:var(--forest);font-weight:700;">${escapeHtml(t)}</span>`)
                              .join('')}
                          </div>
                          <span style="font-family:monospace;font-size:11.5px;color:var(--muted-light);">ID: ${escapeHtml(item.id)}</span>
                        </div>

                        <div>
                          <h2 style="font-size:20px;font-weight:800;">${escapeHtml(item.title)}</h2>
                          ${item.foodDescription ? `<p style="margin-top:4px;font-size:13.5px;color:var(--ink-soft);">${escapeHtml(item.foodDescription)}</p>` : ''}
                        </div>

                        <div class="info-grid-2">
                          <div class="info-tile">
                            <div class="info-tile-label">Timings</div>
                            <div class="info-tile-value" style="font-size:13px;">${escapeHtml(formatTime12h(item.startTime))} – ${escapeHtml(formatTime12h(item.endTime))}</div>
                            <div class="info-tile-sub">${escapeHtml(item.scheduleType)} · ${escapeHtml(item.serveDate)}</div>
                          </div>
                          <div class="info-tile">
                            <div class="info-tile-label">Served By</div>
                            <div class="info-tile-value" style="font-size:13px;">${escapeHtml(item.servedBy)}</div>
                            <div class="info-tile-sub">${escapeHtml(item.organizerType)}${item.contactPhone ? ` · ${escapeHtml(item.contactPhone)}` : ''}</div>
                          </div>
                        </div>

                        <div style="border:1px solid var(--line);border-radius:13px;padding:10px 13px;font-size:12.5px;">
                          <div style="font-weight:800;color:var(--saffron);margin-bottom:3px;">Why They Are Serving</div>
                          <div style="color:var(--ink-soft);line-height:1.5;">${escapeHtml(item.whyServing)}</div>
                        </div>

                        <div style="font-size:12.5px;color:var(--muted);display:flex;align-items:flex-start;gap:6px;">
                          <span style="color:var(--forest);margin-top:2px;">${ICONS.pin}</span>
                          <span>${escapeHtml(item.address)}</span>
                        </div>

                        ${
                          item.status === 'pending'
                            ? `<div class="checklist-box">
                                <div class="info-tile-label" style="color:var(--saffron-text);">Verification Checklist</div>
                                <div class="checklist-grid">
                                  ${[
                                    { key: 'photosAuthentic', label: 'Real & clear food photo(s)' },
                                    { key: 'locationValid', label: 'Valid physical map location' },
                                    { key: 'timingsClear', label: 'Clear timings & organizer' },
                                    { key: 'hygienePledge', label: 'Safety & free-service pledge' },
                                  ]
                                    .map(
                                      (c) => `
                                        <label class="checklist-item">
                                          <input type="checkbox" data-chk-id="${escapeHtml(item.id)}" data-chk-key="${c.key}" ${checks[c.key] ? 'checked' : ''} />
                                          <span>${c.label}</span>
                                        </label>`
                                    )
                                    .join('')}
                                </div>
                                <textarea class="form-textarea" rows="2" style="font-size:12px;padding:8px 10px;" data-note-id="${escapeHtml(item.id)}" placeholder="Optional reviewer note (e.g., fresh meal tray confirmed)...">${escapeHtml(v.notes[item.id] || '')}</textarea>
                              </div>`
                            : item.verification
                            ? `<div class="info-tile" style="font-size:12px;color:var(--muted);">
                                Reviewed by <strong style="color:var(--ink);">${escapeHtml(item.verification.verifiedBy)}</strong> on ${escapeHtml(formatDate(item.verification.verifiedAt))}${item.verification.note ? ` — “${escapeHtml(item.verification.note)}”` : ''}
                              </div>`
                            : ''
                        }
                      </div>

                      <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px;padding-top:14px;border-top:1px solid #f2ece1;">
                        <div style="display:flex;flex-wrap:wrap;gap:8px;">
                          ${
                            item.status !== 'verified'
                              ? `<button type="button" class="btn btn-primary btn-sm" data-verify-action="approve" data-item-id="${escapeHtml(item.id)}" ${busy || (item.status === 'pending' && !allOk) ? 'disabled' : ''}>✓ Approve &amp; Publish Live</button>`
                              : ''
                          }
                          ${
                            item.status !== 'rejected'
                              ? `<button type="button" class="btn btn-danger btn-sm" data-verify-action="reject" data-item-id="${escapeHtml(item.id)}" ${busy ? 'disabled' : ''}>✕ Reject</button>`
                              : ''
                          }
                          ${
                            item.status !== 'pending'
                              ? `<button type="button" class="btn btn-outline btn-sm" data-verify-action="pending" data-item-id="${escapeHtml(item.id)}" ${busy ? 'disabled' : ''}>↺ Re-review</button>`
                              : ''
                          }
                        </div>
                        <button type="button" class="btn btn-ghost btn-sm" data-delete-id="${escapeHtml(item.id)}" ${busy ? 'disabled' : ''}>
                          ${ICONS.trash} Delete
                        </button>
                      </div>
                    </div>
                  </article>`;
              })
              .join('')
      }
    </div>`;
}

// ---------- MASTER RENDER ----------
function render() {
  destroyMaps();

  const navItems = [
    { id: 'home', label: 'Home', icon: ICONS.home },
    { id: 'find', label: 'Find Food', icon: ICONS.search },
    { id: 'serve', label: 'Serve Food', icon: ICONS.heart },
    { id: 'verify', label: 'Verify', icon: ICONS.shield, badge: state.stats.pendingCount || null },
  ];

  const pageBody =
    state.page === 'home'
      ? renderHome()
      : state.page === 'find'
      ? renderFind()
      : state.page === 'serve'
      ? renderServe()
      : renderVerify();

  const appEl = document.getElementById('app');
  appEl.innerHTML = `
    <div class="app-shell">
      <header class="site-header">
        <div class="container-wide header-inner">
          <button type="button" class="brand-btn" data-nav="home">${logoHtml(false)}</button>

          <nav class="nav-pills" aria-label="Main navigation">
            ${navItems
              .map((n) => {
                const activeClass =
                  state.page === n.id ? (n.id === 'serve' ? 'active-serve' : 'active') : '';
                return `<button type="button" class="nav-btn ${activeClass}" data-nav="${n.id}">
                  ${n.icon}
                  <span>${n.label}</span>
                  ${n.badge ? `<span class="nav-badge">${n.badge}</span>` : ''}
                </button>`;
              })
              .join('')}
          </nav>

          <button type="button" class="header-cta" data-nav="find">Find Meals (20 km)</button>

          <button type="button" class="mobile-menu-btn" id="mobile-menu-toggle" aria-label="Menu">
            ${state.mobileMenuOpen ? '×' : ICONS.menu}
          </button>
        </div>

        <div class="mobile-drawer ${state.mobileMenuOpen ? 'open' : ''}">
          ${navItems
            .map(
              (n) => `<button type="button" class="nav-btn ${state.page === n.id ? 'active' : ''}" data-nav="${n.id}">
                <span style="display:inline-flex;align-items:center;gap:8px;">${n.icon} ${n.label}</span>
                ${n.badge ? `<span class="nav-badge">${n.badge} pending</span>` : ''}
              </button>`
            )
            .join('')}
        </div>
      </header>

      <main class="main-content">${pageBody}</main>

      <footer class="site-footer">
        <div class="container footer-inner">
          <div style="display:inline-flex;align-items:center;gap:10px;">${logoHtml(true)}</div>
          <div class="footer-links">
            <button type="button" data-nav="find">Find Free Food</button>
            <button type="button" data-nav="serve">Serve Free Food</button>
            <button type="button" data-nav="verify">Verify Submissions</button>
          </div>
          <p class="footer-note" style="display:inline-flex;align-items:center;gap:6px;">
            <span style="width:7px;height:7px;border-radius:999px;background:#16a34a;display:inline-block;"></span>
            Supabase Postgres + PostGIS · Storage · Auth
          </p>
        </div>
      </footer>
    </div>`;

  // Global navigation bindings
  appEl.querySelectorAll('[data-nav]').forEach((btn) => {
    btn.addEventListener('click', () => navigate(btn.getAttribute('data-nav')));
  });
  document.getElementById('mobile-menu-toggle')?.addEventListener('click', () => {
    state.mobileMenuOpen = !state.mobileMenuOpen;
    render();
  });

  // Page-specific bindings & real map initialization
  if (state.page === 'home') {
    const mapEl = document.getElementById('home-map');
    const handle = mountFoodtronMap(mapEl, {
      center: DEFAULT_CENTER,
      zoom: 12,
      listings: state.verifiedAll,
      onOpenDetail: openDetailModal,
    });
    if (handle) activeMaps.push(handle);
  }

  if (state.page === 'find') {
    bindLocationSearch('find', (loc) => {
      state.find.location = loc;
      fetchFindListings();
    });

    appEl.querySelectorAll('[data-radius]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.find.radiusKm = Number(btn.getAttribute('data-radius'));
        fetchFindListings();
      });
    });

    document.getElementById('toggle-open-now')?.addEventListener('click', () => {
      state.find.openNow = !state.find.openNow;
      fetchFindListings();
    });

    appEl.querySelectorAll('[data-food-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.find.foodFilter = btn.getAttribute('data-food-filter');
        fetchFindListings();
      });
    });

    appEl.querySelectorAll('[data-mobile-view]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.find.mobileView = btn.getAttribute('data-mobile-view');
        render();
      });
    });

    document.getElementById('clear-filters-btn')?.addEventListener('click', () => {
      state.find.foodFilter = 'All';
      state.find.openNow = false;
      fetchFindListings();
    });

    document.getElementById('jump-delhi-btn')?.addEventListener('click', () => {
      state.find.location = { ...DEFAULT_CENTER };
      fetchFindListings();
    });

    appEl.querySelectorAll('[data-select-card]').forEach((card) => {
      card.addEventListener('click', () => {
        const id = card.getAttribute('data-select-card');
        state.find.selectedId = id;
        appEl.querySelectorAll('[data-select-card]').forEach((c) => c.classList.remove('selected'));
        card.classList.add('selected');
        findMapHandle?.focusPin(id);
      });
    });

    appEl.querySelectorAll('[data-open-detail]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        openDetailModal(btn.getAttribute('data-open-detail'));
      });
    });

    appEl.querySelectorAll('[data-stop-prop]').forEach((a) => {
      a.addEventListener('click', (e) => e.stopPropagation());
    });

    const findMapEl = document.getElementById('find-map');
    if (findMapEl) {
      findMapHandle = mountFoodtronMap(findMapEl, {
        center: state.find.location,
        userLocation: state.find.location,
        radiusKm: state.find.radiusKm,
        fitToRadius: true,
        listings: state.find.listings,
        selectedId: state.find.selectedId,
        onSelectListing: (id) => {
          state.find.selectedId = id;
          appEl.querySelectorAll('[data-select-card]').forEach((c) => {
            c.classList.toggle('selected', c.getAttribute('data-select-card') === id);
          });
        },
        onOpenDetail: openDetailModal,
      });
      if (findMapHandle) activeMaps.push(findMapHandle);
    }
  }

  if (state.page === 'serve') {
    bindServeEvents(appEl);
  }

  if (state.page === 'verify') {
    bindVerifyEvents(appEl);
  }
}

function bindServeEvents(appEl) {
  const s = state.serve;

  document.getElementById('serve-reset-btn')?.addEventListener('click', () => {
    state.serve = {
      step: 1,
      pickedLocation: null,
      address: '',
      city: '',
      foodTypes: ['Hot Meal', 'Vegetarian'],
      title: '',
      foodDescription: '',
      whyServing: '',
      scheduleType: 'Today Only',
      serveDate: new Date().toISOString().slice(0, 10),
      startTime: '12:00',
      endTime: '14:30',
      approxMeals: '100',
      servedBy: '',
      organizerType: 'Individual / Family',
      contactPhone: '',
      photos: [],
      safetyPledge: false,
      error: '',
      submitting: false,
      submitted: null,
    };
    render();
  });

  appEl.querySelectorAll('[data-go-step]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = Number(btn.getAttribute('data-go-step'));
      if (target < s.step) {
        s.step = target;
        s.error = '';
        render();
      }
    });
  });

  if (s.step === 1) {
    const addrInput = document.getElementById('serve-address');
    const readout = document.getElementById('serve-gps-readout');

    addrInput?.addEventListener('input', () => {
      s.address = addrInput.value;
    });

    async function handlePinChosen(loc, skipReverse = false) {
      s.pickedLocation = { lat: loc.lat, lng: loc.lng };
      s.error = '';
      if (readout) {
        readout.textContent = `✓ Real pin placed at GPS ${loc.lat.toFixed(5)}, ${loc.lng.toFixed(5)}`;
      }
      if (skipReverse && loc.label) {
        s.address = loc.label;
        s.city = loc.city || '';
        if (addrInput) addrInput.value = s.address;
        serveMapHandle?.setDropPin(loc.lat, loc.lng);
        return;
      }
      try {
        const res = await fetch(`/api/reverse-geocode?lat=${loc.lat}&lng=${loc.lng}`);
        if (res.ok) {
          const data = await res.json();
          s.address = data.displayName || `${loc.lat.toFixed(5)}, ${loc.lng.toFixed(5)}`;
          s.city = data.city || '';
          if (addrInput) addrInput.value = s.address;
        }
      } catch {
        s.address = `${loc.lat.toFixed(5)}, ${loc.lng.toFixed(5)}`;
        if (addrInput) addrInput.value = s.address;
      }
    }

    bindLocationSearch('serve', (loc) => handlePinChosen(loc, true));

    const mapEl = document.getElementById('serve-map');
    if (mapEl) {
      serveMapHandle = mountFoodtronMap(mapEl, {
        center: s.pickedLocation || DEFAULT_CENTER,
        zoom: s.pickedLocation ? 15 : 12,
        pickerMode: true,
        pickedLocation: s.pickedLocation,
        onPickLocation: (coords) => handlePinChosen(coords, false),
      });
      if (serveMapHandle) activeMaps.push(serveMapHandle);
    }

    document.getElementById('serve-next-1')?.addEventListener('click', () => {
      if (!s.pickedLocation) {
        s.error = 'Please click on the map, search your address, or use GPS to pin your real location.';
        render();
        return;
      }
      if (!s.address.trim()) {
        s.error = 'Please confirm your street address or landmark.';
        render();
        return;
      }
      s.error = '';
      s.step = 2;
      render();
    });
  }

  if (s.step === 2) {
    appEl.querySelectorAll('[data-toggle-food]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const val = btn.getAttribute('data-toggle-food');
        if (s.foodTypes.includes(val)) {
          s.foodTypes = s.foodTypes.filter((t) => t !== val);
        } else {
          s.foodTypes.push(val);
        }
        render();
      });
    });

    const syncVal = (id, key) => {
      const el = document.getElementById(id);
      el?.addEventListener('input', () => {
        s[key] = el.value;
      });
    };
    syncVal('serve-title', 'title');
    syncVal('serve-meals', 'approxMeals');
    syncVal('serve-desc', 'foodDescription');
    syncVal('serve-why', 'whyServing');
    syncVal('serve-schedule', 'scheduleType');
    syncVal('serve-date', 'serveDate');
    syncVal('serve-start', 'startTime');
    syncVal('serve-end', 'endTime');
    syncVal('serve-org-name', 'servedBy');
    syncVal('serve-org-type', 'organizerType');
    syncVal('serve-phone', 'contactPhone');

    appEl.querySelectorAll('[data-why-chip]').forEach((btn) => {
      btn.addEventListener('click', () => {
        s.whyServing = btn.getAttribute('data-why-chip');
        const el = document.getElementById('serve-why');
        if (el) el.value = s.whyServing;
      });
    });

    document.getElementById('serve-back-2')?.addEventListener('click', () => {
      s.error = '';
      s.step = 1;
      render();
    });

    document.getElementById('serve-next-2')?.addEventListener('click', () => {
      if (!s.foodTypes.length) {
        s.error = 'Please choose at least one type of food.';
        render();
        return;
      }
      if (s.whyServing.trim().length < 10) {
        s.error = 'Please briefly explain why you are serving (at least 10 characters).';
        render();
        return;
      }
      if (!s.startTime || !s.endTime) {
        s.error = 'Please enter both start and end serving timings.';
        render();
        return;
      }
      if (s.servedBy.trim().length < 2) {
        s.error = 'Please enter who is serving the food.';
        render();
        return;
      }
      s.error = '';
      s.step = 3;
      render();
    });
  }

  if (s.step === 3) {
    const dropzone = document.getElementById('serve-dropzone');
    const fileInput = document.getElementById('serve-file-input');

    function addFiles(fileList) {
      const incoming = Array.from(fileList || []);
      const imgs = incoming.filter((f) => f.type.startsWith('image/'));
      if (imgs.length !== incoming.length) {
        s.error = 'Only image files (JPG, PNG, WebP) are allowed as food photos.';
      } else {
        s.error = '';
      }
      const slots = 5 - s.photos.length;
      if (slots <= 0) {
        s.error = 'You can upload up to 5 food photos.';
        render();
        return;
      }
      imgs.slice(0, slots).forEach((file) => {
        s.photos.push({ file, preview: URL.createObjectURL(file) });
      });
      render();
    }

    dropzone?.addEventListener('click', () => fileInput?.click());
    fileInput?.addEventListener('change', () => addFiles(fileInput.files));
    dropzone?.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropzone.classList.add('drag');
    });
    dropzone?.addEventListener('dragleave', () => dropzone.classList.remove('drag'));
    dropzone?.addEventListener('drop', (e) => {
      e.preventDefault();
      dropzone.classList.remove('drag');
      addFiles(e.dataTransfer.files);
    });

    appEl.querySelectorAll('[data-remove-photo]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const idx = Number(btn.getAttribute('data-remove-photo'));
        const [rem] = s.photos.splice(idx, 1);
        if (rem?.preview) URL.revokeObjectURL(rem.preview);
        render();
      });
    });

    document.getElementById('serve-pledge')?.addEventListener('change', (e) => {
      s.safetyPledge = e.target.checked;
    });

    document.getElementById('serve-back-3')?.addEventListener('click', () => {
      s.error = '';
      s.step = 2;
      render();
    });

    document.getElementById('serve-submit-btn')?.addEventListener('click', async () => {
      if (!s.photos.length) {
        s.error = 'Please upload at least one clear photo of the food for verification.';
        render();
        return;
      }
      if (!s.safetyPledge) {
        s.error = 'Please confirm the hygiene and free-service pledge before submitting.';
        render();
        return;
      }

      s.submitting = true;
      s.error = '';
      render();

      try {
        const fd = new FormData();
        fd.append('title', s.title.trim());
        fd.append('foodTypes', JSON.stringify(s.foodTypes));
        fd.append('foodDescription', s.foodDescription.trim());
        fd.append('whyServing', s.whyServing.trim());
        fd.append('scheduleType', s.scheduleType);
        fd.append('serveDate', s.serveDate);
        fd.append('startTime', s.startTime);
        fd.append('endTime', s.endTime);
        fd.append('approxMeals', s.approxMeals);
        fd.append('servedBy', s.servedBy.trim());
        fd.append('organizerType', s.organizerType);
        fd.append('contactPhone', s.contactPhone.trim());
        fd.append('address', s.address.trim());
        fd.append('city', s.city.trim());
        fd.append('lat', String(s.pickedLocation.lat));
        fd.append('lng', String(s.pickedLocation.lng));
        fd.append('safetyPledge', 'true');
        s.photos.forEach((p) => fd.append('photos', p.file));

        const res = await fetch('/api/listings', { method: 'POST', body: fd });
        const data = await res.json();
        if (!res.ok) {
          s.error = data.error || 'Submission failed. Please check all fields.';
          s.submitting = false;
          render();
          return;
        }
        s.submitted = data;
        s.submitting = false;
        await fetchStatsAndVerified();
        render();
      } catch {
        s.error = 'Could not reach server. Make sure Foodtron server is running.';
        s.submitting = false;
        render();
      }
    });
  }
}

function bindVerifyEvents(appEl) {
  // Login form when not signed in
  const loginForm = document.getElementById('verifier-login-form');
  if (loginForm) {
    const emailEl = document.getElementById('v-login-email');
    const pwEl = document.getElementById('v-login-password');
    emailEl?.addEventListener('input', () => (state.auth.loginEmail = emailEl.value));
    pwEl?.addEventListener('input', () => (state.auth.loginPassword = pwEl.value));
    loginForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      state.auth.loggingIn = true;
      state.auth.loginError = '';
      render();
      try {
        const res = await fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: state.auth.loginEmail.trim(),
            password: state.auth.loginPassword,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          state.auth.loginError = data.error || 'Could not sign in.';
          state.auth.loggingIn = false;
          render();
          return;
        }
        saveAuthSession(data);
        state.auth.loginPassword = '';
        state.auth.loggingIn = false;
        state.verify.verifierName = data.user.email.split('@')[0];
        await Promise.all([fetchStatsAndVerified(), fetchVerifyListings()]);
      } catch {
        state.auth.loginError = 'Could not reach server. Please try again.';
        state.auth.loggingIn = false;
        render();
      }
    });
    return;
  }

  const v = state.verify;

  document.getElementById('verifier-logout-btn')?.addEventListener('click', async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST', headers: authHeaders() });
    } catch {
      // ignore
    }
    clearAuthSession('');
    await fetchStatsAndVerified();
    render();
  });

  document.getElementById('verifier-name-input')?.addEventListener('input', (e) => {
    v.verifierName = e.target.value;
  });

  document.getElementById('close-verify-banner')?.addEventListener('click', () => {
    v.banner = '';
    render();
  });

  appEl.querySelectorAll('[data-verify-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      v.tab = btn.getAttribute('data-verify-tab');
      render();
    });
  });

  appEl.querySelectorAll('[data-zoom]').forEach((btn) => {
    btn.addEventListener('click', () => openLightbox(btn.getAttribute('data-zoom')));
  });

  appEl.querySelectorAll('[data-chk-id]').forEach((chk) => {
    chk.addEventListener('change', () => {
      const id = chk.getAttribute('data-chk-id');
      const key = chk.getAttribute('data-chk-key');
      const current = { ...getVerifyChecks(id), [key]: chk.checked };
      v.checks[id] = current;
      const approveBtn = appEl.querySelector(`[data-verify-action="approve"][data-item-id="${id}"]`);
      if (approveBtn) {
        approveBtn.disabled = !Object.values(current).every(Boolean);
      }
    });
  });

  appEl.querySelectorAll('[data-note-id]').forEach((ta) => {
    ta.addEventListener('input', () => {
      v.notes[ta.getAttribute('data-note-id')] = ta.value;
    });
  });

  appEl.querySelectorAll('[data-verify-action]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-item-id');
      const action = btn.getAttribute('data-verify-action');
      const item = v.items.find((i) => i.id === id);
      v.busyId = id;
      try {
        const res = await fetch(`/api/listings/${encodeURIComponent(id)}/verify`, {
          method: 'PATCH',
          headers: authHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            action,
            verifiedBy: v.verifierName || 'Foodtron Verifier',
            note: v.notes[id] || '',
            checks: getVerifyChecks(id),
          }),
        });
        if (res.status === 401 || res.status === 403) {
          clearAuthSession('Your session expired. Please sign in again.');
          render();
          return;
        }
        if (res.ok) {
          v.banner =
            action === 'approve'
              ? `"${item?.title}" is now Verified and live on the 20 km Find Food map!`
              : action === 'reject'
              ? `"${item?.title}" marked as Rejected.`
              : `"${item?.title}" moved back to Pending Review.`;
          await Promise.all([fetchStatsAndVerified(), fetchVerifyListings()]);
        }
      } finally {
        v.busyId = null;
        render();
      }
    });
  });

  appEl.querySelectorAll('[data-delete-id]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-delete-id');
      const item = v.items.find((i) => i.id === id);
      if (!window.confirm(`Delete "${item?.title}" permanently from Supabase?`)) return;
      v.busyId = id;
      try {
        const res = await fetch(`/api/listings/${encodeURIComponent(id)}`, {
          method: 'DELETE',
          headers: authHeaders(),
        });
        if (res.status === 401 || res.status === 403) {
          clearAuthSession('Your session expired. Please sign in again.');
          render();
          return;
        }
        if (res.ok) {
          v.banner = `Deleted "${item?.title}".`;
          await Promise.all([fetchStatsAndVerified(), fetchVerifyListings()]);
        }
      } finally {
        v.busyId = null;
        render();
      }
    });
  });

  // Mount mini real maps for visible cards
  v.items
    .filter((i) => i.status === v.tab)
    .forEach((item) => {
      const el = document.getElementById(`verify-map-${item.id}`);
      if (el) {
        const h = mountFoodtronMap(el, {
          center: { lat: item.lat, lng: item.lng },
          zoom: 14,
          listings: [item],
          showLayerSwitcher: false,
        });
        if (h) activeMaps.push(h);
      }
    });
}

// Initial boot
(async function boot() {
  render();
  await fetchStatsAndVerified();
  render();
})();
