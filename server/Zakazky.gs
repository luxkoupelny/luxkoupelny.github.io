// VERZE 2026-12-24 11:28 · LUX Koupelny · Zakazky.gs   (při vložení zkontrolujte v LUX ADMIN → Nastavení → Verze serveru)
const VERZE_ZAKAZKY = '2026-12-24 11:28';
/**
 * LUX Koupelny – Zakazky.gs
 * ----------------------------------------------------------------------------
 * Zakázky (pojmenované podle lokality) a kdo na nich pracuje.
 *
 *  - Kolja si je spravuje sám na stránce zakazky.html (počítač), odkaz s tokenem KLIENT_TOKEN
 *    (stejný jako stránka K zaplacení; „Nový odkaz“ v LUX ADMIN zneplatní oba).
 *  - Odesílatel v aplikaci LUX Doklady vidí jen zakázky, ke kterým ho Kolja přiřadil
 *    (kdo má „Všechny zakázky“, vidí všechny aktivní – náčelník).
 *  - Ke každému dokladu se uloží ID zakázky (list Příjem, sloupec Zakázka); LUX Účetní ji ukazuje a filtruje.
 *
 * List „Zakázky“: ID | Název | Aktivní | Kdo na ní pracuje („kód organizace|Jméno Příjmení“, oddělené novým řádkem) | Založeno
 * Kolja tu i přidává a odebírá odesílatele (jméno + e-mail → odkaz s návodem e-mailem, stejný jako z LUX Účetní).
 * Vlastnost ZAKAZKY_VSE: JSON seznam osob („kód|jméno“), které vidí všechny zakázky.
 */

const LIST_ZAKAZKY = 'Zakázky';
const ZK = { ID: 1, NAZEV: 2, AKTIVNI: 3, LIDE: 4, ZALOZENO: 5 };
const ZK_HLAVICKA = ['ID', 'Název zakázky', 'Aktivní', 'Kdo na ní pracuje (kód organizace|jméno)', 'Založeno'];
const BEZ_ZAKAZKY = 'bez';   // doklad, který k žádné zakázce nepatří (režie, nářadí, palivo…)

function listZakazek_(ss) {
  ss = ss || SpreadsheetApp.openById(prop_('SPREADSHEET_ID'));
  let sh = ss.getSheetByName(LIST_ZAKAZKY);
  if (!sh) {
    sh = ss.insertSheet(LIST_ZAKAZKY);
    sh.getRange(1, 1, 1, ZK_HLAVICKA.length).setValues([ZK_HLAVICKA])
      .setFontWeight('bold').setBackground('#13253d').setFontColor('#ffffff');
    sh.setFrozenRows(1);
    sh.setColumnWidth(ZK.NAZEV, 260); sh.setColumnWidth(ZK.LIDE, 360);
  }
  return sh;
}

/** Všechny zakázky: [{ id, nazev, aktivni, lide: ['kód|jméno'], radek }] v pořadí listu. */
function nactiZakazky_(ss) {
  const sh = listZakazek_(ss);
  if (sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, ZK_HLAVICKA.length).getValues()
    .map((r, i) => ({ id: String(r[ZK.ID - 1]).trim(), nazev: String(r[ZK.NAZEV - 1]).trim(), aktivni: r[ZK.AKTIVNI - 1] === true,
      lide: String(r[ZK.LIDE - 1] || '').split('\n').map(x => x.trim()).filter(Boolean), radek: i + 2 }))
    .filter(z => z.id && z.nazev);
}

function zakazkyVse_() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('ZAKAZKY_VSE') || '[]'); } catch (e) { return []; }
}

/** Názvy zakázek podle ID (i ukončených) – pro LUX Účetní a přehledy. */
function nazvyZakazek_(ss) {
  const m = {};
  try { nactiZakazky_(ss).forEach(z => { m[z.id] = z.nazev; }); } catch (e) { /* bez listu nic */ }
  return m;
}

