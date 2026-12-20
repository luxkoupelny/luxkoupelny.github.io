/* LENKA – společné funkce obou aplikací (Odesílání, Správa) */
'use strict';

/** Parametry z adresy (?s=…&k=…) – uloží se, aby aplikace z plochy fungovala i bez nich. */
function parametry(klicUlozeni) {
  const q = new URLSearchParams(location.search || location.hash.replace(/^#/, '?'));
  const p = { s: q.get('s') || '', d: q.get('d') || '', k: q.get('k') || '', a: q.get('a') || '', u: q.get('u') || '' };
  if (q.has('prihlasit')) { localStorage.removeItem(klicUlozeni); return p; }   // nové přihlášení (jiná instalace)
  if (p.s && (p.k || p.a || p.u)) {
    localStorage.setItem(klicUlozeni, JSON.stringify(p));
    return p;
  }
  try { return JSON.parse(localStorage.getItem(klicUlozeni)) || p; } catch (e) { return p; }
}

function adresaApi(p) {
  return 'https://script.google.com/' + (p.d ? 'a/macros/' + p.d + '/' : 'macros/') + 's/' + p.s + '/exec';
}

/** Volání Apps Scriptu. Chyba s .trvala = server požadavek odmítl (nemá smysl opakovat). */
async function api(p, data) {
  let r;
  try {
    r = await fetch(adresaApi(p), { method: 'POST', body: JSON.stringify(data),
      headers: { 'Content-Type': 'text/plain;charset=utf-8' }, redirect: 'follow' });
  } catch (e) { throw new Error('Není spojení se serverem'); }
  let j;
  try { j = await r.json(); } catch (e) { throw new Error('Server neodpověděl (' + r.status + ')'); }
  if (!j.ok) {
    const e = new Error(j.chyba || 'Chyba serveru');
    e.trvala = /Neplatný|Nepodporovaný|větší než|Prázdný|odepřen|nenalezen|Zadejte|Vložte|nemám přístup/.test(e.message);
    throw e;
  }
  return j.data;
}

const jeIos = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const jeZPlochy = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

/** Manifest pro instalaci na plochu (iPhone ho vynechá a uloží aktuální adresu i s kódem). */
function pripojManifest(soubor) {
  if (jeIos) return;
  const l = document.createElement('link'); l.rel = 'manifest'; l.href = soubor;
  document.head.append(l);
}

let instalace = null;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); instalace = e; document.dispatchEvent(new Event('lze-instalovat')); });

/** Návod „Přidat na plochu“ podle telefonu. box = <details>, odkaz = adresa k zkopírování. */
/** obe = vždy návod pro telefon i počítač (aktuální zařízení první, označené). */
function navodPlocha(box, odkaz, klicSkryti, tykat, obe) {
  if (jeZPlochy || localStorage.getItem(klicSkryti)) { box.hidden = true; return; }
  const ua = navigator.userAgent;
  const vestaveny = /FBAN|FBAV|FB_IAB|Instagram|Messenger|Line\/|GSA\/|; wv\)|WhatsApp|Viber|Snapchat/.test(ua);
  let kroky;
  if (vestaveny) {
    box.open = true;
    kroky = ['Teď máte odkaz otevřený uvnitř jiné aplikace (Messenger, WhatsApp, Gmail…), ta ukládání na plochu neumí.',
      'Zkopírujte odkaz tlačítkem níže.',
      'Otevřete <b>' + (jeIos ? 'Safari' : 'Chrome') + '</b>, vložte odkaz do adresního řádku a pokračujte podle návodu tam.'];
  } else if (jeIos) {
    kroky = ['Otevřete odkaz v <b>Safari</b>.', 'Dole klepněte na <b>Sdílet</b> (čtvereček se šipkou ⬆️).',
      'Zvolte <b>Přidat na plochu</b> → <b>Přidat</b>.'];
  } else if (!/Mobi|Android/.test(ua)) {
    kroky = ['V <b>Chrome</b> nebo <b>Edge</b> klepněte vpravo v adresním řádku na ikonu <b>Instalovat</b> (počítač se šipkou / ⊕).',
      'Nebo menu <b>⋮</b> → <b>Uložit a sdílet</b> → <b>Instalovat stránku jako aplikaci</b> (v Edge: <b>Aplikace → Nainstalovat</b>).',
      'Aplikace pak bude v nabídce Start a na liště jako samostatné okno.'];
  } else if (/SamsungBrowser/.test(ua)) {
    kroky = ['Dole klepněte na <b>☰ Menu</b>.', 'Zvolte <b>Přidat stránku do</b> → <b>Domovská obrazovka</b>.'];
  } else {
    kroky = ['Vpravo nahoře klepněte na <b>⋮</b>.', 'Zvolte <b>Přidat na plochu</b> nebo <b>Instalovat aplikaci</b>.'];
  }
  if (tykat) kroky = kroky.map(k => k.replace('máte', 'máš').replace('Zkopírujte', 'Zkopíruj').replace('Otevřete', 'Otevři').replace('vložte', 'vlož')
    .replace('pokračujte', 'pokračuj').replace('klepněte', 'klepni').replace('Klepněte', 'Klepni').replace('Zvolte', 'Zvol'));
  let obsah = '<ol>' + kroky.map(k => '<li>' + k + '</li>').join('') + '</ol>';
  if (obe && !vestaveny) {
    const t = k => tykat ? k.replace('Otevřete', 'Otevři').replace(/klepněte/g, 'klepni').replace(/Klepněte/g, 'Klepni').replace(/Zvolte/g, 'Zvol') : k;
    const tady = jeIos ? 'iphone' : /Mobi|Android/.test(ua) ? 'android' : 'pc';
    const skupiny = [
      ['iphone', 'iPhone (Safari)', ['Otevřete odkaz v <b>Safari</b>.', 'Dole klepněte na <b>Sdílet</b> (čtvereček se šipkou ⬆️).', 'Zvolte <b>Přidat na plochu</b> → <b>Přidat</b>.']],
      ['android', 'Telefon s Androidem (Chrome)', ['Vpravo nahoře klepněte na <b>⋮</b>.', 'Zvolte <b>Přidat na plochu</b> nebo <b>Instalovat aplikaci</b>.']],
      ['pc', 'Počítač (Chrome, Edge)', ['V adresním řádku vpravo klepněte na ikonu <b>Instalovat</b> (⊕), nebo menu <b>⋮</b> → <b>Uložit a sdílet</b> → <b>Instalovat stránku jako aplikaci</b>.']]
    ].sort((a, b) => (b[0] === tady) - (a[0] === tady));
    obsah = skupiny.map(g => '<p style="margin:10px 0 2px"><b>' + g[1] + '</b>' + (g[0] === tady ? ' – ' + (tykat ? 'tvoje' : 'vaše') + ' zařízení' : '') + '</p><ol>' + g[2].map(k => '<li>' + t(k) + '</li>').join('') + '</ol>').join('');
  }
  box.innerHTML = '<summary>📲 ' + (obe ? 'Přidat na plochu telefonu nebo počítače' : /Mobi|Android/.test(ua) ? 'Přidat na plochu telefonu' : 'Nainstalovat jako aplikaci do počítače') + '</summary>' +
    '<button type="button" class="tlacitko zlate" data-instalovat hidden>📲 Nainstalovat na plochu</button>' +
    obsah +
    '<button type="button" class="tlacitko vedlejsi" data-kopirovat>Kopírovat odkaz</button>' +
    '<button type="button" class="tlacitko odkaz" data-skryt>Už mám na ploše, skrýt</button>';
  const inst = box.querySelector('[data-instalovat]');
  const ukazInst = () => { if (instalace) { inst.hidden = false; box.open = true; } };
  ukazInst(); document.addEventListener('lze-instalovat', ukazInst);
  inst.onclick = async () => { instalace.prompt(); const v = await instalace.userChoice; if (v.outcome === 'accepted') box.hidden = true; };
  box.querySelector('[data-kopirovat]').onclick = ev => kopiruj(odkaz, ev.target);
  box.querySelector('[data-skryt]').onclick = () => { localStorage.setItem(klicSkryti, '1'); box.hidden = true; };
}

