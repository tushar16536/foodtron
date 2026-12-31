import {
  escapeHtml,
  formatDistance,
  formatTime12h,
  googleMapsDirectionsUrl,
  ICONS,
} from './utils.js';

const TILE_LAYERS = {
  street: {
    label: 'Street Map',
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '&copy; OpenStreetMap contributors',
    maxZoom: 19,
  },
  satellite: {
    label: 'Satellite',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Tiles &copy; Esri',
    maxZoom: 18,
  },
  terrain: {
    label: 'Terrain',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Tiles &copy; Esri',
    maxZoom: 18,
  },
};

function makeFoodPinIcon(status = 'verified', selected = false) {
  const color = status === 'verified' ? '#1E5631' : status === 'pending' ? '#D97706' : '#DC2626';
  const w = selected ? 44 : 36;
  const h = selected ? 52 : 44;
  return L.divIcon({
    className: 'foodtron-pin-wrapper',
    html: `
      <div style="width:${w}px;height:${h}px;display:flex;align-items:center;justify-content:center;filter:drop-shadow(0 6px 10px rgba(28,25,23,${selected ? '0.32' : '0.22'}));transform:translateY(${selected ? '-5px' : '0'});">
        <svg width="${w}" height="${h}" viewBox="0 0 36 44" fill="none">
          <path d="M18 1C8.611 1 1 8.447 1 17.633C1 29.01 16.53 41.29 17.2 41.81C17.67 42.18 18.33 42.18 18.8 41.81C19.47 41.29 35 29.01 35 17.633C35 8.447 27.389 1 18 1Z" fill="${color}" stroke="#FFFFFF" stroke-width="${selected ? '2.8' : '2.2'}"/>
          <circle cx="18" cy="17.5" r="10.2" fill="#FFFFFF"/>
          <path d="M12.2 17.6C12.2 20.6 14.8 23 18 23C21.2 23 23.8 20.6 23.8 17.6H12.2Z" fill="${color}"/>
          <path d="M11.3 16.9H24.7" stroke="#D97706" stroke-width="1.6" stroke-linecap="round"/>
          <path d="M15.8 14.2C15.8 13.1 16.7 12.6 16.7 11.7" stroke="#D97706" stroke-width="1.4" stroke-linecap="round"/>
          <path d="M18.3 14C18.3 12.6 19.2 12 19.2 10.9" stroke="#D97706" stroke-width="1.4" stroke-linecap="round"/>
          <path d="M20.7 14.2C20.7 13.1 21.5 12.6 21.5 11.7" stroke="#D97706" stroke-width="1.4" stroke-linecap="round"/>
        </svg>
      </div>`,
    iconSize: [w, h],
    iconAnchor: [w / 2, h - 2],
    popupAnchor: [0, -(h - 6)],
  });
}

function makeUserPinIcon() {
  return L.divIcon({
    className: 'foodtron-pin-wrapper',
    html: `<div style="position:relative;width:20px;height:20px;"><div class="ft-user-pulse" style="position:relative;width:20px;height:20px;border-radius:999px;background:#2563EB;border:3.5px solid #FFFFFF;box-shadow:0 3px 10px rgba(37,99,235,0.45);"></div></div>`,
    iconSize: [20, 20],
    iconAnchor: [10, 10],
  });
}

function makeDropPinIcon() {
  return L.divIcon({
    className: 'foodtron-pin-wrapper',
    html: `
      <div style="filter:drop-shadow(0 8px 14px rgba(217,119,6,0.38));">
        <svg width="42" height="50" viewBox="0 0 36 44" fill="none">
          <path d="M18 1C8.611 1 1 8.447 1 17.633C1 29.01 16.53 41.29 17.2 41.81C17.67 42.18 18.33 42.18 18.8 41.81C19.47 41.29 35 29.01 35 17.633C35 8.447 27.389 1 18 1Z" fill="#D97706" stroke="#FFFFFF" stroke-width="2.4"/>
          <circle cx="18" cy="17.5" r="8" fill="#FFFFFF"/>
          <circle cx="18" cy="17.5" r="3.6" fill="#D97706"/>
        </svg>
      </div>`,
    iconSize: [42, 50],
    iconAnchor: [21, 48],
  });
}