/**
 * Pro aplikaci odesílání (jedna organizace): aktivní zakázky a kdo z organizace na nich pracuje.
 * { seznam: [{ id, nazev, lide: ['Jméno Příjmení'] }], vse: ['Jméno Příjmení'] } – telefon si vybere podle toho, kdo posílá.
 */
function zakazkyProOdesilatele_(kod) {
  const pref = kod + '|';
  const jmena = l => l.filter(x => x.indexOf(pref) === 0).map(x => x.slice(pref.length));
  const seznam = nactiZakazky_().filter(z => z.aktivni).map(z => ({ id: z.id, nazev: z.nazev, lide: jmena(z.lide) }));
  return { seznam, vse: jmena(zakazkyVse_()) };
}

/** ID zakázky z telefonu → hodnota do listu Příjem (neznámou zakázku nezahodí, doklad se musí přijmout vždy). */
function zakazkaDokladu_(id) {
  id = String(id || '').trim();
  if (id === BEZ_ZAKAZKY) return BEZ_ZAKAZKY;
  return /^Z\d{1,5}$/.test(id) ? id : '';
}

// ============================================================================
// API STRÁNKY ZAKÁZKY (zakazky.html, token KLIENT_TOKEN)
// ============================================================================
function apiZakazky_(p) {
  const t = PropertiesService.getScriptProperties().getProperty('KLIENT_TOKEN');
  if (!t || p.t !== t) throw new Error('Odkaz je neplatný. Požádejte o nový.');
  const ss = SpreadsheetApp.openById(prop_('SPREADSHEET_ID'));
  if (p.akce === 'zakazky_rozcestnik') return rozcestnik_(ss);
  if (p.akce !== 'zakazky_prehled') {
    const lock = LockService.getScriptLock(); lock.waitLock(30 * 1000);
    try { upravZakazky_(ss, p); } finally { lock.releaseLock(); }
  }
  return prehledZakazek_(ss);
}

