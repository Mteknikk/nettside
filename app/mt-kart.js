/* Kartvelger: trykk i kartet eller bruk min posisjon. Returnerer "lat, lon". */
(function () {
  const KARTVERKET = 'https://cache.kartverket.no/v1/wmts/1.0.0/topo/default/webmercator/{z}/{y}/{x}.png';
  const FLYFOTO = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
  const fmt = (lat, lon) => `${lat.toFixed(6)}, ${lon.toFixed(6)}`;
  const tolk = s => {
    const m = String(s || '').match(/(-?\d+(?:[.,]\d+)?)\s*[,;\s]\s*(-?\d+(?:[.,]\d+)?)/);
    if (!m) return null;
    const lat = parseFloat(m[1].replace(',', '.')), lon = parseFloat(m[2].replace(',', '.'));
    return isFinite(lat) && isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? [lat, lon] : null;
  };
  async function finnAdresse(tekst) {
    if (!tekst) return null;
    try {
      const r = await fetch('https://ws.geonorge.no/adresser/v1/sok?treffPerSide=1&sok=' + encodeURIComponent(tekst));
      const d = await r.json(); const p = d?.adresser?.[0]?.representasjonspunkt;
      return p ? [p.lat, p.lon] : null;
    } catch { return null; }
  }

  window.velgPaaKart = function ({ start, adresse, tittel } = {}) {
    return new Promise(async ferdig => {
      const d = document.createElement('dialog'); d.className = 'mt-dialog mt-kartdialog';
      d.innerHTML = `<div class="mt-skjema">
        <h2>${tittel || 'Pick position'}</h2>
        <p class="mt-hint">Tap the map where it stands, or use your phone's position. Drag the pin to adjust.</p>
        <div class="mt-kart" id="mtKart"></div>
        <p class="mt-meld" id="mtKartPos"></p>
        <div class="mt-knapper">
          <button type="button" id="mtKartMeg">Use my position</button>
          <button type="button" id="mtKartLag">Satellite</button>
          <button type="button" class="mt-primar" id="mtKartOk" disabled>Use this position</button>
          <button type="button" id="mtKartAvbryt">Cancel</button>
        </div></div>`;
      document.body.appendChild(d); d.showModal();
      let svar = null;
      d.addEventListener('close', () => { d.remove(); ferdig(svar); });
      d.querySelector('#mtKartAvbryt').onclick = () => d.close();

      const kart = L.map(d.querySelector('#mtKart'), { zoomControl: true });
      const topo = L.tileLayer(KARTVERKET, { maxZoom: 19, maxNativeZoom: 18, attribution: '© Kartverket' }).addTo(kart);
      const foto = L.tileLayer(FLYFOTO, { maxZoom: 19, attribution: '© Esri' });
      let sat = false;
      d.querySelector('#mtKartLag').onclick = e => {
        sat = !sat; if (sat) { kart.removeLayer(topo); foto.addTo(kart); } else { kart.removeLayer(foto); topo.addTo(kart); }
        e.target.textContent = sat ? 'Map' : 'Satellite';
      };
      let pin = null;
      const sett = (lat, lon, zoom) => {
        if (!pin) { pin = L.marker([lat, lon], { draggable: true }).addTo(kart); pin.on('dragend', () => { const p = pin.getLatLng(); sett(p.lat, p.lng); }); }
        else pin.setLatLng([lat, lon]);
        if (zoom) kart.setView([lat, lon], zoom);
        d.querySelector('#mtKartPos').textContent = fmt(lat, lon);
        d.querySelector('#mtKartOk').disabled = false;
        svarTmp = fmt(lat, lon);
      };
      let svarTmp = null;
      kart.on('click', e => sett(e.latlng.lat, e.latlng.lng));
      d.querySelector('#mtKartOk').onclick = () => { svar = svarTmp; d.close(); };
      d.querySelector('#mtKartMeg').onclick = () => {
        if (!navigator.geolocation) { d.querySelector('#mtKartPos').textContent = 'This device cannot share its position.'; return; }
        d.querySelector('#mtKartPos').textContent = 'Finding your position …';
        const pos = d.querySelector('#mtKartPos');
        const feil = err => {
          if (err && err.code === 1) pos.textContent = 'Location is blocked. On iPhone: Settings › Privacy & Security › Location Services must be on, and «Safari Websites» must be «While Using the App». Then close and reopen the page. You can also tap the map.';
          else pos.textContent = 'The phone could not find your position right now (weak signal). Try again, or tap the map where the container stands.';
        };
        navigator.geolocation.getCurrentPosition(
          p => sett(p.coords.latitude, p.coords.longitude, 18),
          err => {
            if (err && err.code === 1) return feil(err);
            pos.textContent = 'Still looking … trying with lower accuracy.';
            navigator.geolocation.getCurrentPosition(p => sett(p.coords.latitude, p.coords.longitude, 17), feil, { enableHighAccuracy: false, timeout: 20000, maximumAge: 120000 });
          },
          { enableHighAccuracy: true, timeout: 12000, maximumAge: 30000 });
      };

      const s = tolk(start);
      if (s) { sett(s[0], s[1], 17); }
      else {
        kart.setView([60.2, 10.9], 6);
        const a = await finnAdresse(adresse);
        if (a) kart.setView(a, 17);
      }
      setTimeout(() => kart.invalidateSize(), 50);
    });
  };
  window.kartLenkeKoord = s => { const k = tolk(s); return k ? `https://www.google.com/maps/search/?api=1&query=${k[0]},${k[1]}` : ''; };
})();