export function mountFoodtronMap(container, opts = {}) {
  if (!container || typeof L === 'undefined') return null;

  const {
    center = { lat: 28.6139, lng: 77.209 },
    zoom = 12,
    listings = [],
    userLocation = null,
    radiusKm = null,
    fitToRadius = false,
    selectedId = null,
    pickerMode = false,
    pickedLocation = null,
    showLayerSwitcher = true,
    onSelectListing = null,
    onOpenDetail = null,
    onPickLocation = null,
  } = opts;

  container.innerHTML = '';
  container.classList.add('map-shell');

  const mapEl = document.createElement('div');
  mapEl.className = 'map-canvas';
  container.appendChild(mapEl);

  const map = L.map(mapEl, {
    center: [center.lat, center.lng],
    zoom,
    zoomControl: false,
    scrollWheelZoom: true,
  });

  L.control.zoom({ position: 'bottomright' }).addTo(map);

  let currentTile = L.tileLayer(TILE_LAYERS.street.url, {
    attribution: TILE_LAYERS.street.attribution,
    maxZoom: TILE_LAYERS.street.maxZoom,
  }).addTo(map);

  if (showLayerSwitcher) {
    const switcher = document.createElement('div');
    switcher.className = 'map-layer-switcher';
    Object.entries(TILE_LAYERS).forEach(([key, cfg]) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `map-layer-btn ${key === 'street' ? 'active' : ''}`;
      btn.textContent = cfg.label;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        switcher.querySelectorAll('.map-layer-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        map.removeLayer(currentTile);
        currentTile = L.tileLayer(cfg.url, {
          attribution: cfg.attribution,
          maxZoom: cfg.maxZoom,
        }).addTo(map);
      });
      switcher.appendChild(btn);
    });
    container.appendChild(switcher);
  }

  let radiusCircle = null;
  if (userLocation && radiusKm) {
    radiusCircle = L.circle([userLocation.lat, userLocation.lng], {
      radius: radiusKm * 1000,
      color: '#1E5631',
      weight: 2,
      opacity: 0.72,
      dashArray: '7 7',
      fillColor: '#1E5631',
      fillOpacity: 0.06,
    }).addTo(map);
    if (fitToRadius) {
      map.fitBounds(radiusCircle.getBounds(), { padding: [22, 22], maxZoom: 13 });
    }
  }

  if (userLocation && !pickerMode) {
    L.marker([userLocation.lat, userLocation.lng], {
      icon: makeUserPinIcon(),
      zIndexOffset: 500,
    })
      .bindTooltip('Your Search Location', { direction: 'top', offset: [0, -10] })
      .addTo(map);
  }

  let pickedMarker = null;
  function placeDropPin(lat, lng) {
    if (pickedMarker) {
      pickedMarker.setLatLng([lat, lng]);
    } else {
      pickedMarker = L.marker([lat, lng], {
        icon: makeDropPinIcon(),
        draggable: true,
        zIndexOffset: 600,
      }).addTo(map);
      pickedMarker.on('dragend', () => {
        const p = pickedMarker.getLatLng();
        onPickLocation?.({ lat: p.lat, lng: p.lng });
      });
    }
    map.flyTo([lat, lng], Math.max(map.getZoom(), 14), { duration: 0.55 });
  }

  if (pickerMode) {
    const hint = document.createElement('div');
    hint.className = 'map-picker-hint';
    hint.textContent = 'Click anywhere on the map or drag the amber pin to mark your exact food spot.';
    container.appendChild(hint);

    if (pickedLocation) {
      placeDropPin(pickedLocation.lat, pickedLocation.lng);
    }

    map.on('click', (e) => {
      placeDropPin(e.latlng.lat, e.latlng.lng);
      onPickLocation?.({ lat: e.latlng.lat, lng: e.latlng.lng });
    });
  }

  // Recenter button
  const recenterBtn = document.createElement('button');
  recenterBtn.type = 'button';
  recenterBtn.className = 'map-recenter-btn';
  recenterBtn.title = 'Re-center map';
  recenterBtn.innerHTML = ICONS.locate;
  recenterBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (radiusCircle && fitToRadius) {
      map.fitBounds(radiusCircle.getBounds(), { padding: [22, 22], maxZoom: 13 });
    } else if (pickedMarker) {
      map.flyTo(pickedMarker.getLatLng(), 15, { duration: 0.5 });
    } else if (userLocation) {
      map.flyTo([userLocation.lat, userLocation.lng], 12, { duration: 0.5 });
    } else {
      map.flyTo([center.lat, center.lng], zoom, { duration: 0.5 });
    }
  });
  container.appendChild(recenterBtn);

  let destroyed = false;
  const timers = [];

  // Listing pins
  const markersById = new Map();
  listings.forEach((item) => {
    const isSel = item.id === selectedId;
    const marker = L.marker([item.lat, item.lng], {
      icon: makeFoodPinIcon(item.status, isSel),
      zIndexOffset: isSel ? 400 : 100,
    });

    const photo = item.photos?.[0] || './images/meal-langar.jpg';
    const statusBadge =
      item.status === 'verified'
        ? `<span style="background:#DCFCE7;color:#166534;padding:2px 7px;border-radius:999px;font-size:10px;font-weight:700;">✓ Verified</span>`
        : item.status === 'pending'
        ? `<span style="background:#FEF3C7;color:#92400E;padding:2px 7px;border-radius:999px;font-size:10px;font-weight:700;">Pending Review</span>`
        : `<span style="background:#FEE2E2;color:#991B1B;padding:2px 7px;border-radius:999px;font-size:10px;font-weight:700;">Rejected</span>`;
    const dist =
      item.distanceKm !== null && item.distanceKm !== undefined
        ? `<span style="color:#1E5631;font-weight:700;font-size:11px;">${escapeHtml(formatDistance(item.distanceKm))}</span>`
        : '';

    const detailBtn = onOpenDetail
      ? `<button data-detail-id="${escapeHtml(item.id)}" style="flex:1;background:#1E5631;color:#fff;border:none;border-radius:10px;padding:7px 9px;font-size:12px;font-weight:700;cursor:pointer;">View Details</button>`
      : '';

    const popupHtml = `
      <div style="width:255px;background:#fff;font-family:Inter,system-ui,sans-serif;">
        <div style="position:relative;height:122px;overflow:hidden;background:#efeae1;">
          <img src="${escapeHtml(photo)}" alt="${escapeHtml(item.title)}" style="width:100%;height:100%;object-fit:cover;display:block;" />
          <div style="position:absolute;top:8px;left:8px;">${statusBadge}</div>
        </div>
        <div style="padding:12px 13px;">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:4px;">
            <span style="font-size:11px;font-weight:600;color:#57534E;">${escapeHtml((item.foodTypes || []).slice(0, 2).join(' · '))}</span>
            ${dist}
          </div>
          <div style="font-family:'Plus Jakarta Sans',Inter,sans-serif;font-weight:800;font-size:13.5px;color:#1C1917;line-height:1.3;margin-bottom:4px;">
            ${escapeHtml(item.title)}
          </div>
          <div style="font-size:11.5px;color:#57534E;margin-bottom:9px;">
            ${escapeHtml(formatTime12h(item.startTime))} – ${escapeHtml(formatTime12h(item.endTime))} · ${escapeHtml(item.servedBy)}
          </div>
          <div style="display:flex;gap:7px;">
            ${detailBtn}
            <a href="${googleMapsDirectionsUrl(item.lat, item.lng)}" target="_blank" rel="noopener noreferrer"
              style="${onOpenDetail ? '' : 'flex:1;text-align:center;'}background:#FAF8F4;color:#1C1917;border:1px solid #E8E2D6;border-radius:10px;padding:7px 10px;font-size:12px;font-weight:700;text-decoration:none;white-space:nowrap;">
              Directions
            </a>
          </div>
        </div>
      </div>`;

    marker.bindPopup(popupHtml, { maxWidth: 270, minWidth: 250 });
    marker.on('popupopen', (e) => {
      const btn = e.popup.getElement()?.querySelector('[data-detail-id]');
      if (btn) {
        btn.addEventListener('click', () => {
          onOpenDetail?.(btn.getAttribute('data-detail-id'));
        });
      }
    });
    marker.on('click', () => onSelectListing?.(item.id));
    marker.addTo(map);
    markersById.set(item.id, marker);

    if (isSel) {
      // Open popup cleanly after layout settles
      timers.push(setTimeout(() => {
        if (!destroyed) marker.openPopup();
      }, 220));
    }
  });

  timers.push(setTimeout(() => {
    if (!destroyed) map.invalidateSize();
  }, 120));

  return {
    map,
    focusPin(id) {
      if (destroyed) return;
      const marker = markersById.get(id);
      if (marker) {
        map.panTo(marker.getLatLng(), { animate: true });
        marker.openPopup();
      }
    },
    setDropPin: placeDropPin,
    destroy() {
      destroyed = true;
      timers.forEach((t) => clearTimeout(t));
      map.remove();
    },
  };
}