function upravZakazky_(ss, p) {
  const sh = listZakazek_(ss);
  const vse = nactiZakazky_(ss);
  const najdi = () => { const z = vse.find(x => x.id === String(p.id || '')); if (!z) throw new Error('Zakázka nenalezena. Obnovte stránku.'); return z; };
  const nazev = () => {
    const n = String(p.nazev || '').replace(/\s+/g, ' ').trim().slice(0, 60);
    if (!n) throw new Error('Zadejte název zakázky (např. lokalitu).');
    if (vse.some(x => x.id !== p.id && x.nazev.toLowerCase() === n.toLowerCase())) throw new Error('Zakázka „' + n + '“ už existuje.');
    return n;
  };
  const osoba = () => {
    const o = String(p.osoba || '').trim();
    if (!/^[a-f0-9]{32}\|.+$/.test(o)) throw new Error('Neznámý odesílatel. Obnovte stránku.');
    return o;
  };
  switch (p.akce) {
    case 'zakazky_pridat': {
      const n = nazev();
      const cislo = vse.reduce((m, z) => Math.max(m, Number(z.id.slice(1)) || 0), 0) + 1;
      const id = 'Z' + String(cislo).padStart(3, '0');
      const lide = (p.lide || []).map(String).filter(x => /^[a-f0-9]{32}\|.+$/.test(x)).slice(0, 100);
      const r = Math.max(sh.getLastRow() + 1, 2);
      sh.getRange(r, 1, 1, ZK_HLAVICKA.length).setValues([[id, n, true, lide.join('\n'), new Date()]]);
      sh.getRange(r, ZK.AKTIVNI).insertCheckboxes().check();
      return;
    }
    case 'zakazky_prejmenovat': { const z = najdi(); sh.getRange(z.radek, ZK.NAZEV).setValue(nazev()); return; }
    case 'zakazky_aktivni': { const z = najdi(); sh.getRange(z.radek, ZK.AKTIVNI).insertCheckboxes().setValue(!!p.aktivni); return; }
    case 'zakazky_smazat': {
      // Smazat jde jen zakázku bez dokladů (jinak ukončit)
      const z = najdi();
      if (pocetDokladuZakazek_(ss)[z.id]) throw new Error('Zakázka už má doklady – nejde smazat, jen ukončit.');
      sh.deleteRow(z.radek);
      return;
    }
    case 'zakazky_prirazeni': {
      const z = najdi(), o = osoba();
      const lide = z.lide.filter(x => x !== o);
      if (p.ano) lide.push(o);
      sh.getRange(z.radek, ZK.LIDE).setValue(lide.join('\n'));
      return;
    }
    case 'zakazky_osoba_pridat': {
      // Kolja přidá odesílatele (jméno + e-mail) a hned mu odejde odkaz s návodem; vybrané zakázky se rovnou přiřadí
      const od = listOdesilatelu_();
      const r = radekPodleKodu_(od, p.k);
      const jmeno = String(p.jmeno || '').replace(/\s+/g, ' ').trim();
      if (!platneJmenoOsoby_(jmeno)) throw new Error('Zadej jméno i příjmení, např. Jan Novák.');
      const email = emaily_(p.email).split(', ')[0] || '';
      if (!email) throw new Error('Zadej e-mail, přijde na něj odkaz s návodem.');
      posliOdkazOsobe_(od, r, jmeno, email);   // nejdřív e-mail: když neodejde, nic se nepřidá
      pridejOsobu_(od, r, jmeno, email);
      const klic = p.k + '|' + jmeno;
      vse.filter(z => (p.zakazky || []).indexOf(z.id) >= 0 && z.lide.indexOf(klic) < 0)
        .forEach(z => sh.getRange(z.radek, ZK.LIDE).setValue(z.lide.concat([klic]).join('\n')));
      return;
    }
    case 'zakazky_poslat_odkaz': {
      const od = listOdesilatelu_();
      const r = radekPodleKodu_(od, p.k);
      const o = nactiOsoby_(od, r).find(x => x.jmeno === String(p.jmeno || '').trim());
      if (!o) throw new Error('Odesílatel nenalezen. Obnov stránku.');
      const email = emaily_(p.email || o.email).split(', ')[0] || '';
      if (!email) throw new Error('U ' + o.jmeno + ' chybí e-mail. Doplň ho a pošli znovu.');
      posliOdkazOsobe_(od, r, o.jmeno, email);
      if (email !== o.email) pridejOsobu_(od, r, o.jmeno, email);   // doplněný / opravený e-mail se uloží
      return;
    }
    case 'zakazky_osoba_odebrat': {
      // Odebrat odesílatele: zmizí z organizace i ze všech zakázek (jeho odkaz s jménem pak jméno nevyplní)
      const od = listOdesilatelu_();
      const r = radekPodleKodu_(od, p.k);
      const jmeno = String(p.jmeno || '').trim();
      ulozOsoby_(od, r, nactiOsoby_(od, r).filter(x => x.jmeno !== jmeno));
      const klic = p.k + '|' + jmeno;
      vse.filter(z => z.lide.indexOf(klic) >= 0).forEach(z => sh.getRange(z.radek, ZK.LIDE).setValue(z.lide.filter(x => x !== klic).join('\n')));
      PropertiesService.getScriptProperties().setProperty('ZAKAZKY_VSE', JSON.stringify(zakazkyVse_().filter(x => x !== klic)));
      return;
    }
    case 'zakazky_vse': {
      const o = osoba();
      const l = zakazkyVse_().filter(x => x !== o);
      if (p.ano) l.push(o);
      PropertiesService.getScriptProperties().setProperty('ZAKAZKY_VSE', JSON.stringify(l));
      return;
    }
  }
  throw new Error('Neznámá akce.');
}

/** Počet dokladů podle zakázky (list Příjem). */
function pocetDokladuZakazek_(ss) {
  const pocty = {};
  const pr = ss.getSheetByName(LIST_PRIJEM);
  if (!pr || pr.getLastRow() < 2 || pr.getLastColumn() < PR.ZAKAZKA) return pocty;
  pr.getRange(2, PR.ZAKAZKA, pr.getLastRow() - 1, 1).getValues().forEach(r => {
    const id = String(r[0] || '').trim();
    if (id) pocty[id] = (pocty[id] || 0) + 1;
  });
  return pocty;
}