async function kopiruj(text, tlacitko) {
  let ok = false;
  try { await navigator.clipboard.writeText(text); ok = true; } catch (e) {
    const t = document.createElement('textarea'); t.value = text; document.body.append(t); t.select();
    try { ok = document.execCommand('copy'); } catch (e2) { ok = false; }
    t.remove();
  }
  if (tlacitko) {
    const puvodni = tlacitko.textContent;
    tlacitko.textContent = ok ? 'Zkopírováno ✓' : 'Nepodařilo se zkopírovat';
    setTimeout(() => { tlacitko.textContent = puvodni; }, 2000);
  }
  return ok;
}

function toast(text) {
  const t = document.createElement('div'); t.className = 'toast'; t.textContent = text;
  document.body.append(t); setTimeout(() => t.remove(), 2500);
}

function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]); }

if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => {});

/** Kontrola účtu (stejná jako na serveru): modulo 11, kód banky podle číselníku ČNB, IBAN modulo 97. → { chyba } / { varovani } / {} */
const KODY_BANK = '0100 0300 0600 0710 0800 2010 2060 2070 2100 2200 2220 2250 2260 2275 2600 2700 3030 3050 3060 3500 4000 4300 5500 5800 6000 6100 6200 6210 6300 6363 6700 6800 7910 7950 7960 7970 7990 8030 8040 8060 8090 8150 8190 8198 8199 8200 8220 8250 8255 8265 8270 8280 8293 8299 8500'.split(' ');
function kontrolaUctu(ucet) {
  const u = String(ucet || '').replace(/\s/g, '').toUpperCase();
  if (!u) return {};
  const m = /^(?:(\d{1,6})-)?(\d{2,10})\/(\d{4})$/.exec(u);
  const mod11 = (t, vahy) => t.padStart(vahy.length, '0').split('').reduce((s, c, i) => s + Number(c) * vahy[i], 0) % 11 === 0;
  if (m) {
    if (m[1] && !mod11(m[1], [10, 5, 8, 4, 2, 1])) return { chyba: 'Předčíslí účtu ' + m[1] + ' nemá platný kontrolní součet – překlep?' };
    if (!mod11(m[2], [6, 3, 7, 9, 10, 5, 8, 4, 2, 1])) return { chyba: 'Číslo účtu ' + m[2] + ' nemá platný kontrolní součet – překlep?' };
    if (KODY_BANK.indexOf(m[3]) < 0) return { varovani: 'Kód banky ' + m[3] + ' není v číselníku ČNB – ověřte.' };
    return {};
  }
  if (/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(u)) {
    const n = (u.slice(4) + u.slice(0, 4)).replace(/[A-Z]/g, c => String(c.charCodeAt(0) - 55));
    let z = 0; for (let i = 0; i < n.length; i += 7) z = Number(String(z) + n.slice(i, i + 7)) % 97;
    return z === 1 ? {} : { chyba: 'IBAN nemá platný kontrolní součet – překlep?' };
  }
  return { chyba: 'Účet zadejte jako 123456789/0800, 19-123456789/0710 nebo IBAN.' };
}
