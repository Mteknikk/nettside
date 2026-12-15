/* M Teknikk – lokal dokumentlesing (gratis, ingen KI-tjeneste)
   Leser faktura, ordrebekreftelse, kalkyle og sekkebilde i nettleseren:
   - EHF/PEPPOL-faktura (XML): eksakt
   - PDF med tekst: regelbasert tolkning av linjene
   - Bilder og skannede PDF-er: tekstgjenkjenning (Tesseract, åpen kildekode)
   Gir samme grensesnitt som claude.use('sample'): limits() og json(prompt, {images}). */
(function () {
  const LEV = ['Geotech', 'Debe', 'Pemtec', 'Ahlsell', 'Onninen', 'Brødrene Dahl', 'Optimera', 'Würth', 'Wurth', 'Rototec', 'Tess', 'Biltema', 'Byggmakker', 'Maxbo', 'Montér', 'XL-Bygg', 'Cramo', 'Ramirent', 'Boels', 'Pipelife', 'Uponor', 'Bergen Plast', 'Mestergruppen', 'Jula', 'Clas Ohlson', 'Elektroimportøren', 'Felleskjøpet', 'Bauhaus', 'Heidelberg', 'Norcem', 'Mapei', 'Weber', 'Saint-Gobain', 'Thermocem', 'GeoTech', 'Celsius', 'Hallingplast', 'Isoterm', 'Nibe', 'Thermia', 'Brdr. Dahl'];
  const ENH = /^(stk|st|stykk|pcs?|ea|each|m|mtr|meter|lm|m2|m3|kg|l|ltr|liter|pk|pkt|pakke|rull|rl|sett|set|par|h|t|tim|timer|kartong|krt|sekk|sk|pall|ton|tonn)\.?$/i;
  const LINJE_UT = /(^|\s)(øreavrunding|avrunding|rounding|mva|moms|vat|sum|total|totalt|subtotal|netto|brutto|å betale|beløp|saldo|forfall|rabatt totalt)(\s|$|:)/i;

  /* ---------- tall og datoer ---------- */
  function tall(s) {
    s = String(s || '').trim().replace(/ /g, ' ').replace(/^(nok|kr|sek|eur)\s*/i, '').replace(/\s*(nok|kr|sek|eur|,-|-)$/i, '');
    if (!/^-?[\d .,']+$/.test(s) || !/\d/.test(s)) return null;
    let neg = s.startsWith('-'); s = s.replace(/^-/, '').replace(/'/g, '');
    if (s.includes(',')) { s = s.replace(/[ .]/g, '').replace(',', '.'); }
    else if (/^\d{1,3}( \d{3})+(\.\d+)?$/.test(s)) s = s.replace(/ /g, '');
    else if (/^\d{1,3}(\.\d{3}){2,}$/.test(s)) s = s.replace(/\./g, '');
    else if (s.includes(' ')) return null;
    const v = parseFloat(s); return isFinite(v) ? (neg ? -v : v) : null;
  }
  const DATO = /\b(\d{4})-(\d{2})-(\d{2})\b|\b(\d{1,2})[.\/-](\d{1,2})[.\/-](\d{4}|\d{2})\b/;
  function dato(t) {
    const m = String(t || '').match(DATO); if (!m) return '';
    if (m[1]) return `${m[1]}-${m[2]}-${m[3]}`;
    let y = m[6]; if (y.length === 2) y = '20' + y;
    const d = +m[4], mo = +m[5]; if (d < 1 || d > 31 || mo < 1 || mo > 12) return '';
    return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }

  /* ---------- linjer og celler ---------- */
  function celler(linje) {
    let c = linje.split('\t').map(z => z.trim()).filter(Boolean);
    if (c.length > 1) return c;
    // Ingen kolonneskille (OCR): del på mellomrom, men slå sammen tusenskiller "1 234,50"
    const t = linje.trim().split(/\s+/), ut = [];
    for (let i = 0; i < t.length; i++) {
      let z = t[i];
      while (/^-?\d{1,3}$/.test(z) && i + 1 < t.length && /^\d{3}([.,]\d{1,2})?$/.test(t[i + 1])) { z += ' ' + t[++i]; }
      ut.push(z);
    }
    return ut;
  }
  function etterEtikett(linjer, re, test) {
    for (let i = 0; i < linjer.length; i++) {
      const m = linjer[i].match(re); if (!m) continue;
      const rest = linjer[i].slice(m.index + m[0].length).replace(/^[\s:.#\t-]+/, '');
      const kand = [...rest.split('\t'), ...(linjer[i + 1] || '').split('\t')].map(z => z.trim()).filter(Boolean);
      for (const k of kand) { const v = test(k); if (v !== null && v !== undefined && v !== '') return v; }
    }
    return null;
  }

  function finnLinjer(linjer, medPris) {
    const ut = [];
    for (const raw of linjer) {
      if (LINJE_UT.test(raw.replace(/\t/g, ' ')) && !/\d+\s*(stk|m|kg)\b/i.test(raw)) continue;
      const c = celler(raw); if (c.length < 2 || c.some(z => /:$/.test(z))) continue;
      const tallIdx = c.map((z, i) => ({ i, v: tall(z) })).filter(z => z.v !== null);
      const tekstC = c.map((z, i) => ({ i, z })).filter(z => tall(z.z) === null && !ENH.test(z.z) && !/^%$/.test(z.z) && !DATO.test(z.z));
      if (!tekstC.length) continue;
      const enhC = c.find(z => ENH.test(z)) || '';
      let funnet = null;
      // antall × pris (× (1 - rabatt%)) ≈ sum, i rekkefølge
      const T = tallIdx;
      for (let a = 0; a < T.length && !funnet; a++) for (let b = a + 1; b < T.length && !funnet; b++) for (let s = b + 1; s < T.length && !funnet; s++) {
        const q = T[a].v, p = T[b].v, sum = T[s].v; if (q <= 0 || p <= 0 || sum === 0) continue;
        const brutto = q * p, tol = Math.max(0.6, Math.abs(sum) * 0.015);
        if (Math.abs(brutto - sum) <= tol) { funnet = { q, sum, i: T[a].i }; break; }
        for (let r = b + 1; r < s; r++) { const pr = T[r].v; if (pr > 0 && pr < 100 && Math.abs(brutto * (1 - pr / 100) - sum) <= tol) { funnet = { q, sum, i: T[a].i }; break; } }
        if (!funnet && sum < brutto && sum > brutto * 0.3 && s === T.length - 1 && b === s - 1 && T.length >= 3) {
          // pris kan være netto per enhet etter rabatt (antall, listepris, nettopris, sum)
          for (let n = b + 1; n < s; n++) { const np = T[n].v; if (Math.abs(q * np - sum) <= tol) { funnet = { q, sum, i: T[a].i }; break; } }
        }
      }
      if (!funnet && !medPris) {
        // Uten priser (følgeseddel/ordre): tall rett før/etter enhet, ellers første tall etter beskrivelsen
        const ei = c.findIndex(z => ENH.test(z));
        let q = null, qi = -1;
        if (ei >= 0) { for (const j of [ei - 1, ei + 1]) { const v = tall(c[j]); if (v !== null && v > 0) { q = v; qi = j; break; } } }
        if (q === null) { const etter = tallIdx.filter(z => z.i > tekstC[0].i && z.v > 0 && z.v < 100000); if (etter.length) { q = etter[0].v; qi = etter[0].i; } }
        if (q !== null && (ei >= 0 || tallIdx.length <= 3)) funnet = { q, sum: 0, i: qi };
      }
      if (!funnet) continue;
      // Varenummer = første celle hvis den ser ut som en kode; navn = lengste tekstcelle (+ nabotekst)
      let varenr = '';
      const f = c[0];
      if (c.length > 2 && /\d/.test(f) && !/\s{2,}/.test(f) && f.length <= 24 && f !== c[funnet.i] && (tall(f) === null || /^\d{4,}$/.test(f.replace(/[ -]/g, '')))) varenr = f.replace(/\s+/g, '');
      const navn = tekstC.filter(z => z.z !== f || !varenr).map(z => z.z).filter(z => z.length > 1).sort((a, b) => b.length - a.length)[0] || '';
      if (!navn || navn.length < 3) continue;
      const l = { varenr, navn: navn.slice(0, 200), antall: Math.round(funnet.q * 1000) / 1000, enhet: enhC.replace(/\.$/, '') };
      if (medPris) { l.sum = Math.round(funnet.sum * 100) / 100; l.pris = Math.round(funnet.sum / funnet.q * 100) / 100; }
      ut.push(l);
    }
    return ut;
  }

  function hode(tekst, linjer) {
    const flat = tekst.replace(/\t/g, ' ');
    const egen = String(window.MT?.firma?.name || '').toLowerCase();
    let leverandor = '';
    for (const l of LEV) if (new RegExp('\\b' + l.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'i').test(flat) && !egen.includes(l.toLowerCase())) { leverandor = l === 'GeoTech' ? 'Geotech' : l; break; }
    if (!leverandor) {
      const k = linjer.map(z => z.replace(/\t/g, ' ').trim()).find(z => /\b(AS|ASA|AB|A\/S|Oy|GmbH|Ltd|ANS|DA)\b/.test(z) && z.length < 60 && !(egen && z.toLowerCase().includes(egen.split(' ')[0])));
      if (k) leverandor = k.replace(/\s*(org\.?\s*nr.*|tlf.*|telefon.*)$/i, '').trim();
    }
    const nrTest = k => { const m = k.match(/^[A-Z0-9][A-Z0-9\-\/]{2,19}$/i); return m && /\d/.test(k) && !DATO.test(k) ? k : null; };
    const fakturanr = etterEtikett(linjer, /(fakturanummer|fakturanr|faktura\s*nr\.?|fakturanr\.?|invoice\s*(no|number|nr)\.?|fakturanummer|kreditnota\s*nr\.?|kreditnotanr\.?|faktura)(?=[\s:.#\t]|$)/i, nrTest) || '';
    const ordrenr = etterEtikett(linjer, /(ordrenummer|ordernummer|ordernr\.?|ordre\s*nr\.?|ordrenr\.?|order\s*(no|number|nr)\.?|ordrebekreftelse\s*nr\.?|følgeseddel\s*nr\.?|pakkseddel\s*nr\.?|leveranse\s*nr\.?|delivery\s*(no|note))(?=[\s:.#\t]|$)/i, nrTest) || '';
    const d = etterEtikett(linjer, /(fakturadato|fakturadatum|invoice\s*date|ordredato|orderdatum|order\s*date|datum|dato|date)(?=[\s:.\t]|$)/i, k => dato(k) || null) || dato(flat);
    const valuta = /\bSEK\b/.test(flat) ? 'SEK' : /\bEUR\b|€/.test(flat) ? 'EUR' : 'NOK';
    const totalEks = etterEtikett(linjer, /((sum|total|totalt|beløp|belop)\s*(eks\.?|ekskl\.?|excl\.?|ex\.?|uten)\s*(mva|moms|vat)|netto\s*beløp|nettobeløp|mva[-\s]?grunnlag|grunnlag\s*mva|avgiftsgrunnlag|subtotal)/i, k => { const v = tall(k); return v !== null && v > 0 ? v : null; });
    let prosjekt = (flat.match(/\b[XSxs]\d{5,7}\b/) || [])[0] || '';
    if (!prosjekt) prosjekt = etterEtikett(linjer, /(prosjekt(nr|nummer)?|project|deres\s*ref(eranse)?|your\s*ref(erence)?|kundens\s*ref(eranse)?|merket|merking|bestillingsref(eranse)?|rekvisisjon|ordreref(eranse)?)(?=[\s:.#\t]|$)/i, k => k.length >= 2 && k.length <= 40 ? k : null) || '';
    let adresse = '';
    const ai = linjer.findIndex(z => /(leveringsadresse|leveransadress|leveres\s*til|delivery\s*address|ship\s*to|leveringssted|arbeidssted|byggeplass)/i.test(z));
    if (ai >= 0) {
      const del = [];
      const rest = linjer[ai].replace(/.*?(leveringsadresse|leveransadress|leveres\s*til|delivery\s*address|ship\s*to|leveringssted|arbeidssted|byggeplass)\s*:?\s*/i, '').split('\t')[0].trim();
      if (rest) del.push(rest);
      for (let j = ai + 1; j < Math.min(linjer.length, ai + 5) && del.length < 4; j++) { const z = linjer[j].split('\t')[0].trim(); if (!z) break; del.push(z); if (/\b\d{4}\s+\p{L}/u.test(z)) break; }
      adresse = del.filter(z => !/^(att|v\/)/i.test(z)).slice(-2).join(', ');
    }
    return { leverandor, fakturanr, ordrenr, dato: d || '', valuta, totalEks: totalEks || 0, prosjekt, adresse };
  }

  /* ---------- EHF / PEPPOL (XML) ---------- */
  const ENHKODE = { EA: 'stk', H87: 'stk', C62: 'stk', PCE: 'stk', NAR: 'stk', MTR: 'm', MTK: 'm2', MTQ: 'm3', KGM: 'kg', LTR: 'l', HUR: 't', SET: 'sett', PK: 'pk', PA: 'pk', RO: 'rull', TNE: 'tonn' };
  function ehf(xmlTekst) {
    const x = new DOMParser().parseFromString(xmlTekst, 'application/xml');
    if (x.querySelector('parsererror')) return null;
    const rot = x.documentElement;
    const barn = (el, navn) => el ? [...el.children].find(c => c.localName === navn) : null;
    const sti = (el, ...navn) => { for (const n of navn) el = barn(el, n); return el; };
    const txt = el => (el?.textContent || '').trim();
    const alle = (el, navn) => [...el.getElementsByTagNameNS('*', navn)];
    const lev = sti(rot, 'AccountingSupplierParty', 'Party') || sti(rot, 'SellerSupplierParty', 'Party');
    const levNavn = txt(sti(lev, 'PartyName', 'Name')) || txt(sti(lev, 'PartyLegalEntity', 'RegistrationName'));
    const lev2 = sti(rot, 'Delivery', 'DeliveryLocation', 'Address');
    const adresse = lev2 ? [txt(barn(lev2, 'StreetName')), [txt(barn(lev2, 'PostalZone')), txt(barn(lev2, 'CityName'))].filter(Boolean).join(' ')].filter(Boolean).join(', ') : '';
    const kreditt = rot.localName === 'CreditNote';
    const linjeEl = [...rot.children].filter(c => /^(InvoiceLine|CreditNoteLine|OrderLine|DespatchLine)$/.test(c.localName));
    const linjer = linjeEl.map(le => {
      const ll = barn(le, 'LineItem') || le;
      const qEl = barn(ll, 'InvoicedQuantity') || barn(ll, 'CreditedQuantity') || barn(ll, 'Quantity') || barn(ll, 'DeliveredQuantity');
      const item = barn(ll, 'Item');
      const q = +txt(qEl) || 0, sum = +txt(barn(ll, 'LineExtensionAmount')) || 0;
      const pEl = sti(ll, 'Price', 'PriceAmount'), bq = +txt(sti(ll, 'Price', 'BaseQuantity')) || 1;
      const pris = q ? Math.round(sum / q * 100) / 100 : (+txt(pEl) || 0) / bq;
      const navn = [txt(barn(item, 'Name')), txt(barn(item, 'Description'))].filter(Boolean)[0] || '';
      const s = kreditt ? -1 : 1;
      return { varenr: txt(sti(item, 'SellersItemIdentification', 'ID')) || txt(sti(item, 'StandardItemIdentification', 'ID')), navn, antall: s * q, enhet: ENHKODE[qEl?.getAttribute('unitCode')] || (qEl?.getAttribute('unitCode') || '').toLowerCase(), pris, sum: s * sum };
    });
    const prosjekt = txt(sti(rot, 'ProjectReference', 'ID')) || txt(barn(rot, 'BuyerReference')) || txt(sti(rot, 'OrderReference', 'ID')) || txt(sti(rot, 'AccountingCost'));
    return {
      leverandor: levNavn, fakturanr: txt(barn(rot, 'ID')), ordrenr: txt(barn(rot, 'ID')), dato: txt(barn(rot, 'IssueDate')),
      valuta: txt(barn(rot, 'DocumentCurrencyCode')) || 'NOK', totalEks: (kreditt ? -1 : 1) * (+txt(sti(rot, 'LegalMonetaryTotal', 'TaxExclusiveAmount')) || 0),
      prosjekt, adresse, linjer
    };
  }

  /* ---------- OCR (bilder og skannede PDF-er) ---------- */
  let tessP = null;
  function lastTess() {
    if (window.Tesseract) return Promise.resolve(window.Tesseract);
    return tessP || (tessP = new Promise((ok, feil) => { const s = document.createElement('script'); s.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js'; s.onload = () => ok(window.Tesseract); s.onerror = () => { tessP = null; feil(new Error('ocr')); }; document.head.appendChild(s); }));
  }
  async function ocr(bilder) {
    const T = await lastTess();
    const w = await T.createWorker(['nor', 'eng']);
    try {
      let ut = '';
      for (const b of bilder) {
        const { data } = await w.recognize(b);
        // Bygg linjer med tabulator der det er tydelige mellomrom mellom ordene
        for (const l of data.lines || []) {
          let s = '', forrige = null;
          for (const o of l.words || []) { if (forrige) s += (o.bbox.x0 - forrige.bbox.x1 > (o.bbox.y1 - o.bbox.y0) * 1.2) ? '\t' : ' '; s += o.text; forrige = o; }
          ut += s.trim() + '\n';
        }
        ut += '\n';
      }
      return ut;
    } finally { try { await w.terminate(); } catch { } }
  }

  /* ---------- Kobling av varer mot kalkylelinjer ---------- */
  const ord = s => String(s || '').toLowerCase().replace(/[^a-z0-9æøå]+/g, ' ').split(' ').filter(z => z.length > 1);
  function likhet(a, b) {
    const A = new Set(ord(a)), B = new Set(ord(b)); if (!A.size || !B.size) return 0;
    let n = 0; for (const z of A) if (B.has(z) || [...B].some(y => y.length > 3 && z.length > 3 && (y.startsWith(z) || z.startsWith(y)))) n++;
    return n / Math.min(A.size, B.size);
  }
  function kobling(prompt) {
    const KL = JSON.parse((prompt.match(/account\):\n(\[.*\])\n/) || [])[1] || '[]');
    const items = JSON.parse((prompt.match(/description, unit\):\n(\[.*\])\n/) || [])[1] || '[]');
    const ut = {};
    for (const it of items) {
      let best = null, bv = 0;
      for (const l of KL) { let v = likhet(it.navn, l.navn); if (it.varenr && String(l.navn || '').includes(it.varenr)) v += 1; if (it.enhet && l.enhet && it.enhet.toLowerCase() === String(l.enhet).toLowerCase()) v += 0.1; if (v > bv) { bv = v; best = l; } }
      if (best && bv >= 0.5) ut[it.key] = best.id;
    }
    return ut;
  }

  /* ---------- Hovedfunksjon ---------- */
  async function json(prompt, opt = {}) {
    prompt = String(prompt || '');
    const type = /^You read a supplier invoice/.test(prompt) ? 'fak' : /^You read an order confirmation/.test(prompt) ? 'ob' : /^You read a project calculation/.test(prompt) ? 'kalk' : /^The photo shows a bag/.test(prompt) ? 'sekk' : /^Match items/.test(prompt) ? 'kob' : '';
    if (type === 'kob') return kobling(prompt);
    const filer = opt.images || [];
    // EHF
    for (const f of filer) {
      if (/xml/i.test(f.type || '') || /\.xml$/i.test(f.name || '')) { const d = ehf(await f.text()); if (!d) throw { code: 'invalid_json' }; return d; }
    }
    let tekst = (prompt.match(/"""\n([\s\S]*?)\n"""/) || [])[1] || '';
    if (tekst.replace(/\s/g, '').length < 40 && filer.length) {
      const bilder = filer.filter(f => /^image\//.test(f.type || ''));
      if (!bilder.length) throw { code: 'images_unavailable' };
      try { tekst = await ocr(bilder); } catch { throw { code: 'ocr_failed' }; }
    }
    const linjer = tekst.split('\n').map(z => z.replace(/[  ]+$/, '')).filter(z => z.trim());
    if (type === 'sekk') {
      const flat = linjer.join(' ');
      const kjent = ['Thermocem Plus', 'Thermocem', 'GeoSolid', 'Geosolid', 'Mix 111', 'Stüwatherm', 'Stuwatherm', 'ThermoCem', 'Bentonitt', 'Bentonite', 'Quick-Fix', 'Tixoton', 'Kalkulus', 'Cebogel', 'Antisol', 'Geotherm', 'Pemtec', 'Rototec'];
      let produkt = kjent.find(k => new RegExp(k.replace(/[-+]/g, '.'), 'i').test(flat)) || '';
      if (!produkt) produkt = linjer.map(z => z.replace(/\t/g, ' ').trim()).filter(z => /^[\p{Lu}][\p{L}\d +-]{3,30}$/u.test(z)).sort((a, b) => b.length - a.length)[0] || '';
      const batch = (flat.match(/(batch|lot|charge|prod\.?\s*nr)\s*[:.]?\s*([A-Z0-9-]{3,})/i) || [])[2] || '';
      return { produkt, produsent: '', batch };
    }
    const h = hode(tekst, linjer);
    const L = finnLinjer(linjer, type !== 'ob');
    if (type === 'ob') return { leverandor: h.leverandor, ordrenr: h.ordrenr || h.fakturanr, dato: h.dato, prosjekt: h.prosjekt, adresse: h.adresse, linjer: L.map(({ varenr, navn, antall, enhet }) => ({ varenr, navn, antall, enhet })) };
    if (type === 'kalk') {
      const timer = etterEtikett(linjer, /(timer\s*totalt|sum\s*timer|totalt\s*timer|arbeidstimer|antall\s*timer)/i, k => { const v = tall(k); return v !== null && v > 0 ? v : null; }) || 0;
      return { timer, linjer: L.map(l => ({ varenr: l.varenr, navn: l.navn, antall: l.antall, enhet: l.enhet, pris: l.pris, gruppe: '' })) };
    }
    return { leverandor: h.leverandor, fakturanr: h.fakturanr, dato: h.dato, valuta: h.valuta, totalEks: h.totalEks || Math.round(L.reduce((s, l) => s + (l.sum || 0), 0) * 100) / 100, prosjekt: h.prosjekt, adresse: h.adresse, linjer: L };
  }
  window.mtLes = { limits: async () => ({ images: { maxCount: 3 } }), json, _test: { tall, dato, finnLinjer, hode, ehf, celler } };
})();