/** Vše pro stránku Zakázky: zakázky, lidé (po organizacích) a kdo vidí všechny. */
function prehledZakazek_(ss) {
  const pocty = pocetDokladuZakazek_(ss);
  const zakazky = nactiZakazky_(ss).map(z => ({ id: z.id, nazev: z.nazev, aktivni: z.aktivni, lide: z.lide, doklady: pocty[z.id] || 0 }));
  const sh = ss.getSheetByName(LIST_ODESILATELE);
  const odeslane = odeslaneOdkazy_(ss);   // kdy komu odešel odkaz
  const organizace = !sh || sh.getLastRow() < 2 ? [] : sh.getRange(2, 1, sh.getLastRow() - 1, OD_HLAVICKA.length).getValues()
    .filter(r => String(r[OD.JMENO - 1]).trim() && r[OD.KOD - 1] && r[OD.AKTIVNI - 1] === true)
    .map(r => ({ k: String(r[OD.KOD - 1]), jmeno: String(r[OD.JMENO - 1]).trim(), osoby: osobySOdeslanim_(r[OD.OSOBY - 1], odeslane) }))
    .sort((a, b) => a.jmeno.localeCompare(b.jmeno, 'cs'));
  return { zakazky, organizace, vse: zakazkyVse_(), bez: pocty[BEZ_ZAKAZKY] || 0 };
}

// ============================================================================
// APLIKACE LUX BIG BOSS PRO KOLJU (lux.html): rozcestník Poslat doklad / Zaplatit / Zakázky a lidé
// ============================================================================
/** Stav pro dlaždice a Koljův odkaz na odesílání (organizace + jméno). */
function rozcestnik_(ss) {
  const props = PropertiesService.getScriptProperties();
  const email = String(props.getProperty('KLIENT_EMAIL') || '').toLowerCase().split(/[,\s]+/).filter(Boolean);
  const z = prehledZakazek_(ss);
  // Kolja mezi odesílateli: podle e-mailu klienta, jinak podle jména
  let k = '', j = '';
  z.organizace.forEach(o => o.osoby.forEach(x => {
    if (!j && x.email && email.indexOf(String(x.email).toLowerCase()) >= 0) { k = o.k; j = x.jmeno; }
  }));
  if (!j) z.organizace.forEach(o => o.osoby.forEach(x => { if (!j && /^Kolj/i.test(x.jmeno)) { k = o.k; j = x.jmeno; } }));
  if (!k && z.organizace.length) k = z.organizace[0].k;
  let po = 0, tyden = 0, celkem = 0;
  try {
    const tz = Session.getScriptTimeZone(), ted = new Date();
    const dnes = Utilities.formatDate(ted, tz, 'yyyy-MM-dd'), za7 = Utilities.formatDate(new Date(ted.getTime() + 7 * 864e5), tz, 'yyyy-MM-dd');
    platbyKZaplaceni_(ss, true).forEach(pl => {
      celkem++;
      if (pl.splatnost && pl.splatnost < dnes) po++;
      else if (pl.splatnost && pl.splatnost <= za7) tyden++;
    });
  } catch (e) { /* Platby.gs chybí */ }
  return { k, j, platby: { po, tyden, celkem },
    zakazky: { aktivni: z.zakazky.filter(x => x.aktivni).length, lide: z.organizace.reduce((n, o) => n + o.osoby.length, 0) } };
}

// ============================================================================
// SPRÁVA: odkaz na stránku Zakázky pro Kolju
// ============================================================================
function odkazZakazek_() {
  const o = typeof odkazKlienta_ === 'function' ? odkazKlienta_() : '';   // Platby.gs (token KLIENT_TOKEN)
  return o ? o.replace('platby.html?', 'zakazky.html?') : '';
}
/** Odkaz na Koljovu aplikaci LUX BIG BOSS (rozcestník). */
function odkazRozcestniku_() {
  const o = typeof odkazKlienta_ === 'function' ? odkazKlienta_() : '';
  return o ? o.replace('platby.html?', 'lux.html?') : '';
}

