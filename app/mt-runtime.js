/* M Teknikk – kobling mellom timeføringsappen og Supabase.
   Gir appen samme claude.use('db' | 'user' | 'assets' | 'downloads' | 'sample')
   som den hadde før, men med egne brukere og flere firma. */
(function () {
  const SUPABASE_URL = 'https://cbovoolnvlvqhwmmjyvw.supabase.co';
  const SUPABASE_KEY = 'sb_publishable_vs_-eXTVAK1AoCU4KMQTTg_Ghiw_jDl';
  const APP_URL = location.origin + location.pathname;
  const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storage: window.sessionStorage, storageKey: 'mt-auth' }
  });
  window.MT = { sb, firma: null, nivaa: 0, systemeier: false, minUid: null };

  const $ = s => document.querySelector(s);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* ---------------- Innlogging ---------------- */
  let klarRes; const klar = new Promise(r => (klarRes = r));

  function vis(html) {
    let el = $('#mtLogin');
    if (!el) { el = document.createElement('div'); el.id = 'mtLogin'; document.body.appendChild(el); }
    el.innerHTML = `<div class="mtl-boks"><img src="logo-skjold.png" alt="" class="mtl-logo"><div class="mtl-tittel">M Teknikk</div>${html}<div style="margin-top:14px;text-align:center">${window.mtSprakVelger ? window.mtSprakVelger() : ''}</div></div>`;
    el.hidden = false;
    return el;
  }
  function skjulLogin() { const el = $('#mtLogin'); if (el) el.hidden = true; }

  function loginSkjema(melding) {
    const el = vis(`
      <h1>Log in</h1>
      <p class="mtl-tekst">Hours, materials and projects.</p>
      <form id="mtlForm" novalidate>
        <label>Email<input id="mtlEpost" type="email" autocomplete="username" required></label>
        <label>Password<input id="mtlPass" type="password" autocomplete="current-password"></label>
        <button class="mtl-primar" type="submit">Log in</button>
        <button class="mtl-lenke" type="button" id="mtlLink">First time or forgot password? Get a login code by email</button>
      </form>
      <p class="mtl-melding" role="status" id="mtlMeld">${esc(melding || '')}</p>
      <a class="mtl-tilbake" href="/">← Back to mteknikk.com</a>`);
    const meld = t => { el.querySelector('#mtlMeld').textContent = t; };
    el.querySelector('#mtlForm').addEventListener('submit', async e => {
      e.preventDefault();
      const email = el.querySelector('#mtlEpost').value.trim(), password = el.querySelector('#mtlPass').value;
      if (!email) return meld('Enter your email.');
      if (!password) return meld('Enter your password, or use the link below to get a login link.');
      meld('Logging in …');
      const { error } = await sb.auth.signInWithPassword({ email, password });
      if (error) meld(error.message === 'Invalid login credentials' ? 'Wrong email or password.' : 'Could not log in: ' + error.message);
    });
    el.querySelector('#mtlLink').addEventListener('click', async () => {
      const email = el.querySelector('#mtlEpost').value.trim();
      if (!email) return meld('Enter your email first.');
      meld('Sending link …');
      const { error } = await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: APP_URL, shouldCreateUser: true } });
      if (error) return meld('Could not send: ' + error.message);
      meld('');
      let k = el.querySelector('#mtlKode');
      if (!k) {
        k = document.createElement('form'); k.id = 'mtlKode'; k.className = 'mtl-kode';
        k.innerHTML = `<p class="mtl-tekst">We sent an email to <b></b>. Type the code from the email here (works even if the link in the email does not):</p>
          <input id="mtlKodeInn" inputmode="numeric" autocomplete="one-time-code" maxlength="10" placeholder="Code from email">
          <button class="mtl-primar" type="submit">Log in with code</button>`;
        el.querySelector('#mtlMeld').before(k);
        k.addEventListener('submit', async ev => {
          ev.preventDefault();
          const token = k.querySelector('#mtlKodeInn').value.replace(/\D/g, '');
          if (token.length < 6) return meld('Enter the code from the email.');
          meld('Checking code …');
          const em = el.querySelector('#mtlEpost').value.trim();
          let r = await sb.auth.verifyOtp({ email: em, token, type: 'email' });
          if (r.error) r = await sb.auth.verifyOtp({ email: em, token, type: 'magiclink' });
          if (r.error) meld('The code is wrong or has expired. Send a new one.');
        });
      }
      k.querySelector('b').textContent = email;
      k.querySelector('#mtlKodeInn').focus();
    });
  }

  async function velgFirma(medlem) {
    const lagret = (() => { try { return sessionStorage.getItem('mtFirma') || localStorage.getItem('mtFirma'); } catch { return null; } })();
    const fraUrl = new URLSearchParams(location.search).get('firma');
    const valgt = medlem.find(m => m.company_id === fraUrl) || medlem.find(m => m.company_id === lagret);
    if (valgt || medlem.length === 1) return valgt || medlem[0];
    return new Promise(res => {
      const el = vis(`<h1>Choose company</h1><div class="mtl-liste">${medlem.map((m, i) =>
        `<button type="button" data-i="${i}">${esc(m.companies?.name || 'Firma')}</button>`).join('')}</div>`);
      el.querySelectorAll('[data-i]').forEach(b => b.addEventListener('click', () => res(medlem[+b.dataset.i])));
    });
  }

  async function start(session) {
    if (!session) { loginSkjema(); return; }
    vis('<p class="mtl-tekst">Loading …</p>');
    await sb.rpc('claim_membership');
    sb.functions.invoke('varsle-godkjenning').catch(() => { });
    const { data: sys } = await sb.rpc('is_system_admin');
    MT.systemeier = !!sys;
    let { data: alleM } = await sb.from('members').select('company_id, role, name, legacy_uid, user_id, status, tabs, ue, stilling, companies(*)').eq('user_id', session.user.id);
    alleM = alleM || [];
    let medlem = alleM.filter(m => m.status === 'approved');
    /* Systemeier får bare åpne firma der han selv er medlem. Andre firma administreres via «Companies» (brukere/roller), uten tilgang til timer og priser. */
    if (!medlem.length && alleM.some(m => m.status === 'pending')) {
      vis(`<h1>Waiting for approval</h1><p class="mtl-tekst">You are logged in as <b>${esc(session.user.email)}</b>. Your access to <b>${esc(alleM.filter(m => m.status === 'pending').map(m => m.companies?.name).filter(Boolean).join(', ') || 'the company')}</b> must be approved before you can use the app. Try again later.</p><button class="mtl-primar" id="mtlIgjen">Check again</button><button class="mtl-lenke" id="mtlUt">Log out</button>`);
      $('#mtlIgjen').onclick = () => location.reload();
      $('#mtlUt').onclick = () => sb.auth.signOut({ scope: 'local' });
      return;
    }
    if (!medlem.length) {
      vis(`<h1>Waiting for approval</h1><p class="mtl-tekst">You are logged in as <b>${esc(session.user.email)}</b>. Your request for access has been sent to the administrator. You can use the app as soon as it is approved.</p><button class="mtl-primar" id="mtlIgjen">Check again</button><button class="mtl-lenke" id="mtlUt">Log out</button>`);
      $('#mtlIgjen').onclick = () => location.reload();
      $('#mtlUt').onclick = () => sb.auth.signOut({ scope: 'local' });
      return;
    }
    const stotteId = MT.systemeier && new URLSearchParams(location.search).get('stotte') === '1' ? new URLSearchParams(location.search).get('firma') : null;
    let m;
    if (stotteId && !medlem.some(x => x.company_id === stotteId)) {
      const { data: fr } = await sb.from('companies').select('*').eq('id', stotteId).maybeSingle();
      if (fr) { m = { company_id: fr.id, role: 'admin', companies: fr, legacy_uid: session.user.id, tabs: null }; MT.stotte = true; }
    }
    if (!m) m = await velgFirma(medlem);
    if (!MT.stotte) try { sessionStorage.setItem('mtFirma', m.company_id); localStorage.setItem('mtFirma', m.company_id); } catch { }
    if (!MT.stotte) try { const u = new URL(location.href); if (u.searchParams.get('firma') !== m.company_id) { u.searchParams.set('firma', m.company_id); history.replaceState(null, '', u); } } catch { }
    MT.firma = m.companies; MT.firmaId = m.company_id; MT.medlemmer = medlem;
    MT.nivaa = m.role === 'owner' ? 4 : m.role === 'admin' ? 3 : 1;
    MT.minUid = m.legacy_uid || session.user.id;
    MT.faner = m.role === 'owner' ? null : (m.tabs || null); window.mtFanerListe = MT.faner || [];
    MT.epost = session.user.email;
    MT.ue = !!m.ue && m.role === 'employee'; window.mtUE = MT.ue; MT.stilling = m.stilling || ''; window.mtStilling = MT.stilling;
    window.mtTrtTilgang = trtLov();
    MT.session = session;
    skjulLogin();
    tegnTopp();
    if (MT.stotte) { const b = document.createElement('div'); b.className = 'mt-banner mt-stotte'; b.innerHTML = `<span><b>Support mode</b> – ${esc(MT.firma?.name || '')}. Read only. Hours and prices are hidden.</span><a href="${APP_URL}">Back to my company</a>`; document.body.prepend(b); document.documentElement.classList.add('mt-stottemodus'); }
    klarRes();
  }

  function varselBanner(tekst, knapp) {
    let b = document.getElementById('mtBanner');
    if (!b) { b = document.createElement('div'); b.id = 'mtBanner'; b.className = 'mt-banner'; document.body.prepend(b); }
    b.innerHTML = `<span>${esc(tekst)}</span><button type="button">${esc(knapp)}</button>`;
    b.querySelector('button').onclick = () => location.reload();
  }

  let startet = false;
  sb.auth.onAuthStateChange((ev, session) => {
    if (ev === 'SIGNED_OUT') { if (startet) varselBanner('You were logged out (maybe in another tab).', 'Log in again'); return; }
    if (startet && session && MT.session && session.user?.id !== MT.session.user?.id && (ev === 'SIGNED_IN' || ev === 'TOKEN_REFRESHED')) {
      varselBanner('Another user (' + (session.user?.email || '') + ') logged in in another tab. This tab still shows ' + (MT.epost || '') + '.', 'Switch to that user');
      return;
    }
    if (ev === 'PASSWORD_RECOVERY') { setTimeout(() => passordDialog(true), 0); }
    if (!startet && (ev === 'INITIAL_SESSION' || ev === 'SIGNED_IN')) {
      if (session || ev === 'INITIAL_SESSION') { startet = !!session; setTimeout(() => start(session), 0); }
    }
  });

  /* ---------------- Toppfelt: firma, bytt firma, passord, logg ut ---------------- */
  function tegnTopp() {
    const h1 = document.querySelector('header h1');
    if (h1) {
      h1.textContent = MT.firma?.name || 'Firma';
      if (MT.firma?.logo_url) { const img = document.createElement('img'); img.src = MT.firma.logo_url; img.alt = ''; img.className = 'mt-firmalogo'; h1.prepend(img); }
    }
    const bar = document.createElement('div'); bar.className = 'mt-bar';
    bar.innerHTML = `<span>${esc(MT.epost)}</span>
      ${MT.medlemmer.length > 1 ? '<button type="button" id="mtBytt">Switch company</button>' : ''}
      ${MT.systemeier ? '<button type="button" id="mtGodkj">Approvals</button>' : ''}
      ${MT.nivaa >= 3 ? '<button type="button" id="mtTilgang">Access</button>' : ''}${MT.nivaa >= 4 || MT.systemeier ? '<button type="button" id="mtFirmaBtn">' + (MT.systemeier ? 'Companies' : 'Company') + '</button>' : ''}
      <button type="button" id="mtPass">Password</button>
      <button type="button" id="mtUt">Log out</button>${window.mtSprakVelger ? window.mtSprakVelger() : ''}`;
    document.body.prepend(bar);
    $('#mtUt').onclick = () => sb.auth.signOut({ scope: 'local' });
    $('#mtPass').onclick = () => passordDialog(false);
    if ($('#mtBytt')) $('#mtBytt').onclick = () => { try { sessionStorage.removeItem('mtFirma'); localStorage.removeItem('mtFirma'); } catch { } location.href = APP_URL; };
    if ($('#mtFirmaBtn')) $('#mtFirmaBtn').onclick = firmaDialog;
    if ($('#mtTilgang')) $('#mtTilgang').onclick = tilgangDialog;
    if ($('#mtGodkj')) { $('#mtGodkj').onclick = godkjennDialog; oppdaterGodkj(); setInterval(oppdaterGodkj, 60000); }
    if ($('#mtGodkj') && new URLSearchParams(location.search).has('godkjenn')) setTimeout(godkjennDialog, 300);
    if (MT.session?.user?.user_metadata?.must_change_password) { setTimeout(() => passordDialog(true, true), 300); }
    else if (MT.session?.user?.user_metadata?.har_passord !== true && MT.session?.user?.app_metadata?.provider === 'email' && !MT.session.user.user_metadata?.passord_spurt) {
      // Første innlogging via lenke: be om å lage passord
      sb.auth.updateUser({ data: { passord_spurt: true } });
      setTimeout(() => passordDialog(true), 400);
    }
  }

  async function oppdaterGodkj() {
    const [{ data }, { data: uten }] = await Promise.all([sb.rpc('pending_members'), sb.rpc('unassigned_users')]);
    MT.utenFirma = uten || [];
    const n = (data || []).length + MT.utenFirma.length, b = $('#mtGodkj'); if (!b) return;
    b.textContent = n ? `Approvals (${n})` : 'Approvals';
    b.classList.toggle('mt-varsel', n > 0);
    return data || [];
  }

  async function godkjennDialog() {
    const liste = await oppdaterGodkj();
    const { data: alleFirma } = await sb.from('companies').select('id,name').order('name');
    const firmaValg = '<option value="">Choose company …</option>' + (alleFirma || []).map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join('');
    const d = dialog(`<div class="mt-skjema">
      <h2>New users waiting for approval</h2>
      <p class="mt-hint">Nobody gets access to a company until you approve them here.</p>
      ${MT.utenFirma.length ? `<h3>Not linked to a company</h3><div class="mt-folk">${MT.utenFirma.map(u => `<div><span>${esc(u.email)}<small>First login ${new Date(u.created_at).toLocaleString('nb-NO', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</small></span>
        <span class="mt-knapper"><select data-firma="${u.user_id}">${firmaValg}</select><select data-urolle="${u.user_id}"><option value="employee">Employee</option><option value="admin">Admin</option><option value="owner">Owner</option></select><button type="button" class="mt-primar" data-tildel="${u.user_id}">Approve</button><button type="button" data-avvis="${u.user_id}">Ignore</button></span></div>`).join('')}</div><h3>Waiting for a company</h3>` : ''}
      <div class="mt-folk">${liste.length ? liste.map(m => `<div><span>${esc(m.name || m.email)}<small>${esc(m.email)} · ${esc(m.company_name)} · ${esc({ owner: 'Owner', admin: 'Admin', employee: 'Employee' }[m.role] || m.role)} · ${new Date(m.created_at).toLocaleString('nb-NO', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</small></span>
        <span class="mt-knapper"><button type="button" class="mt-primar" data-ja="${m.company_id}|${m.user_id}">Approve</button><button type="button" data-nei="${m.company_id}|${m.user_id}">Reject</button></span></div>`).join('') : (MT.utenFirma.length ? '<p class="mt-hint">None.</p>' : '<p class="mt-hint">Nobody is waiting.</p>')}</div>
      <p class="mt-meld" id="mtGodkjMeld" role="status"></p>
      <div class="mt-knapper"><button type="button" id="mtGodkjLukk">Close</button></div></div>`);
    d.querySelector('#mtGodkjLukk').onclick = () => d.close();
    const beslutt = async (v, ja) => {
      const [c, u] = v.split('|');
      const { error } = await sb.rpc('decide_member', { p_company: c, p_user: u, p_approve: ja });
      if (error) { d.querySelector('#mtGodkjMeld').textContent = 'Error: ' + error.message; return; }
      d.close(); godkjennDialog();
    };
    d.querySelectorAll('[data-ja]').forEach(b => b.onclick = () => beslutt(b.dataset.ja, true));
    d.querySelectorAll('[data-nei]').forEach(b => b.onclick = () => beslutt(b.dataset.nei, false));
    d.querySelectorAll('[data-tildel]').forEach(b => b.onclick = async () => {
      const u = b.dataset.tildel;
      if (!d.querySelector(`[data-firma="${u}"]`).value) { d.querySelector('#mtGodkjMeld').textContent = 'Choose which company the person belongs to.'; return; }
      const { error } = await sb.rpc('assign_user', { p_user: u, p_company: d.querySelector(`[data-firma="${u}"]`).value, p_role: d.querySelector(`[data-urolle="${u}"]`).value });
      if (error) { d.querySelector('#mtGodkjMeld').textContent = 'Error: ' + error.message; return; }
      d.close(); godkjennDialog();
    });
    d.querySelectorAll('[data-avvis]').forEach(b => b.onclick = async () => {
      const { error } = await sb.rpc('dismiss_user', { p_user: b.dataset.avvis });
      if (error) { d.querySelector('#mtGodkjMeld').textContent = 'Error: ' + error.message; return; }
      d.close(); godkjennDialog();
    });
  }

  function dialog(html) {
    const d = document.createElement('dialog'); d.className = 'mt-dialog'; d.innerHTML = '<button type="button" class="mt-x" aria-label="Close">✕</button>' + html; d.querySelector('.mt-x').onclick = () => d.close();
    document.body.appendChild(d); d.showModal();
    d.addEventListener('close', () => d.remove());
    return d;
  }

  function passordDialog(forste, tvang) {
    const d = dialog(`<form method="dialog" class="mt-skjema">
      <h2>${forste ? 'Create a password' : 'Change password'}</h2>
      ${tvang ? '<p>You logged in with a temporary password. Choose your own password to continue.</p>' : forste ? '<p>Create a password so you can log in with email and password next time.</p>' : ''}
      <label>New password (at least 8 characters)<input type="password" id="mtNyPass" autocomplete="new-password" minlength="8"></label>
      <p class="mt-meld" id="mtPassMeld"></p>
      <div class="mt-knapper"><button type="button" class="mt-primar" id="mtLagrePass">Save</button>${tvang ? '' : `<button value="lukk">${forste ? 'Later' : 'Cancel'}</button>`}</div></form>`);
    if (tvang) d.addEventListener('cancel', e => e.preventDefault());
    d.querySelector('#mtLagrePass').onclick = async () => {
      const p = d.querySelector('#mtNyPass').value;
      if (p.length < 8) { d.querySelector('#mtPassMeld').textContent = 'The password must be at least 8 characters.'; return; }
      const { error } = await sb.auth.updateUser({ password: p, data: { har_passord: true, must_change_password: false } });
      d.querySelector('#mtPassMeld').textContent = error ? 'Error: ' + error.message : 'Password saved.';
      if (!error) setTimeout(() => d.close(), 900);
    };
  }

  async function lastOppLogo(firmaId, fil) {
    const sti = `${firmaId}/logo-${Date.now()}-${fil.name.replace(/[^A-Za-z0-9._-]+/g, '-')}`;
    const { error } = await sb.storage.from('filer').upload(sti, fil, { upsert: true, contentType: fil.type });
    if (error) throw error;
    const { data } = await sb.storage.from('filer').createSignedUrl(sti, 60 * 60 * 24 * 365 * 10);
    return data.signedUrl;
  }

  async function firmaDialog() {
    const { data: firmaer } = MT.systemeier ? await sb.from('companies').select('*').order('name') : { data: [MT.firma] };
    const kort = c => `<div class="mt-firma"><b>${esc(c.name)}</b><span>${esc([c.orgnr && 'Org.nr. ' + c.orgnr, c.address].filter(Boolean).join(' · '))}</span>
      <button type="button" data-rediger="${c.id}">Edit</button>${MT.systemeier && c.id !== MT.firmaId ? (MT.medlemmer.some(m => m.company_id === c.id) ? `<a href="?firma=${c.id}" class="mt-aapne">Open</a>` : `<a href="?firma=${c.id}&stotte=1" class="mt-aapne" title="Read only. Hours and prices are hidden.">Open (support)</a>`) : ''}</div>`;
    const { data: folk } = await sb.from('members').select('user_id,email,name,role').eq('company_id', MT.firmaId).order('name');
    const { data: inv } = await sb.from('invites').select('email,name,role').eq('company_id', MT.firmaId);
    const rolle = r => ({ owner: 'Owner', admin: 'Admin', employee: 'Employee' }[r] || r);
    const valg = (e, r) => `<select data-rolle="${esc(e)}">${['employee', 'admin', 'owner'].map(x => `<option value="${x}"${x === r ? ' selected' : ''}>${rolle(x)}</option>`).join('')}</select>`;
    const venter = (inv || []).filter(i => !(folk || []).some(f => (f.email || '').toLowerCase() === i.email.toLowerCase()));
    const d = dialog(`<div class="mt-skjema">
      <h2>${MT.systemeier ? 'Companies in the system' : 'Company'}</h2>
      <div class="mt-firmaliste">${(firmaer || []).map(kort).join('')}</div>
      <h3>People in ${esc(MT.firma?.name || '')}</h3>
      <p class="mt-hint">Employees added in the Employees tab get access the first time they log in. Admins see all hours, projects and prices.</p>
      <div class="mt-folk">${(folk || []).map(f => `<div><span>${esc(f.name || f.email)}<small>${esc(f.email)}</small></span><span class="mt-knapper">${MT.systemeier ? `<button type="button" data-tpass="${esc(f.email)}">Temporary password</button>` : ''}${valg(f.email, f.role)}</span></div>`).join('')}
      ${venter.map(i => `<div><span>${esc(i.name || i.email)}<small>${esc(i.email)} · not logged in yet</small></span>${valg(i.email, i.role)}</div>`).join('')}</div>
      ${MT.systemeier ? `<form id="mtTPForm" class="mt-grid"><label class="hel">Give someone a temporary password (also people who have never logged in)<input name="e" type="email" placeholder="their email" required></label><div class="hel mt-knapper"><button type="submit">Set temporary password</button></div></form>` : ''}
      <form id="mtNyPerson" class="mt-grid">
        <label>Email<input name="e" type="email" required></label>
        <label>Role<select name="r"><option value="admin">Admin</option><option value="owner">Owner</option><option value="employee">Employee</option></select></label>
        <div class="hel mt-knapper"><button type="submit">Add admin / owner</button></div>
      </form>
      ${MT.systemeier ? `<h3>New company</h3>
      <form id="mtNyttFirma" class="mt-grid">
        <label>Company name<input name="navn" required></label>
        <label>Org. no.<input name="orgnr"></label>
        <label class="hel">Address<input name="adr"></label>
        <label>First administrator – name<input name="anavn" required></label>
        <label>First administrator – email<input name="aepost" type="email" required></label>
        <p class="hel mt-hint">After you create it, you choose what the company should have (hours, containers, wells, warehouse …). The administrator logs in at mteknikk.com/app with "Get a login code by email" and then adds their own employees.</p>
        <div class="hel mt-knapper"><button class="mt-primar" type="submit">Create company</button></div>
      </form>` : ''}
      <p class="mt-meld" id="mtFirmaMeld" role="status"></p>
      <div class="mt-knapper"><button type="button" id="mtLukk">Close</button></div></div>`);
    const meld = t => { d.querySelector('#mtFirmaMeld').textContent = t; };
    d.querySelector('#mtLukk').onclick = () => d.close();
    d.querySelectorAll('[data-tpass]').forEach(b => b.addEventListener('click', () => { d.close(); tempPassDialog(b.dataset.tpass); }));
    const tpf = d.querySelector('#mtTPForm'); if (tpf) tpf.addEventListener('submit', e => { e.preventDefault(); const em = new FormData(tpf).get('e'); d.close(); tempPassDialog(em); });
    d.querySelectorAll('[data-rolle]').forEach(sel => sel.addEventListener('change', async () => {
      const { error } = await sb.rpc('set_member_role', { p_company: MT.firmaId, p_email: sel.dataset.rolle, p_role: sel.value });
      meld(error ? 'Could not change role: ' + error.message : 'Role saved.');
    }));
    d.querySelector('#mtNyPerson').addEventListener('submit', async e => {
      e.preventDefault(); const f = new FormData(e.target);
      const { error } = await sb.rpc('set_member_role', { p_company: MT.firmaId, p_email: f.get('e'), p_role: f.get('r') });
      if (error) return meld('Could not add: ' + error.message);
      d.close(); firmaDialog();
    });
    const ny = d.querySelector('#mtNyttFirma');
    if (ny) ny.addEventListener('submit', async e => {
      e.preventDefault(); const f = new FormData(ny);
      meld('Creating …');
      const { error } = await sb.rpc('create_company', { p_name: f.get('navn'), p_orgnr: f.get('orgnr') || null, p_address: f.get('adr') || null, p_admin_email: f.get('aepost'), p_admin_name: f.get('anavn') });
      if (error) return meld('Could not create: ' + error.message);
      d.close();
      const { data: nye } = await sb.from('companies').select('*').eq('name', f.get('navn')).order('created_at', { ascending: false }).limit(1);
      if (nye && nye[0]) redigerFirma(nye[0]); else firmaDialog();
    });
    d.querySelectorAll('[data-rediger]').forEach(b => b.addEventListener('click', () => {
      const c = (firmaer || []).find(x => x.id === b.dataset.rediger); d.close(); redigerFirma(c);
    }));
  }

  /* ---------- Hva hver bruker ser (faner) ---------- */
  const FANER = [['tHjem', 'Home'], ['tPlan', 'Production planning'], ['tRes', 'Asphalt plants'], ['tFlate', 'Fleet & maintenance'], ['tPs', 'Project overview'], ['tKart', 'Map'], ['tDbib', 'Datasheet library'], ['tFor', 'Log hours'], ['tCont', 'Containers'], ['tBronn', 'Wells & reports'], ['tLager', 'Warehouse'], ['tTrt', 'TRT/EED'], ['tPro', 'Projects'], ['tOver', 'Overview', 1], ['tAns', 'Employees', 1]];
  const STILLINGER = [['admin', 'Admin'], ['ansatt', 'Employee'], ['prosjektleder', 'Project manager'], ['selger', 'Sales'], ['container', 'Container driver'], ['ue_rorlegger', 'Subcontractor plumber (UE)'], ['mekaniker', 'Mechanic']];
  window.mtStillinger = STILLINGER;
  const MODULER = FANER.filter(x => x[0] !== 'tAns');
  const MENYFANER = ['tHjem', 'tPlan', 'tFlate', 'tPs', 'tKart', 'tDbib'];
  const firmaHar = (c, id) => id === 'tRes' ? /teknikk/i.test(c?.name || '') : id === 'tAns' || MENYFANER.includes(id) || (id === 'tTrt' ? !!c?.modules?.includes('tTrt') : (!c?.modules || c.modules.includes(id)));
  const trtLov = () => !MT.stotte && firmaHar(MT.firma, 'tTrt') && (MT.faner ? MT.faner.includes('tTrt') : MT.nivaa >= 4);
  function chipHtml(id, navn) { return `<span class="mt-chip" draggable="true" data-fane="${id}" tabindex="0" role="button" title="Drag, or click to move">${esc(navn)}</span>`; }
  function soneHtml(ja, nei, jaTekst, neiTekst) {
    return `<div class="mt-sone" data-sone="ja"><em>${jaTekst}</em>${ja.map(x => chipHtml(x[0], x[1])).join('')}</div>
      <div class="mt-sone av" data-sone="nei"><em>${neiTekst}</em>${nei.map(x => chipHtml(x[0], x[1])).join('')}</div>`;
  }
  /* root inneholder én eller flere grupper (.mt-dnd), hver med to soner. onChange(gruppeEl) kalles ved flytting. */
  function dnd(root, onChange) {
    let dra = null;
    const flytt = (c, sone) => { if (c.parentElement === sone) return; sone.appendChild(c); onChange && onChange(sone.closest('.mt-dnd')); };
    root.querySelectorAll('[data-fane]').forEach(c => {
      c.addEventListener('dragstart', e => { dra = c; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', c.dataset.fane); c.classList.add('dras'); });
      c.addEventListener('dragend', () => { c.classList.remove('dras'); dra = null; });
      const klikk = () => { const g = c.closest('.mt-dnd'); flytt(c, g.querySelector(c.parentElement.dataset.sone === 'ja' ? '[data-sone="nei"]' : '[data-sone="ja"]')); };
      c.addEventListener('click', klikk);
      c.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); klikk(); } });
    });
    root.querySelectorAll('.mt-sone').forEach(z => {
      z.addEventListener('dragover', e => { if (dra && dra.closest('.mt-dnd') === z.closest('.mt-dnd')) { e.preventDefault(); z.classList.add('over'); } });
      z.addEventListener('dragleave', () => z.classList.remove('over'));
      z.addEventListener('drop', e => { e.preventDefault(); z.classList.remove('over'); if (dra && dra.closest('.mt-dnd') === z.closest('.mt-dnd')) flytt(dra, z); });
    });
  }
  const valgte = g => [...g.querySelectorAll('[data-sone="ja"] [data-fane]')].map(c => c.dataset.fane);

  window.mtHarFane = id => !MT.faner ? true : (MT.faner.includes(id) && firmaHar(MT.firma, id));
  window.mtFaner = function () {
    const nav = document.getElementById('faner'); if (!nav) return;
    const tt = document.getElementById('tTrt'); if (tt) tt.hidden = !trtLov();
    const lov = id0 => { const id = id0 === 'tUe' ? 'tCont' : id0; if (MT.stilling === 'mekaniker' && !MT.stotte) return id === 'tFlate' || (id === 'tFor' && firmaHar(MT.firma, id) && (!MT.faner || MT.faner.includes(id))); if (id === 'tHjem' || id === 'tKommer' || id === 'tPlan' || id === 'tFlate' || id === 'tPs' || id === 'tKart') return true; if (id === 'tTrt') return trtLov(); return firmaHar(MT.firma, id) && (!MT.faner || MT.faner.includes(id)); };
    if (!MT.faner && !MT.firma?.modules) return;
    let aktivSkjult = false;
    nav.querySelectorAll('button[id]').forEach(b => {
      if (!lov(b.id)) { if (b.getAttribute('aria-pressed') === 'true') aktivSkjult = true; b.hidden = true; }
    });
    if (aktivSkjult) { const f = [...nav.querySelectorAll('button[id]')].find(b => !b.hidden); if (f) f.click(); }
    if (![...nav.querySelectorAll('button[id]')].some(b => !b.hidden)) nav.insertAdjacentHTML('afterend', '<p class="mt-hint" style="padding:20px">You have no tabs yet. Ask your administrator for access.</p>');
  };

  async function tilgangDialog() {
    const { data: folk, error } = await sb.from('members').select('user_id,email,name,role,tabs,status,ue,stilling').eq('company_id', MT.firmaId).eq('status', 'approved').order('name');
    if (error) return alert('Could not load people: ' + error.message);
    const liste = (folk || []).filter(f => f.role !== 'owner' && f.user_id && f.user_id !== MT.session.user.id);
    const rad = f => {
      const mulige = FANER.filter(x => firmaHar(MT.firma, x[0]) && (!x[2] || f.role === 'admin'));
      const synlig = f.tabs ? mulige.filter(x => f.tabs.includes(x[0])) : mulige;
      const skjult = mulige.filter(x => !synlig.includes(x));
      return `<div class="mt-tilg mt-dnd" data-uid="${f.user_id}"><div class="mt-tilg-navn"><b>${esc(f.name || f.email)}</b><small>${esc(f.email || '')} · ${f.role === 'admin' ? 'Admin' : f.ue ? 'Subcontractor (UE)' : 'Employee'}</small><label class="mt-uevalg">Position <select data-stilling="${f.user_id}">${STILLINGER.map(([k, n]) => `<option value="${k}"${(f.stilling || (f.role === 'admin' ? 'admin' : '')) === k ? ' selected' : ''}>${esc(n)}</option>`).join('')}${f.stilling || f.role === 'admin' ? '' : '<option value="" selected>Not set</option>'}</select></label>${f.role === 'employee' ? `<label class="mt-uevalg"><input type="checkbox" data-ue="${f.user_id}"${f.ue ? ' checked' : ''}> Subcontractor (UE) – no prices, orders need approval</label>` : ''}</div>
        ${soneHtml(synlig, skjult, 'Can see', 'Hidden')}</div>`;
    };
    const d = dialog(`<div class="mt-skjema mt-tilgang"><h2>What each person can see</h2>
      <p class="mt-hint">Choosing a position gives the standard tabs for it: Employee – Log hours. Container driver – Containers. Project manager – becomes Admin and sees everything (only the owner can choose this). Sales – Log hours and TRT/EED. Subcontractor plumber – Log hours, Projects (materials only, no prices) and Containers. You can adjust the tabs afterwards.</p>
      <p class="mt-hint">${esc(MT.firma?.name || '')}: drag tabs between <b>Can see</b> and <b>Hidden</b> (or click a tab to move it). Saved straight away; applies the next time the person opens the app. Only the parts this company has are shown. Owners see everything the company has. People show up here after their first login.</p>
      ${liste.length ? liste.map(rad).join('') : '<p class="mt-hint">No employees or admins yet.</p>'}
      <p class="mt-meld" id="mtTilgMeld" role="status"></p>
      <div class="mt-knapper"><button type="button" id="mtTilgLukk">Close</button></div></div>`);
    const meld = t => { d.querySelector('#mtTilgMeld').textContent = t; let el = document.getElementById('mtTilgToast'); if (!el) { el = document.createElement('div'); el.id = 'mtTilgToast'; el.style.cssText = 'position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:99999;background:#F37A0A;color:#111;font-weight:600;padding:10px 16px;border-radius:12px;box-shadow:0 6px 24px rgba(0,0,0,.4);max-width:90vw;text-align:center'; document.body.appendChild(el); } el.textContent = t; el.hidden = false; clearTimeout(el._t); if (t !== 'Saving …') el._t = setTimeout(() => { el.hidden = true; }, 3000); };
    d.querySelector('#mtTilgLukk').onclick = () => d.close();
    d.querySelectorAll('[data-ue]').forEach(c => c.addEventListener('change', async () => { meld('Saving …'); const { error } = await sb.rpc('set_member_ue', { p_company: MT.firmaId, p_user: c.dataset.ue, p_ue: c.checked }); meld(error ? 'Could not save: ' + error.message : 'Saved.'); }));
    d.querySelectorAll('[data-stilling]').forEach(c => { c.dataset.var = c.value; const lagre = async () => { if (!c.value || c.value === c.dataset.var) return; c.dataset.var = c.value; meld('Saving …'); const { error } = await sb.rpc('set_member_stilling', { p_company: MT.firmaId, p_user: c.dataset.stilling, p_stilling: c.value }); if (error) return meld('Could not save: ' + error.message); meld('Position saved. The person gets the new access the next time they open the app.'); d.close(); tilgangDialog(); }; c.addEventListener('change', lagre); c.addEventListener('input', lagre); c.addEventListener('blur', lagre); });
  dnd(d, async g => {
      meld('Saving …');
      const { error } = await sb.rpc('set_member_tabs', { p_company: MT.firmaId, p_user: g.dataset.uid, p_tabs: valgte(g) });
      meld(error ? 'Could not save: ' + error.message : 'Saved.');
    });
  }

  function lagPassord() {
    const ord = ['Bor', 'Stein', 'Fjell', 'Hammer', 'Kran', 'Truck', 'Dumper', 'Graver', 'Skjold', 'Bolt'];
    const a = new Uint32Array(3); crypto.getRandomValues(a);
    return ord[a[0] % ord.length] + '-' + ord[a[1] % ord.length].toLowerCase() + '-' + String(1000 + a[2] % 9000);
  }

  function tempPassDialog(email) {
    const d = dialog(`<form class="mt-skjema" id="mtTP"><h2>Temporary password</h2>
      <p class="mt-hint">For <b>${esc(email)}</b>. They log in at mteknikk.com/app with their email and this password, and must then choose their own password. If they have never logged in, a login is created for them. They still need to be approved and linked to a company.</p>
      <label>Temporary password (at least 8 characters)<input id="mtTPP" value="${esc(lagPassord())}" minlength="8" autocomplete="off"></label>
      <p class="mt-meld" id="mtTPMeld" role="status"></p>
      <textarea id="mtTPTekst" rows="4" readonly hidden></textarea>
      <div class="mt-knapper"><button type="submit" class="mt-primar" id="mtTPLagre">Save password</button><button type="button" id="mtTPKopi" hidden>Copy message</button><a id="mtTPSms" class="mt-aapne" hidden>Open in SMS</a><button type="button" id="mtTPLukk">Close</button></div></form>`);
    d.querySelector('#mtTPLukk').onclick = () => d.close();
    d.querySelector('#mtTP').addEventListener('submit', async e => {
      e.preventDefault();
      const pw = d.querySelector('#mtTPP').value, meld = t => { d.querySelector('#mtTPMeld').textContent = t; };
      if (pw.length < 8) return meld('At least 8 characters.');
      meld('Saving …');
      const { data, error } = await sb.functions.invoke('midlertidig-passord', { body: { email, password: pw } });
      if (error || !data?.ok) return meld('Could not save: ' + (data?.error || error?.message || 'unknown error'));
      meld(data.ny ? 'Login created with this password.' : 'Password changed.');
      const tekst = `Hi! Log in to the M Teknikk timesheet: https://mteknikk.com/app\nEmail: ${email}\nTemporary password: ${pw}\nYou will be asked to choose your own password.`;
      const t = d.querySelector('#mtTPTekst'); t.value = tekst; t.hidden = false;
      d.querySelector('#mtTPLagre').hidden = true;
      const k = d.querySelector('#mtTPKopi'); k.hidden = false;
      k.onclick = async () => { try { await navigator.clipboard.writeText(tekst); k.textContent = 'Copied'; } catch { t.select(); } };
      const sms = d.querySelector('#mtTPSms'); sms.hidden = false; sms.href = 'sms:?&body=' + encodeURIComponent(tekst);
    });
  }

  async function lenkeDialog(email) {
    const d = dialog(`<div class="mt-skjema"><h2>Login link</h2><p class="mt-hint">For <b>${esc(email)}</b>. The link logs them in once and works for a limited time. Send it only to this person, for example by SMS. After logging in they should create a password.</p>
      <p class="mt-meld" id="mtLMeld">Creating link …</p><textarea id="mtLTekst" rows="4" readonly hidden></textarea>
      <div class="mt-knapper"><button type="button" class="mt-primar" id="mtLKopi" hidden>Copy link</button><a id="mtLSms" class="mt-aapne" hidden>Open in SMS</a><button type="button" id="mtLLukk">Close</button></div></div>`);
    d.querySelector('#mtLLukk').onclick = () => d.close();
    const { data, error } = await sb.functions.invoke('innloggingslenke', { body: { email } });
    if (error || !data?.link) { d.querySelector('#mtLMeld').textContent = 'Could not create link: ' + (data?.error || error?.message || 'unknown error'); return; }
    const t = d.querySelector('#mtLTekst'); t.value = data.link; t.hidden = false;
    d.querySelector('#mtLMeld').textContent = '';
    const k = d.querySelector('#mtLKopi'); k.hidden = false;
    k.onclick = async () => { try { await navigator.clipboard.writeText(data.link); k.textContent = 'Copied'; } catch { t.select(); } };
    const sms = d.querySelector('#mtLSms'); sms.hidden = false;
    sms.href = 'sms:?&body=' + encodeURIComponent('Log in to M Teknikk timesheet: ' + data.link + ' – then create a password.');
  }

  function redigerFirma(c) {
    const d = dialog(`<form class="mt-skjema mt-grid" id="mtRed">
      <h2 class="hel">${esc(c.name)}</h2>
      <label>Company name<input name="name" value="${esc(c.name)}" required></label>
      <label>Org. no.<input name="orgnr" value="${esc(c.orgnr || '')}"></label>
      <label class="hel">Address<input name="address" value="${esc(c.address || '')}"></label>
      <label>Phone<input name="phone" value="${esc(c.phone || '')}"></label>
      <label>Email<input name="email" type="email" value="${esc(c.email || '')}"></label>
      <label class="hel">Logo (shown in the app and on reports)<input type="file" name="logo" accept="image/*"></label>
      ${c.logo_url ? `<img src="${esc(c.logo_url)}" alt="" class="mt-logoforh hel">` : ''}
      ${MT.systemeier ? `<div class="hel"><h3>What this company has</h3><p class="mt-hint">Drag the parts the company should use into <b>Included</b>. The company's admins then choose which of these each employee sees (the <b>Access</b> button).</p>
        <div class="mt-dnd" id="mtMod">${soneHtml(MODULER.filter(x => firmaHar(c, x[0])), MODULER.filter(x => !firmaHar(c, x[0])), 'Included', 'Not included')}</div></div>` : ''}
      <p class="mt-meld hel" id="mtRedMeld" role="status"></p>
      <div class="mt-knapper hel"><button class="mt-primar" type="submit">Save</button><button type="button" id="mtRedLukk">Cancel</button></div></form>`);
    d.querySelector('#mtRedLukk').onclick = () => d.close();
    if (d.querySelector('#mtMod')) dnd(d.querySelector('#mtMod'));
    d.querySelector('#mtRed').addEventListener('submit', async e => {
      e.preventDefault(); const f = new FormData(e.target); const meld = t => { d.querySelector('#mtRedMeld').textContent = t; };
      const upd = { name: f.get('name'), orgnr: f.get('orgnr') || null, address: f.get('address') || null, phone: f.get('phone') || null, email: f.get('email') || null };
      if (d.querySelector('#mtMod')) { const v = valgte(d.querySelector('#mtMod')); upd.modules = v; }
      try {
        const fil = f.get('logo'); if (fil && fil.size) { meld('Uploading logo …'); upd.logo_url = await lastOppLogo(c.id, fil); }
        const { error } = await sb.from('companies').update(upd).eq('id', c.id);
        if (error) throw error;
        meld('Saved.'); setTimeout(() => location.reload(), 700);
      } catch (err) { meld('Could not save: ' + (err.message || err)); }
    });
  }

  /* ---------------- Database (samme form som før) ---------------- */
  const lyttere = new Set();
  let kanal = null, ventende = null;
  function forelder(path) { const i = path.lastIndexOf('/'); return i < 0 ? '' : path.slice(0, i); }
  function siste(path) { return path.slice(path.lastIndexOf('/') + 1); }
  const lagSnap = rader => ({
    docs: rader.map(r => ({ id: r.id, data: () => r.data, exists: true })),
    size: rader.length, empty: !rader.length, metadata: { fromCache: false }
  });
  const lagDocSnap = (id, r) => ({ id, exists: !!r, data: () => (r ? r.data : undefined), metadata: { fromCache: false } });

  async function hentSamling(coll) {
    const ut = []; let fra = 0;
    for (;;) {
      const { data, error } = await sb.from('docs').select('id,data').eq('company_id', MT.firmaId).eq('coll', coll).range(fra, fra + 999);
      if (error) throw error;
      ut.push(...data); if (data.length < 1000) break; fra += 1000;
    }
    return ut;
  }
  async function hentDok(path) {
    const { data, error } = await sb.from('docs').select('id,data').eq('company_id', MT.firmaId).eq('path', path).maybeSingle();
    if (error) throw error; return data;
  }
  async function kjor(l, tving) {
    try {
      if (l.type === 'coll') {
        const rader = await hentSamling(l.path);
        const n = JSON.stringify(rader.map(r => [r.id, r.data]).sort((x, y) => x[0] < y[0] ? -1 : 1));
        if (!tving && l.sist === n) return; l.sist = n;
        l.cb(lagSnap(rader));
      } else {
        const r = await hentDok(l.path);
        const n = JSON.stringify(r ? r.data : null);
        if (!tving && l.sist === n) return; l.sist = n;
        l.cb(lagDocSnap(siste(l.path), r));
      }
    } catch (e) { l.err && l.err(e); }
  }
  function startKanal() {
    if (kanal) return;
    kanal = sb.channel('docs-' + MT.firmaId)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'docs', filter: 'company_id=eq.' + MT.firmaId }, p => {
        const path = (p.new && p.new.path) || (p.old && p.old.path); if (!path) { alleNy(); return; }
        varsle(path);
      })
      .subscribe();
    document.addEventListener('visibilitychange', () => { if (!document.hidden) alleNy(); });
  }
  const berort = new Set();
  function varsle(path) { berort.add(path); clearTimeout(ventende); ventende = setTimeout(tom, 150); }
  function tom() {
    const p = [...berort]; berort.clear();
    for (const l of lyttere) {
      if (l.type === 'doc' ? p.includes(l.path) : p.some(x => forelder(x) === l.path)) kjor(l);
    }
  }
  function alleNy() { for (const l of lyttere) kjor(l); }
  function lokalEndring(path) { varsle(path); }

  async function skriv(path, data) {
    const rad = { company_id: MT.firmaId, path, coll: forelder(path), id: siste(path), data: JSON.parse(JSON.stringify(data ?? {})) };
    const { error } = await sb.from('docs').upsert(rad, { onConflict: 'company_id,path' });
    if (error) { const e = new Error(error.message); e.code = 'permission_denied'; throw e; }
    lokalEndring(path);
  }
  async function slett(path) {
    const { error } = await sb.from('docs').delete().eq('company_id', MT.firmaId).eq('path', path);
    if (error) { const e = new Error(error.message); e.code = 'permission_denied'; throw e; }
    lokalEndring(path);
  }

  function docRef(path) {
    return {
      id: siste(path), path,
      async get() { return lagDocSnap(siste(path), await hentDok(path)); },
      set: data => skriv(path, data),
      update: async data => { const r = await hentDok(path); return skriv(path, { ...(r ? r.data : {}), ...data }); },
      delete: () => slett(path),
      collection: n => collRef(path + '/' + n),
      onSnapshot(cb, err) { startKanal(); const l = { type: 'doc', path, cb, err }; lyttere.add(l); kjor(l); return () => lyttere.delete(l); }
    };
  }
  function collRef(path) {
    return {
      id: siste(path), path,
      doc: id => docRef(path + '/' + (id || (Date.now().toString(36) + Math.random().toString(36).slice(2, 7)))),
      async get() { return lagSnap(await hentSamling(path)); },
      onSnapshot(cb, err) { startKanal(); const l = { type: 'coll', path, cb, err }; lyttere.add(l); kjor(l); return () => lyttere.delete(l); }
    };
  }
  const db = { doc: docRef, collection: collRef };

  /* ---------------- Bruker ---------------- */
  const user = {
    id: async () => MT.minUid,
    me: async () => ({ id: MT.minUid, email: MT.epost, name: navnAv(MT.minUid) }),
    canEdit: async () => MT.nivaa >= 3,
    isOwner: async () => MT.nivaa >= 4,
    async profiles(ids) {
      const { data } = await sb.from('members').select('user_id, legacy_uid, name, email').eq('company_id', MT.firmaId);
      const ut = {};
      for (const m of data || []) {
        const n = { name: m.name || (m.email || '').split('@')[0] };
        ut[m.user_id] = n; if (m.legacy_uid) ut[m.legacy_uid] = n;
      }
      const r = {}; for (const i of ids || []) if (ut[i]) r[i] = ut[i]; return r;
    },
    async members() {
      const { data } = await sb.from('members').select('user_id, legacy_uid, name, email, status').eq('company_id', MT.firmaId);
      return (data || []).filter(m => m.status === 'approved').map(m => ({ id: m.legacy_uid || m.user_id, name: m.name || (m.email || '').split('@')[0], email: m.email || '' }));
    }
  };
  function navnAv() { return MT.medlemmer?.find(m => m.company_id === MT.firmaId)?.name || ''; }

  /* ---------------- Filer ---------------- */
  const assets = {
    async upload(fil) {
      const navn = (fil.name || 'fil').replace(/[^A-Za-z0-9._-]+/g, '-');
      const sti = `${MT.firmaId}/${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}-${navn}`;
      const { error } = await sb.storage.from('filer').upload(sti, fil, { contentType: fil.type || undefined });
      if (error) throw error;
      const { data } = await sb.storage.from('filer').createSignedUrl(sti, 60 * 60 * 24 * 365 * 10);
      return { id: sti, url: data.signedUrl };
    }
  };

  /* ---------------- Nedlasting ---------------- */
  const downloads = {
    async save({ filename, data, mimeType }) {
      const blob = data instanceof Blob ? data : new Blob([data], { type: mimeType || (filename.endsWith('.csv') ? 'text/csv;charset=utf-8' : filename.endsWith('.html') ? 'text/html;charset=utf-8' : 'application/octet-stream') });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename;
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    }
  };

  /* ---------------- Dokumentlesing: lokalt i nettleseren (mt-les.js), ingen betalt tjeneste ---------------- */
  const sample = { limits: (...a) => window.mtLes ? window.mtLes.limits(...a) : Promise.resolve(null), json: (...a) => window.mtLes ? window.mtLes.json(...a) : Promise.reject({ code: 'not_granted' }) };

  /* ---------------- claude.use ---------------- */
  window.claude = {
    async use(navn) {
      await klar;
      if (navn === 'db') return db;
      if (navn === 'user') return user;
      if (navn === 'assets') return assets;
      if (navn === 'downloads') return downloads;
      if (navn === 'sample') return sample;
      return null;
    }
  };
})();
