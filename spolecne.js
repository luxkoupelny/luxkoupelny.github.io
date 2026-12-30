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
/** Manifest pro instalaci. S odkazem: start_url = celý odkaz i s klíčem (ikona na ploše pak funguje,
 *  i když si prohlížeč klíč nepamatuje – např. odkaz poprvé otevřený z WhatsAppu). */
function pripojManifest(soubor, odkaz) {
  if (jeIos) return;
  const l = document.createElement('link'); l.rel = 'manifest'; l.href = soubor;
  if (!odkaz) { document.head.append(l); return; }
  fetch(soubor, { cache: 'no-cache' }).then(r => r.json()).then(m => {
    const abs = u => new URL(u, new URL(soubor, location.href)).href;
    m.id = abs(m.id || m.start_url); m.scope = abs(m.scope); m.start_url = odkaz;
    (m.icons || []).forEach(i => { i.src = abs(i.src); });
    l.href = 'data:application/manifest+json,' + encodeURIComponent(JSON.stringify(m));
    document.head.append(l);
  }).catch(() => document.head.append(l));
}

let instalace = null;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); instalace = e; document.dispatchEvent(new Event('lze-instalovat')); });

/** Instalace do počítače – názvy přesně podle českého Chromu 159 (ověřeno 29.12.2026). Na našich stránkách nabízí „Instalovat aplikaci <název>“,
 *  po instalaci „Otevřít v aplikaci <název>“ a událost beforeinstallprompt (zlaté tlačítko) už nepřijde. */
function krokyPc() {
  const m = document.querySelector('meta[name="apple-mobile-web-app-title"]'), nazev = esc(m ? m.content : document.title);
  return ['<b>Chrome:</b> vpravo v adresním řádku klepněte na <b>Instalovat</b> a potvrďte <b>Instalovat</b>.',
    'Není tam? Vpravo nahoře <b>⋮</b> → <b>Odeslat, uložit a sdílet</b> (někdy jen <b>Uložit a sdílet</b>) → <b>Instalovat aplikaci ' + nazev + '…</b>',
    'Je tam místo toho <b>Otevřít v aplikaci</b>? Pak už je aplikace v počítači nainstalovaná a klepnutím se otevře.',
    '<b>Edge:</b> vpravo nahoře <b>…</b> → <b>Další nástroje</b> → <b>Aplikace</b> → <b>Nainstalovat tento web jako aplikaci</b>.',
    'V anonymním okně instalace nejde. Hotovou aplikaci najdete v nabídce Start.'];
}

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
    kroky = krokyPc();
  } else if (/SamsungBrowser/.test(ua)) {
    kroky = ['Dole klepněte na <b>☰ Menu</b>.', 'Zvolte <b>Přidat stránku do</b> → <b>Domovská obrazovka</b>.'];
  } else {
    kroky = ['Vpravo nahoře klepněte na <b>⋮</b>.', 'Zvolte <b>Přidat na plochu</b> nebo <b>Instalovat aplikaci</b>.'];
  }
  const tyk = k => tykat ? [['máte', 'máš'], ['Zkopírujte', 'Zkopíruj'], ['Otevřete', 'Otevři'], ['vložte', 'vlož'], ['pokračujte', 'pokračuj'], ['klepněte', 'klepni'],
    ['Klepněte', 'Klepni'], ['Zvolte', 'Zvol'], ['potvrďte', 'potvrď'], ['najdete', 'najdeš']].reduce((x, [a, b]) => x.replaceAll(a, b), k) : k;
  kroky = kroky.map(tyk);
  let obsah = '<ol>' + kroky.map(k => '<li>' + k + '</li>').join('') + '</ol>';
  if (obe && !vestaveny) {
    const tady = jeIos ? 'iphone' : /Mobi|Android/.test(ua) ? 'android' : 'pc';
    const skupiny = [
      ['iphone', 'iPhone (Safari)', ['Otevřete odkaz v <b>Safari</b>.', 'Dole klepněte na <b>Sdílet</b> (čtvereček se šipkou ⬆️).', 'Zvolte <b>Přidat na plochu</b> → <b>Přidat</b>.']],
      ['android', 'Telefon s Androidem (Chrome)', ['Vpravo nahoře klepněte na <b>⋮</b>.', 'Zvolte <b>Přidat na plochu</b> nebo <b>Instalovat aplikaci</b>.']],
      ['pc', 'Počítač (Chrome, Edge)', krokyPc()]
    ].sort((a, b) => (b[0] === tady) - (a[0] === tady));
    obsah = skupiny.map(g => '<p style="margin:10px 0 2px"><b>' + g[1] + '</b>' + (g[0] === tady ? ' – ' + (tykat ? 'tvoje' : 'vaše') + ' zařízení' : '') + '</p><ol>' + g[2].map(k => '<li>' + tyk(k) + '</li>').join('') + '</ol>').join('');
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

/* Aplikace LUX BIG BOSS pro Kolju (lux.html): jen na jejích stránkách (nikdy v LUX Doklady odesílatelů, index.html) Poslat doklad, Zaplatit a Zakázky a lidé odkaz „← Zpět“ zpět na dlaždice */
(() => {
  if (!/\/(lux-doklad|lux-platby|lux-zakazky)\.html$/.test(location.pathname)) return;
  let zpet = '';
  try { zpet = localStorage.getItem('lux-rozcestnik') || ''; } catch (e) { return; }
  if (!zpet) return;
  const vloz = () => {
    const k = document.querySelector('.karta');
    if (!k || k.querySelector('.zpet')) return;
    const a = document.createElement('a'); a.className = 'zpet'; a.href = zpet; a.textContent = '← Zpět';
    k.prepend(a);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', vloz); else vloz();
})();