function spravaZakazky_(p) {
  const email = PropertiesService.getScriptProperties().getProperty('KLIENT_EMAIL');
  if (!email) throw new Error('Nejdřív uložte e-mail Kolji (Nastavení → Platby k úhradě – Kolja).');
  if (p.akce === 'sprava_zakazky_rozcestnik') {
    const odkaz = odkazRozcestniku_();
    if (!odkaz) throw new Error('Chybí adresa aplikace (/exec) – přihlaste se znovu do LUX ADMIN.');
    const html = '<div style="font-family:Arial,sans-serif;color:#13253d;max-width:600px">' +
      '<p>Ahoj Koljo,</p><p>všechno máš teď v jedné aplikaci <b>LUX BIG BOSS</b>: <b>Poslat doklad</b>, <b>Zaplatit</b> (platby s QR kódem) a <b>Zakázky a lidé</b>.</p>' +
      '<p><a href="' + odkaz + '" style="background:#13253d;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none;display:inline-block">Otevřít aplikaci LUX BIG BOSS</a></p>' +
      '<p><b>Ikona na plochu iPhonu:</b> otevři odkaz v Safari → tlačítko Sdílet (čtvereček se šipkou) → <b>Přidat na plochu</b>.<br>' +
      '<b>Na počítači:</b> v Chrome nebo Edge klikni vpravo v adresním řádku na ikonu <b>Instalovat</b>.</p>' +
      '<p>Dosavadní ikony můžeš smazat, ale nemusíš – fungují dál.</p>' +
      '<p>Odkaz je jen pro Tebe, nikomu ho prosím nepřeposílej.</p><p>Díky<br>Víťa</p></div>';
    MailApp.sendEmail({ to: email, subject: 'Aplikace LUX BIG BOSS – vše na jednom místě', htmlBody: html,
      body: 'Ahoj Koljo,\nvšechno máš teď v jedné aplikaci LUX BIG BOSS: ' + odkaz + '\nIkona na plochu: Safari → Sdílet → Přidat na plochu.\n\nDíky\nVíťa', name: 'LUX Koupelny' });
    return { hlaska: 'Odkaz na aplikaci LUX BIG BOSS odeslán na ' + email + '.' };
  }
  if (p.akce !== 'sprava_zakazky_odkaz') throw new Error('Neznámá akce.');
  const odkaz = odkazZakazek_();
  if (!odkaz) throw new Error('Chybí adresa aplikace (/exec) – přihlaste se znovu do LUX ADMIN.');
  const html = '<div style="font-family:Arial,sans-serif;color:#13253d;max-width:600px">' +
    '<p>Ahoj Koljo,</p><p>tady je odkaz na stránku <b>Zakázky</b>. Založíš si v ní zakázky (pojmenuj je podle lokality) a zaškrtneš, kdo na které pracuje. ' +
    'Každý odesílatel pak v aplikaci LUX Doklady uvidí jen svoje zakázky a u každého dokladu vybere, ke které patří. Ty vidíš všechny.</p>' +
    '<p><a href="' + odkaz + '" style="background:#13253d;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none;display:inline-block">Otevřít Zakázky</a></p>' +
    '<p><b>Nejlépe v počítači</b> (Chrome nebo Edge). Ikonou <b>Instalovat</b> vpravo v adresním řádku si ji uložíš jako aplikaci.</p>' +
    '<p>Odkaz je jen pro Tebe, nikomu ho prosím nepřeposílej.</p><p>Díky<br>Víťa</p></div>';
  MailApp.sendEmail({ to: email, subject: 'Zakázky – kdo na čem pracuje', htmlBody: html,
    body: 'Ahoj Koljo,\ntady je odkaz na stránku Zakázky (nejlépe v počítači): ' + odkaz + '\n\nDíky\nVíťa', name: 'LUX Koupelny' });
  return { hlaska: 'Odkaz na Zakázky odeslán na ' + email + '.' };
}
