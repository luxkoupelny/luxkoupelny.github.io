// VERZE 2026-12-24 12:00 · LUX Koupelny · Platby.gs   (při vložení zkontrolujte ve Správě → Nastavení → Verze serveru)
const VERZE_PLATBY = '2026-12-24 12:00';
/**
 * LUX Koupelny – Platby.gs   (nový soubor, vkládá se do Apps Scriptu vedle Sprava.gs, Prijem.gs, Zpracovani.gs)
 * ----------------------------------------------------------------------------
 * Platební kalendář pro klienta:
 *   1. Ručně přidané závazky (sociální, zdravotní, daně…) v listu „Závazky“, volitelně každý měsíc.
 *   2. Stránka „K zaplacení“ pro klienta (platby.html, vlastní odkaz s tokenem KLIENT_TOKEN):
 *      schválené faktury a předpisy vystavené na účetní jednotku + ruční závazky, s QR platbou.
 *   3. E-mail klientovi s přehledem a QR kódy (každé pondělí ráno a 3 dny před splatností),
 *      časovač „platbyEmail“ se založí po uložení e-mailu klienta ve Správě.
 *   4. Klient může u platby potvrdit „Zaplaceno“ → už se mu nenabízí (list „Potvrzené platby“);
 *      účetní to vidí v záložce Platby a může potvrzení zrušit. Spárování s výpisem z banky se připravuje.
 */
const LIST_POTVRZENE = 'Potvrzené platby';
const LIST_ZAVAZKY = 'Závazky';
const ZV = { ID: 1, PRIJEMCE: 2, UCET: 3, CASTKA: 4, VS: 5, SS: 6, KS: 7, SPLATNOST: 8, OPAKOVANI: 9, ZPRAVA: 10,
  POZNAMKA: 11, ZAPLACENO_DO: 12, VYTVORENO: 13, AKTIVNI: 14, OBDOBI: 15 };
const ZV_HLAVICKA = ['ID', 'Příjemce', 'Účet', 'Částka', 'Var. symbol', 'Spec. symbol', 'Konst. symbol', 'Splatnost (první)',
  'Opakování', 'Zpráva pro příjemce', 'Poznámka', 'Zaplaceno do', 'Vytvořeno', 'Aktivní', 'Za období'];

// ============================================================================
// ZÁVAZKY (ruční)
// ============================================================================
function listZavazku_(ss) {
  let sh = ss.getSheetByName(LIST_ZAVAZKY);
  if (sh) {
    if (!sh.getRange(1, ZV.OBDOBI).getValue()) sh.getRange(1, ZV.OBDOBI).setValue(ZV_HLAVICKA[ZV.OBDOBI - 1])   // starší list bez sloupce Za období
      .setFontWeight('bold').setBackground('#13253d').setFontColor('#ffffff').setWrap(true);
    return sh;
  }
  sh = ss.insertSheet(LIST_ZAVAZKY);
  sh.getRange(1, 1, 1, ZV_HLAVICKA.length).setValues([ZV_HLAVICKA])
    .setFontWeight('bold').setBackground('#13253d').setFontColor('#ffffff').setWrap(true);
  sh.setFrozenRows(1);
  const n = sh.getMaxRows() - 1;
  [ZV.UCET, ZV.VS, ZV.SS, ZV.KS].forEach(c => sh.getRange(2, c, n, 1).setNumberFormat('@'));
  [ZV.SPLATNOST, ZV.ZAPLACENO_DO].forEach(c => sh.getRange(2, c, n, 1).setNumberFormat('d.M.yyyy'));
  sh.getRange(2, ZV.CASTKA, n, 1).setNumberFormat('#,##0.00');
  return sh;
}

/** Den splatnosti v daném měsíci (31. v únoru = poslední den). */
function denVMesici_(rok, mesic, den) {
  const posledni = new Date(rok, mesic + 1, 0).getDate();
  return new Date(rok, mesic, Math.min(den, posledni));
}

/** Nejbližší nezaplacená splatnost závazku (u měsíčních první po „Zaplaceno do“), nebo null. */
function splatnostZavazku_(r) {
  const prvni = r[ZV.SPLATNOST - 1] instanceof Date ? r[ZV.SPLATNOST - 1] : null;
  if (!prvni) return null;
  const zapl = r[ZV.ZAPLACENO_DO - 1] instanceof Date ? r[ZV.ZAPLACENO_DO - 1] : null;
  const krok = { mesicne: 1, ctvrtletne: 3 }[r[ZV.OPAKOVANI - 1]];
  if (!krok) return zapl ? null : prvni;
  // První splatnost poslední den v měsíci (OSSZ) → i v dalších měsících poslední den (31. 1., 28. 2., 31. 3.…)
  const den = prvni.getDate() === new Date(prvni.getFullYear(), prvni.getMonth() + 1, 0).getDate() ? 31 : prvni.getDate();
  let d = prvni;
  for (let i = 1; zapl && d <= zapl && i < 600; i++) d = denVMesici_(prvni.getFullYear(), prvni.getMonth() + i * krok, den);
  return d;
}

/** Za jaké období platba je: stejny = měsíc splatnosti (OSSZ), predchozi = předchozí měsíc (zdravotní, DPH), nic = neuvádět.
 *  Prázdné (starší závazky) se odhadne podle příjemce, ať se OSSZ a VZP nemusí zadávat znovu. */
function obdobiTyp_(r) {
  const t = String(r[ZV.OBDOBI - 1] || '');
  if (['stejny', 'predchozi', 'nic'].indexOf(t) >= 0) return t;
  if (!r[ZV.OPAKOVANI - 1]) return 'nic';
  const kdo = String(r[ZV.PRIJEMCE - 1]) + ' ' + String(r[ZV.ZPRAVA - 1]);
  if (/OSSZ|ČSSZ|CSSZ|sociáln/i.test(kdo)) return 'stejny';
  if (/VZP|ZPMV|OZP|VoZP|ČPZP|CPZP|RBP|pojišťovn|zdravotn|DPH|finanční/i.test(kdo)) return 'predchozi';
  return 'nic';
}
const MESICE_ = ['leden', 'únor', 'březen', 'duben', 'květen', 'červen', 'červenec', 'srpen', 'září', 'říjen', 'listopad', 'prosinec'];
/** „za leden 2027“ / „za 1. čtvrtletí 2027“ podle splatnosti, nebo ''. */
function textObdobi_(splatnost, typ, opakovani) {
  if (!(splatnost instanceof Date) || (typ !== 'stejny' && typ !== 'predchozi')) return '';
  const d = new Date(splatnost.getFullYear(), splatnost.getMonth() - (typ === 'predchozi' ? 1 : 0), 1);
  if (opakovani === 'ctvrtletne') return 'za ' + (Math.floor(d.getMonth() / 3) + 1) + '. čtvrtletí ' + d.getFullYear();
  return 'za ' + MESICE_[d.getMonth()] + ' ' + d.getFullYear();
}

function zavazkyVse_(ss) {
  const sh = listZavazku_(ss), tz = Session.getScriptTimeZone();
  if (sh.getLastRow() < 2) return [];
  const fd = d => d instanceof Date ? Utilities.formatDate(d, tz, 'yyyy-MM-dd') : '';
  return sh.getRange(2, 1, sh.getLastRow() - 1, ZV_HLAVICKA.length).getValues()
    .filter(r => r[ZV.ID - 1] && r[ZV.AKTIVNI - 1] !== false)
    .map(r => ({
      obdobiTyp: obdobiTyp_(r), obdobi: textObdobi_(splatnostZavazku_(r), obdobiTyp_(r), String(r[ZV.OPAKOVANI - 1] || '')),
      id: String(r[ZV.ID - 1]), prijemce: String(r[ZV.PRIJEMCE - 1]), ucet: String(r[ZV.UCET - 1]),
      castka: typeof r[ZV.CASTKA - 1] === 'number' ? r[ZV.CASTKA - 1] : null,
      vs: String(r[ZV.VS - 1]), ss: String(r[ZV.SS - 1]), ks: String(r[ZV.KS - 1]),
      prvni: fd(r[ZV.SPLATNOST - 1]), splatnost: fd(splatnostZavazku_(r)), opakovani: String(r[ZV.OPAKOVANI - 1] || ''),
      zprava: String(r[ZV.ZPRAVA - 1]), poznamka: String(r[ZV.POZNAMKA - 1]), zaplacenoDo: fd(r[ZV.ZAPLACENO_DO - 1]),
    }));
}

/** Uloží nový nebo upravený závazek (Doklady účetní → Platby → + Přidat závazek). */
function ulozZavazek_(p) {
  const ss = SpreadsheetApp.openById(prop_('SPREADSHEET_ID'));
  const sh = listZavazku_(ss);
  const prijemce = String(p.prijemce || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (!prijemce) throw new Error('Vyplňte příjemce.');
  const ucet = ucetDodavatele_(p.ucet, p.ucet);
  if (!ucet) throw new Error('Účet zadejte jako 123456789/0800, 19-123456789/0710 nebo IBAN.');
  const ku = kontrolaUctu_(ucet);
  if (ku.chyba) throw new Error(ku.chyba);
  const castka = Number(String(p.castka || '').replace(/\s/g, '').replace(',', '.'));
  if (!(castka > 0)) throw new Error('Vyplňte částku.');
  const splatnost = datumZTextu_(p.splatnost);
  if (!splatnost) throw new Error('Vyplňte splatnost.');
  const cisla = (t, n) => String(t || '').replace(/\D/g, '').slice(0, n);
  const radek = [p.id || '', prijemce, ucet, Math.round(castka * 100) / 100, cisla(p.vs, 10), cisla(p.ss, 10), cisla(p.ks, 4), splatnost,
    ['mesicne', 'ctvrtletne'].indexOf(p.opakovani) >= 0 ? p.opakovani : '', String(p.zprava || '').slice(0, 60), String(p.poznamka || '').slice(0, 200), '', new Date(), true,
    ['stejny', 'predchozi', 'nic'].indexOf(p.obdobi) >= 0 ? p.obdobi : ''];
  if (p.id) {
    const i = sh.getLastRow() > 1 ? sh.getRange(2, ZV.ID, sh.getLastRow() - 1, 1).getValues().findIndex(r => String(r[0]) === String(p.id)) : -1;
    if (i < 0) throw new Error('Závazek nenalezen.');
    const puvodni = sh.getRange(i + 2, 1, 1, ZV_HLAVICKA.length).getValues()[0];
    radek[ZV.ZAPLACENO_DO - 1] = puvodni[ZV.ZAPLACENO_DO - 1];
    radek[ZV.VYTVORENO - 1] = puvodni[ZV.VYTVORENO - 1];
    sh.getRange(i + 2, 1, 1, ZV_HLAVICKA.length).setValues([radek]);
  } else {
    const ids = sh.getLastRow() > 1 ? sh.getRange(2, ZV.ID, sh.getLastRow() - 1, 1).getValues().map(r => Number(String(r[0]).replace(/\D/g, '')) || 0) : [];
    radek[0] = 'Z' + String(Math.max(0, ...ids) + 1).padStart(4, '0');
    sh.getRange(sh.getLastRow() + 1, 1, 1, ZV_HLAVICKA.length).setValues([radek]);
  }
}

/** Závazek už nebude potřeba (smaže se z přehledu; řádek v listu zůstane jako neaktivní). */
function smazZavazek_(id) {
  const sh = listZavazku_(SpreadsheetApp.openById(prop_('SPREADSHEET_ID')));
  const i = sh.getLastRow() > 1 ? sh.getRange(2, ZV.ID, sh.getLastRow() - 1, 1).getValues().findIndex(r => String(r[0]) === String(id)) : -1;
  if (i < 0) throw new Error('Závazek nenalezen.');
  sh.getRange(i + 2, ZV.AKTIVNI).setValue(false);
}

// ============================================================================
// POTVRZENÍ KLIENTA „ZAPLACENO“
// ============================================================================
function listPotvrzenych_(ss) {
  let sh = ss.getSheetByName(LIST_POTVRZENE);
  if (sh) return sh;
  sh = ss.insertSheet(LIST_POTVRZENE);
  sh.getRange(1, 1, 1, 5).setValues([['Platba', 'Splatnost', 'Částka', 'Klient potvrdil', 'Příjemce']])
    .setFontWeight('bold').setBackground('#13253d').setFontColor('#ffffff');
  sh.setFrozenRows(1);
  return sh;
}

/** Potvrzení klienta u dokladů: { 'D00012': '2026-12-20', … } (závazky se posunou rovnou v listu Závazky). */
function potvrzeneDoklady_(ss) {
  const sh = ss.getSheetByName(LIST_POTVRZENE), m = {}, tz = Session.getScriptTimeZone();
  if (!sh || sh.getLastRow() < 2) return m;
  sh.getRange(2, 1, sh.getLastRow() - 1, 4).getValues().forEach(r => {
    if (r[0] && r[3] instanceof Date) m[String(r[0])] = Utilities.formatDate(r[3], tz, 'yyyy-MM-dd');
  });
  return m;
}

/** Klient potvrdil úhradu: doklad se mu přestane nabízet; u závazku se posune „Zaplaceno do“ na tuto splatnost. */
function potvrditPlatbu_(id, splatnost) {
  const ss = SpreadsheetApp.openById(prop_('SPREADSHEET_ID'));
  const pl = platbyKZaplaceni_(ss, true).find(x => x.id === String(id) && x.splatnost === String(splatnost || ''));
  if (!pl) return;   // už potvrzeno nebo zaplaceno
  if (pl.typ === 'zavazek') {
    const sh = listZavazku_(ss);
    const i = sh.getRange(2, ZV.ID, sh.getLastRow() - 1, 1).getValues().findIndex(r => String(r[0]) === pl.id);
    if (i >= 0) sh.getRange(i + 2, ZV.ZAPLACENO_DO).setValue(datumZTextu_(pl.splatnost));
  }
  listPotvrzenych_(ss).appendRow([pl.id, pl.splatnost, pl.castka, new Date(), pl.prijemce]);
}

/** Účetní zruší potvrzení klienta u dokladu (omyl). */
function zrusitPotvrzeni_(id) {
  const ss = SpreadsheetApp.openById(prop_('SPREADSHEET_ID'));
  const sh = ss.getSheetByName(LIST_POTVRZENE);
  if (!sh || sh.getLastRow() < 2) return;
  const v = sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues();
  for (let i = v.length - 1; i >= 0; i--) if (String(v[i][0]) === String(id)) sh.deleteRow(i + 2);
}

// ============================================================================
// CO JE K ZAPLACENÍ (stejná pravidla jako záložka Platby v Doklady účetní)
// ============================================================================
/** Schválené neuhrazené faktury a předpisy vystavené na účetní jednotku + ruční závazky, podle splatnosti. */
function platbyKZaplaceni_(ss, proKlienta) {
  const potvrzene = proKlienta ? potvrzeneDoklady_(ss) : {};
  const tz = Session.getScriptTimeZone(), fd = d => d instanceof Date ? Utilities.formatDate(d, tz, 'yyyy-MM-dd') : '';
  const ico = {};
  try { organizaceProUcetni_(ss.getSheetByName(LIST_ODESILATELE)).forEach(o => { ico[o.jmeno] = icoZTextu_(o.ico); }); } catch (e) { /* bez organizací */ }
  const vysledek = [];
  const dk = ss.getSheetByName(LIST_DOKLADY);
  if (dk && dk.getLastRow() > 1) {
    dk.getRange(2, 1, dk.getLastRow() - 1, DK_HLAVICKA.length).getValues().forEach(r => {
      const druh = klicDruhu_(r[DK.DRUH - 1]), up = String(r[DK.UPOZORNENI - 1] || '');
      if (r[DK.STAV - 1] !== 'Hotovo' || r[DK.KONTROLA - 1] !== 'Zkontrolováno' || (druh !== 'faktura' && druh !== 'predpis')) return;
      if (r[DK.ZAPLACENO - 1] || /^(Hotově|Kartou)$/.test(String(r[DK.UHRADA - 1])) || !(Number(r[DK.CASTKA - 1]) > 0)) return;
      if (/jiné IČO odběratele/.test(up) && !/^Vyřešeno: /.test(up)) return;
      const icoJ = ico[String(r[DK.KDO - 1])];
      if (icoJ && icoZTextu_(r[DK.ODB_ICO - 1]) !== icoJ) return;   // chybí nebo jiné IČO odběratele
      if (potvrzene[String(r[DK.DOKLAD - 1])]) return;              // klient už potvrdil úhradu
      vysledek.push({ id: String(r[DK.DOKLAD - 1]), typ: druh, prijemce: String(r[DK.DODAVATEL - 1] || 'Neznámý dodavatel'),
        castka: r[DK.CASTKA - 1], mena: menaKod_(r[DK.MENA - 1]), splatnost: fd(r[DK.SPLATNOST - 1]), vs: String(r[DK.VS - 1] || ''),
        ss: '', ks: '', ucet: String(r[DK.UCET - 1] || ''), cislo: String(r[DK.CISLO - 1] || ''), popis: String(r[DK.POPIS - 1] || ''),
        pdp: typeof r[DK.PDP - 1] === 'number' ? r[DK.PDP - 1] : null, opakovani: '' });
    });
  }
  zavazkyVse_(ss).filter(z => z.splatnost && z.castka > 0).forEach(z => vysledek.push({
    id: z.id, typ: 'zavazek', prijemce: z.prijemce, castka: z.castka, mena: 'CZK', splatnost: z.splatnost, vs: z.vs, ss: z.ss, ks: z.ks,
    ucet: z.ucet, cislo: '', popis: [z.zprava, z.obdobi].filter(Boolean).join(' '), pdp: null, opakovani: z.opakovani }));
  return vysledek.sort((a, b) => (a.splatnost || '9999').localeCompare(b.splatnost || '9999') || a.id.localeCompare(b.id));
}

// ============================================================================
// QR PLATBA (SPAYD 1.0, standard České bankovní asociace)
// ============================================================================
/** Účet → IBAN (český tvar [předčíslí-]číslo/banka; IBAN zůstane), jinak ''. Bez BigInt (mod 97 po částech). */
function ibanZUctu_(ucet) {
  const u = String(ucet || '').replace(/\s/g, '').toUpperCase();
  if (/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(u)) return u;
  const m = /^(?:(\d{1,6})-)?(\d{2,10})\/(\d{4})$/.exec(u);
  if (!m) return '';
  const bban = m[3] + (m[1] || '').padStart(6, '0') + m[2].padStart(10, '0');
  let zb = 0;
  for (const c of bban + '123500') zb = (zb * 10 + Number(c)) % 97;
  return 'CZ' + String(98 - zb).padStart(2, '0') + bban;
}

function spayd_(pl) {
  const bez = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7e]/g, '').replace(/\*/g, ' ').replace(/\s+/g, ' ').trim();
  const dnes = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
  const c = ['SPD', '1.0', 'ACC:' + ibanZUctu_(pl.ucet), 'AM:' + Number(pl.castka).toFixed(2), 'CC:' + (pl.mena || 'CZK')];
  if (pl.vs) c.push('X-VS:' + String(pl.vs).replace(/\D/g, '').slice(0, 10));
  if (pl.ss) c.push('X-SS:' + String(pl.ss).replace(/\D/g, '').slice(0, 10));
  if (pl.ks) c.push('X-KS:' + String(pl.ks).replace(/\D/g, '').slice(0, 10));
  if (pl.splatnost && pl.splatnost >= dnes) c.push('DT:' + pl.splatnost.replace(/-/g, ''));
  const zprava = bez(pl.typ === 'zavazek' ? pl.popis || pl.prijemce : pl.prijemce + (pl.cislo ? ' ' + pl.cislo : '')).slice(0, 60);
  if (zprava) c.push('MSG:' + zprava);
  return c.join('*');
}

/** QR kód jako obrázek GIF (blob) pro e-mail. */
function qrObrazek_(text, nazev) {
  const q = qrcode(0, 'M');
  q.addData(text, 'Byte');
  q.make();
  const data = q.createDataURL(6, 4).replace(/^data:image\/gif;base64,/, '');
  return Utilities.newBlob(Utilities.base64Decode(data), 'image/gif', nazev);
}

// ============================================================================
// KLIENT: odkaz, API stránky „K zaplacení“, e-mail
// ============================================================================
function odkazKlienta_() {
  const props = PropertiesService.getScriptProperties();
  let t = props.getProperty('KLIENT_TOKEN');
  if (!t) { t = novyKod_(); props.setProperty('KLIENT_TOKEN', t); }
  const m = /script\.google\.com\/(?:a\/macros\/([^\/]+)\/|macros\/)s\/([A-Za-z0-9_-]+)\/exec/.exec(adresaAplikace_());
  if (!m) return '';
  return ADRESA_APLIKACE + 'platby.html?s=' + m[2] + (m[1] ? '&d=' + encodeURIComponent(m[1]) : '') + '&t=' + t;
}

/** Stav pro Správu → Nastavení → Platby pro klienta. */
/** „Ahoj Koljo“ podle Správy → Nastavení → Platby pro klienta → Oslovení; bez něj jen „Ahoj“. */
function osloveniKlienta_() { return 'Ahoj Koljo'; }   // LUX = jediný klient
function stavKlienta_() {
  const props = PropertiesService.getScriptProperties();
  return { odkaz: odkazKlienta_(), email: props.getProperty('KLIENT_EMAIL') || '', posledni: props.getProperty('KLIENT_POSLEDNI') || '', osloveni: props.getProperty('KLIENT_OSLOVENI') || '', jmeno: props.getProperty('KLIENT_JMENO') || '',
    podpisPlatby: 'Víťa', podpisDoklady: podpis_('PODPIS_DOKLADY', 'Dalibor') };
}

/** Správa: akce sprava_klient_* (uložit e-mail, poslat odkaz, poslat přehled hned, nový odkaz). */
function spravaKlient_(p) {
  const props = PropertiesService.getScriptProperties();
  switch (p.akce) {
    case 'sprava_klient_email': {
      const e = String(p.email || '').split(/[\s,;]+/).filter(x => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x)).join(', ');
      if (String(p.email || '').trim() && !e) throw new Error('Neplatný e-mail.');
      if (e) props.setProperty('KLIENT_EMAIL', e); else props.deleteProperty('KLIENT_EMAIL');
      zalozCasovacPlateb_();
      return { hlaska: e ? 'Uloženo. Přehled plateb bude chodit každé pondělí ráno a 3 dny před splatností.' : 'E-mail smazán, přehled nebude chodit.' };
    }
    case 'sprava_klient_odkaz': {
      const email = props.getProperty('KLIENT_EMAIL');
      if (!email) throw new Error('Nejdřív uložte e-mail klienta.');
      poslatOdkazKlientovi_(email);
      return { hlaska: 'Odkaz s návodem odeslán na ' + email + '.' };
    }
    case 'sprava_klient_prehled': {
      const n = platbyEmail(true);
      return { hlaska: n ? 'Přehled odeslán (' + n + ' plateb).' : 'Nic není k zaplacení, e-mail neodešel.' };
    }
    case 'sprava_klient_novy': {
      props.setProperty('KLIENT_TOKEN', novyKod_());
      return { hlaska: 'Vytvořen nový odkaz. Starý přestal fungovat – pošlete klientovi nový.' };
    }
  }
  throw new Error('Neznámá akce.');
}

function zalozCasovacPlateb_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('TRIGGER_PLATBY');
  if (ScriptApp.getProjectTriggers().some(t => t.getUniqueId() === id && t.getHandlerFunction() === 'platbyEmail')) return;
  const t = ScriptApp.newTrigger('platbyEmail').timeBased().everyDays(1).atHour(7).create();
  props.setProperty('TRIGGER_PLATBY', t.getUniqueId());
}

/** API stránky platby.html (jen čtení, token KLIENT_TOKEN). */
function apiKlient_(p) {
  const t = PropertiesService.getScriptProperties().getProperty('KLIENT_TOKEN');
  if (!t || p.t !== t) throw new Error('Odkaz je neplatný. Požádejte o nový.');
  if (p.akce !== 'klient_platby' && p.akce !== 'klient_zaplaceno') throw new Error('Neznámá akce.');
  const ss = SpreadsheetApp.openById(prop_('SPREADSHEET_ID'));
  if (p.akce === 'klient_zaplaceno') {
    const lock = LockService.getScriptLock(); lock.waitLock(30 * 1000);
    try { potvrditPlatbu_(p.id, p.splatnost); } finally { lock.releaseLock(); }
  }
  return { platby: platbyKZaplaceni_(ss, true).map(pl => Object.assign(pl, { iban: ibanZUctu_(pl.ucet), qr: ibanZUctu_(pl.ucet) ? spayd_(pl) : '' })),
    aktualizovano: Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'd.M.yyyy H:mm'),
    osloveni: 'Koljo' };
}

const kcText_ = n => Number(n).toLocaleString('cs-CZ', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).replace(/\u00a0/g, ' ') + ' Kč';
const dtText_ = iso => { if (!iso) return 'bez splatnosti'; const [r, m, d] = iso.split('-'); return Number(d) + '. ' + Number(m) + '. ' + r; };
const escH_ = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/**
 * Časovač každý den v 7 h: e-mail klientovi, když je pondělí, nebo když je některá platba splatná za 3 dny.
 * vynutit = poslat hned (tlačítko ve Správě). Vrátí počet plateb v e-mailu (0 = neodesláno).
 */
function platbyEmail(vynutit) {
  vynutit = vynutit === true;
  const props = PropertiesService.getScriptProperties();
  const email = props.getProperty('KLIENT_EMAIL');
  if (!email) return 0;
  const ss = SpreadsheetApp.openById(prop_('SPREADSHEET_ID'));
  const tz = Session.getScriptTimeZone(), ted = new Date();
  const dnes = Utilities.formatDate(ted, tz, 'yyyy-MM-dd');
  const za3 = Utilities.formatDate(new Date(ted.getTime() + 3 * 864e5), tz, 'yyyy-MM-dd');
  const platby = platbyKZaplaceni_(ss, true);
  if (!platby.length) return 0;
  const pondeli = Utilities.formatDate(ted, tz, 'u') === '1';
  if (!vynutit && !pondeli && !platby.some(pl => pl.splatnost === za3)) return 0;

  const po = platby.filter(pl => pl.splatnost && pl.splatnost < dnes);
  const soucet = platby.reduce((s, pl) => s + (pl.mena === 'CZK' ? pl.castka : 0), 0);
  const obrazky = {}, prilohy = [];
  const radky = platby.map((pl, i) => {
    const qr = ibanZUctu_(pl.ucet) ? spayd_(pl) : '';
    if (qr) { const b = qrObrazek_(qr, 'QR ' + (i + 1) + ' ' + pl.prijemce.replace(/[\\/:*?"<>|]/g, '').slice(0, 40) + '.gif'); obrazky['qr' + i] = b; prilohy.push(b); }
    const pozde = pl.splatnost && pl.splatnost < dnes;
    return '<tr><td style="padding:10px 8px;border-bottom:1px solid #e3e6ea;vertical-align:top">' +
      '<b>' + escH_(pl.prijemce) + '</b><br><span style="color:' + (pozde ? '#b3261e' : '#5a6672') + ';font-size:13px">splatnost ' + dtText_(pl.splatnost) + (pozde ? ' – po splatnosti' : '') + '</span>' +
      '<br><span style="font-size:13px;color:#5a6672">' + [pl.cislo ? 'faktura ' + escH_(pl.cislo) : '', pl.typ === 'zavazek' ? escH_(pl.popis) : '', 'účet ' + escH_(pl.ucet),
        pl.vs ? 'VS ' + escH_(pl.vs) : '', pl.ss ? 'SS ' + escH_(pl.ss) : '', pl.ks ? 'KS ' + escH_(pl.ks) : '', pl.pdp ? 'PDP – platí se bez DPH' : ''].filter(Boolean).join(' · ') + '</span></td>' +
      '<td style="padding:10px 8px;border-bottom:1px solid #e3e6ea;text-align:right;white-space:nowrap;vertical-align:top"><b>' + (pl.mena === 'CZK' ? kcText_(pl.castka) : pl.castka + ' ' + escH_(pl.mena)) + '</b></td>' +
      '<td style="padding:10px 8px;border-bottom:1px solid #e3e6ea;text-align:center">' + (qr ? '<img src="cid:qr' + i + '" width="130" height="130" alt="QR platba">' : '<span style="font-size:12px;color:#b3261e">chybí účet</span>') + '</td></tr>';
  }).join('');
  const odkaz = odkazKlienta_(), ahoj = osloveniKlienta_();
  const html = '<div style="font-family:Arial,sans-serif;color:#13253d;max-width:640px">' +
    '<p style="margin:0 0 10px">' + escH_(ahoj) + ',<br>tady je přehled plateb, které je potřeba zaplatit.</p>' +
    '<h2 style="margin:0 0 6px">K zaplacení: ' + platby.length + ' ' + (platby.length === 1 ? 'platba' : platby.length < 5 ? 'platby' : 'plateb') + ', ' + kcText_(soucet) + '</h2>' +
    (po.length ? '<p style="color:#b3261e;margin:0 0 10px"><b>Po splatnosti: ' + po.length + '</b></p>' : '') +
    (odkaz ? '<p style="margin:0 0 12px"><a href="' + odkaz + '" style="background:#13253d;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none;display:inline-block">Otevřít přehled plateb</a></p>' : '') +
    '<table style="border-collapse:collapse;width:100%">' + radky + '</table>' +
    '<p style="font-size:13px;color:#5a6672">QR kódy máš i v příloze: v iPhonu je uložíš do Fotek a v bankovní aplikaci zvolíš QR platbu z obrázku. Před odesláním platby si údaje zkontroluj. ' +
    'Po zaplacení klepni v přehledu plateb na „Zaplaceno“ a platba se Ti přestane nabízet.</p><p>Díky<br>' + escH_('Víťa') + '</p></div>';
  const text = ahoj + ',\nk zaplacení máš:\n' + platby.map(pl => '- ' + pl.prijemce + ', ' + kcText_(pl.castka) + ', splatnost ' + dtText_(pl.splatnost) + ', účet ' + pl.ucet + (pl.vs ? ', VS ' + pl.vs : '')).join('\n') + (odkaz ? '\n\nPřehled: ' + odkaz : '') + '\n\nDíky\n' + 'Víťa';
  MailApp.sendEmail({ to: email, subject: 'K zaplacení: ' + platby.length + ' ' + (po.length ? '(po splatnosti ' + po.length + ') ' : '') + '– ' + kcText_(soucet),
    body: text, htmlBody: html, inlineImages: obrazky, attachments: prilohy, name: 'LUX Koupelny' });
  props.setProperty('KLIENT_POSLEDNI', Utilities.formatDate(ted, tz, 'd.M.yyyy H:mm') + ' (' + platby.length + ')');
  return platby.length;
}

function poslatOdkazKlientovi_(email) {
  const odkaz = odkazKlienta_();
  if (!odkaz) throw new Error('Chybí adresa aplikace (/exec) – přihlaste se znovu do Správy.');
  const html = '<div style="font-family:Arial,sans-serif;color:#13253d;max-width:600px">' +
    '<p>' + escH_(osloveniKlienta_()) + ',</p><p>připravil jsem Ti přehled plateb k úhradě. Najdeš v něm schválené faktury a další platby (pojištění, daně) s QR kódem pro bankovní aplikaci.</p>' +
    '<p><a href="' + odkaz + '" style="background:#13253d;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none;display:inline-block">Otevřít přehled plateb</a></p>' +
    '<p><b>Ikona na plochu iPhonu:</b> otevři odkaz v Safari → tlačítko Sdílet (čtvereček se šipkou) → <b>Přidat na plochu</b>.</p>' +
    '<p><b>Jak zaplatit:</b> u platby klepni na <b>Uložit QR do Fotek</b>, v bankovní aplikaci zvol QR platbu a načti obrázek z Fotek. Nebo si údaje zkopíruj tlačítky Kopírovat.</p>' +
    '<p>Po zaplacení klepni u platby na <b>Zaplaceno</b> a přestane se Ti nabízet.</p>' +
    '<p>Každé pondělí ráno a 3 dny před splatností Ti přijde e-mail s přehledem.</p>' +
    '<p>Odkaz je jen pro Tebe, nikomu ho prosím nepřeposílej.</p><p>Díky<br>' + escH_('Víťa') + '</p></div>';
  MailApp.sendEmail({ to: email, subject: 'Tvoje platby k úhradě', htmlBody: html,
    body: osloveniKlienta_() + ',\npřipravil jsem Ti přehled plateb k úhradě: ' + odkaz + '\nIkona na plochu: Safari → Sdílet → Přidat na plochu.\n\nDíky\n' + 'Víťa', name: 'LUX Koupelny' });
}

// ============================================================================
// QR Code Generator for JavaScript – Kazuhiko Arase, MIT license (qrcode-generator 1.4.4, beze změny)
// ============================================================================
//---------------------------------------------------------------------
//
// QR Code Generator for JavaScript
//
// Copyright (c) 2009 Kazuhiko Arase
//
// URL: http://www.d-project.com/
//
// Licensed under the MIT license:
//  http://www.opensource.org/licenses/mit-license.php
//
// The word 'QR Code' is registered trademark of
// DENSO WAVE INCORPORATED
//  http://www.denso-wave.com/qrcode/faqpatent-e.html
//
//---------------------------------------------------------------------

var qrcode = function() {

  //---------------------------------------------------------------------
  // qrcode
  //---------------------------------------------------------------------

  /**
   * qrcode
   * @param typeNumber 1 to 40
   * @param errorCorrectionLevel 'L','M','Q','H'
   */
  var qrcode = function(typeNumber, errorCorrectionLevel) {

    var PAD0 = 0xEC;
    var PAD1 = 0x11;

    var _typeNumber = typeNumber;
    var _errorCorrectionLevel = QRErrorCorrectionLevel[errorCorrectionLevel];
    var _modules = null;
    var _moduleCount = 0;
    var _dataCache = null;
    var _dataList = [];

    var _this = {};

    var makeImpl = function(test, maskPattern) {

      _moduleCount = _typeNumber * 4 + 17;
      _modules = function(moduleCount) {
        var modules = new Array(moduleCount);
        for (var row = 0; row < moduleCount; row += 1) {
          modules[row] = new Array(moduleCount);
          for (var col = 0; col < moduleCount; col += 1) {
            modules[row][col] = null;
          }
        }
        return modules;
      }(_moduleCount);

      setupPositionProbePattern(0, 0);
      setupPositionProbePattern(_moduleCount - 7, 0);
      setupPositionProbePattern(0, _moduleCount - 7);
      setupPositionAdjustPattern();
      setupTimingPattern();
      setupTypeInfo(test, maskPattern);

      if (_typeNumber >= 7) {
        setupTypeNumber(test);
      }

      if (_dataCache == null) {
        _dataCache = createData(_typeNumber, _errorCorrectionLevel, _dataList);
      }

      mapData(_dataCache, maskPattern);
    };

    var setupPositionProbePattern = function(row, col) {

      for (var r = -1; r <= 7; r += 1) {

        if (row + r <= -1 || _moduleCount <= row + r) continue;

        for (var c = -1; c <= 7; c += 1) {

          if (col + c <= -1 || _moduleCount <= col + c) continue;

          if ( (0 <= r && r <= 6 && (c == 0 || c == 6) )
              || (0 <= c && c <= 6 && (r == 0 || r == 6) )
              || (2 <= r && r <= 4 && 2 <= c && c <= 4) ) {
            _modules[row + r][col + c] = true;
          } else {
            _modules[row + r][col + c] = false;
          }
        }
      }
    };

    var getBestMaskPattern = function() {

      var minLostPoint = 0;
      var pattern = 0;

      for (var i = 0; i < 8; i += 1) {

        makeImpl(true, i);

        var lostPoint = QRUtil.getLostPoint(_this);

        if (i == 0 || minLostPoint > lostPoint) {
          minLostPoint = lostPoint;
          pattern = i;
        }
      }

      return pattern;
    };

    var setupTimingPattern = function() {

      for (var r = 8; r < _moduleCount - 8; r += 1) {
        if (_modules[r][6] != null) {
          continue;
        }
        _modules[r][6] = (r % 2 == 0);
      }

      for (var c = 8; c < _moduleCount - 8; c += 1) {
        if (_modules[6][c] != null) {
          continue;
        }
        _modules[6][c] = (c % 2 == 0);
      }
    };

    var setupPositionAdjustPattern = function() {

      var pos = QRUtil.getPatternPosition(_typeNumber);

      for (var i = 0; i < pos.length; i += 1) {

        for (var j = 0; j < pos.length; j += 1) {

          var row = pos[i];
          var col = pos[j];

          if (_modules[row][col] != null) {
            continue;
          }

          for (var r = -2; r <= 2; r += 1) {

            for (var c = -2; c <= 2; c += 1) {

              if (r == -2 || r == 2 || c == -2 || c == 2
                  || (r == 0 && c == 0) ) {
                _modules[row + r][col + c] = true;
              } else {
                _modules[row + r][col + c] = false;
              }
            }
          }
        }
      }
    };

    var setupTypeNumber = function(test) {

      var bits = QRUtil.getBCHTypeNumber(_typeNumber);

      for (var i = 0; i < 18; i += 1) {
        var mod = (!test && ( (bits >> i) & 1) == 1);
        _modules[Math.floor(i / 3)][i % 3 + _moduleCount - 8 - 3] = mod;
      }

      for (var i = 0; i < 18; i += 1) {
        var mod = (!test && ( (bits >> i) & 1) == 1);
        _modules[i % 3 + _moduleCount - 8 - 3][Math.floor(i / 3)] = mod;
      }
    };

    var setupTypeInfo = function(test, maskPattern) {

      var data = (_errorCorrectionLevel << 3) | maskPattern;
      var bits = QRUtil.getBCHTypeInfo(data);

      // vertical
      for (var i = 0; i < 15; i += 1) {

        var mod = (!test && ( (bits >> i) & 1) == 1);

        if (i < 6) {
          _modules[i][8] = mod;
        } else if (i < 8) {
          _modules[i + 1][8] = mod;
        } else {
          _modules[_moduleCount - 15 + i][8] = mod;
        }
      }

      // horizontal
      for (var i = 0; i < 15; i += 1) {

        var mod = (!test && ( (bits >> i) & 1) == 1);

        if (i < 8) {
          _modules[8][_moduleCount - i - 1] = mod;
        } else if (i < 9) {
          _modules[8][15 - i - 1 + 1] = mod;
        } else {
          _modules[8][15 - i - 1] = mod;
        }
      }

      // fixed module
      _modules[_moduleCount - 8][8] = (!test);
    };

    var mapData = function(data, maskPattern) {

      var inc = -1;
      var row = _moduleCount - 1;
      var bitIndex = 7;
      var byteIndex = 0;
      var maskFunc = QRUtil.getMaskFunction(maskPattern);

      for (var col = _moduleCount - 1; col > 0; col -= 2) {

        if (col == 6) col -= 1;

        while (true) {

          for (var c = 0; c < 2; c += 1) {

            if (_modules[row][col - c] == null) {

              var dark = false;

              if (byteIndex < data.length) {
                dark = ( ( (data[byteIndex] >>> bitIndex) & 1) == 1);
              }

              var mask = maskFunc(row, col - c);

              if (mask) {
                dark = !dark;
              }

              _modules[row][col - c] = dark;
              bitIndex -= 1;

              if (bitIndex == -1) {
                byteIndex += 1;
                bitIndex = 7;
              }
            }
          }

          row += inc;

          if (row < 0 || _moduleCount <= row) {
            row -= inc;
            inc = -inc;
            break;
          }
        }
      }
    };

    var createBytes = function(buffer, rsBlocks) {

      var offset = 0;

      var maxDcCount = 0;
      var maxEcCount = 0;

      var dcdata = new Array(rsBlocks.length);
      var ecdata = new Array(rsBlocks.length);

      for (var r = 0; r < rsBlocks.length; r += 1) {

        var dcCount = rsBlocks[r].dataCount;
        var ecCount = rsBlocks[r].totalCount - dcCount;

        maxDcCount = Math.max(maxDcCount, dcCount);
        maxEcCount = Math.max(maxEcCount, ecCount);

        dcdata[r] = new Array(dcCount);

        for (var i = 0; i < dcdata[r].length; i += 1) {
          dcdata[r][i] = 0xff & buffer.getBuffer()[i + offset];
        }
        offset += dcCount;

        var rsPoly = QRUtil.getErrorCorrectPolynomial(ecCount);
        var rawPoly = qrPolynomial(dcdata[r], rsPoly.getLength() - 1);

        var modPoly = rawPoly.mod(rsPoly);
        ecdata[r] = new Array(rsPoly.getLength() - 1);
        for (var i = 0; i < ecdata[r].length; i += 1) {
          var modIndex = i + modPoly.getLength() - ecdata[r].length;
          ecdata[r][i] = (modIndex >= 0)? modPoly.getAt(modIndex) : 0;
        }
      }

      var totalCodeCount = 0;
      for (var i = 0; i < rsBlocks.length; i += 1) {
        totalCodeCount += rsBlocks[i].totalCount;
      }

      var data = new Array(totalCodeCount);
      var index = 0;

      for (var i = 0; i < maxDcCount; i += 1) {
        for (var r = 0; r < rsBlocks.length; r += 1) {
          if (i < dcdata[r].length) {
            data[index] = dcdata[r][i];
            index += 1;
          }
        }
      }

      for (var i = 0; i < maxEcCount; i += 1) {
        for (var r = 0; r < rsBlocks.length; r += 1) {
          if (i < ecdata[r].length) {
            data[index] = ecdata[r][i];
            index += 1;
          }
        }
      }

      return data;
    };

    var createData = function(typeNumber, errorCorrectionLevel, dataList) {

      var rsBlocks = QRRSBlock.getRSBlocks(typeNumber, errorCorrectionLevel);

      var buffer = qrBitBuffer();

      for (var i = 0; i < dataList.length; i += 1) {
        var data = dataList[i];
        buffer.put(data.getMode(), 4);
        buffer.put(data.getLength(), QRUtil.getLengthInBits(data.getMode(), typeNumber) );
        data.write(buffer);
      }

      // calc num max data.
      var totalDataCount = 0;
      for (var i = 0; i < rsBlocks.length; i += 1) {
        totalDataCount += rsBlocks[i].dataCount;
      }

      if (buffer.getLengthInBits() > totalDataCount * 8) {
        throw 'code length overflow. ('
          + buffer.getLengthInBits()
          + '>'
          + totalDataCount * 8
          + ')';
      }

      // end code
      if (buffer.getLengthInBits() + 4 <= totalDataCount * 8) {
        buffer.put(0, 4);
      }

      // padding
      while (buffer.getLengthInBits() % 8 != 0) {
        buffer.putBit(false);
      }

      // padding
      while (true) {

        if (buffer.getLengthInBits() >= totalDataCount * 8) {
          break;
        }
        buffer.put(PAD0, 8);

        if (buffer.getLengthInBits() >= totalDataCount * 8) {
          break;
        }
        buffer.put(PAD1, 8);
      }

      return createBytes(buffer, rsBlocks);
    };

    _this.addData = function(data, mode) {

      mode = mode || 'Byte';

      var newData = null;

      switch(mode) {
      case 'Numeric' :
        newData = qrNumber(data);
        break;
      case 'Alphanumeric' :
        newData = qrAlphaNum(data);
        break;
      case 'Byte' :
        newData = qr8BitByte(data);
        break;
      case 'Kanji' :
        newData = qrKanji(data);
        break;
      default :
        throw 'mode:' + mode;
      }

      _dataList.push(newData);
      _dataCache = null;
    };

    _this.isDark = function(row, col) {
      if (row < 0 || _moduleCount <= row || col < 0 || _moduleCount <= col) {
        throw row + ',' + col;
      }
      return _modules[row][col];
    };

    _this.getModuleCount = function() {
      return _moduleCount;
    };

    _this.make = function() {
      if (_typeNumber < 1) {
        var typeNumber = 1;

        for (; typeNumber < 40; typeNumber++) {
          var rsBlocks = QRRSBlock.getRSBlocks(typeNumber, _errorCorrectionLevel);
          var buffer = qrBitBuffer();

          for (var i = 0; i < _dataList.length; i++) {
            var data = _dataList[i];
            buffer.put(data.getMode(), 4);
            buffer.put(data.getLength(), QRUtil.getLengthInBits(data.getMode(), typeNumber) );
            data.write(buffer);
          }

          var totalDataCount = 0;
          for (var i = 0; i < rsBlocks.length; i++) {
            totalDataCount += rsBlocks[i].dataCount;
          }

          if (buffer.getLengthInBits() <= totalDataCount * 8) {
            break;
          }
        }

        _typeNumber = typeNumber;
      }

      makeImpl(false, getBestMaskPattern() );
    };

    _this.createTableTag = function(cellSize, margin) {

      cellSize = cellSize || 2;
      margin = (typeof margin == 'undefined')? cellSize * 4 : margin;

      var qrHtml = '';

      qrHtml += '<table style="';
      qrHtml += ' border-width: 0px; border-style: none;';
      qrHtml += ' border-collapse: collapse;';
      qrHtml += ' padding: 0px; margin: ' + margin + 'px;';
      qrHtml += '">';
      qrHtml += '<tbody>';

      for (var r = 0; r < _this.getModuleCount(); r += 1) {

        qrHtml += '<tr>';

        for (var c = 0; c < _this.getModuleCount(); c += 1) {
          qrHtml += '<td style="';
          qrHtml += ' border-width: 0px; border-style: none;';
          qrHtml += ' border-collapse: collapse;';
          qrHtml += ' padding: 0px; margin: 0px;';
          qrHtml += ' width: ' + cellSize + 'px;';
          qrHtml += ' height: ' + cellSize + 'px;';
          qrHtml += ' background-color: ';
          qrHtml += _this.isDark(r, c)? '#000000' : '#ffffff';
          qrHtml += ';';
          qrHtml += '"/>';
        }

        qrHtml += '</tr>';
      }

      qrHtml += '</tbody>';
      qrHtml += '</table>';

      return qrHtml;
    };

    _this.createSvgTag = function(cellSize, margin, alt, title) {

      var opts = {};
      if (typeof arguments[0] == 'object') {
        // Called by options.
        opts = arguments[0];
        // overwrite cellSize and margin.
        cellSize = opts.cellSize;
        margin = opts.margin;
        alt = opts.alt;
        title = opts.title;
      }

      cellSize = cellSize || 2;
      margin = (typeof margin == 'undefined')? cellSize * 4 : margin;

      // Compose alt property surrogate
      alt = (typeof alt === 'string') ? {text: alt} : alt || {};
      alt.text = alt.text || null;
      alt.id = (alt.text) ? alt.id || 'qrcode-description' : null;

      // Compose title property surrogate
      title = (typeof title === 'string') ? {text: title} : title || {};
      title.text = title.text || null;
      title.id = (title.text) ? title.id || 'qrcode-title' : null;

      var size = _this.getModuleCount() * cellSize + margin * 2;
      var c, mc, r, mr, qrSvg='', rect;

      rect = 'l' + cellSize + ',0 0,' + cellSize +
        ' -' + cellSize + ',0 0,-' + cellSize + 'z ';

      qrSvg += '<svg version="1.1" xmlns="http://www.w3.org/2000/svg"';
      qrSvg += !opts.scalable ? ' width="' + size + 'px" height="' + size + 'px"' : '';
      qrSvg += ' viewBox="0 0 ' + size + ' ' + size + '" ';
      qrSvg += ' preserveAspectRatio="xMinYMin meet"';
      qrSvg += (title.text || alt.text) ? ' role="img" aria-labelledby="' +
          escapeXml([title.id, alt.id].join(' ').trim() ) + '"' : '';
      qrSvg += '>';
      qrSvg += (title.text) ? '<title id="' + escapeXml(title.id) + '">' +
          escapeXml(title.text) + '</title>' : '';
      qrSvg += (alt.text) ? '<description id="' + escapeXml(alt.id) + '">' +
          escapeXml(alt.text) + '</description>' : '';
      qrSvg += '<rect width="100%" height="100%" fill="white" cx="0" cy="0"/>';
      qrSvg += '<path d="';

      for (r = 0; r < _this.getModuleCount(); r += 1) {
        mr = r * cellSize + margin;
        for (c = 0; c < _this.getModuleCount(); c += 1) {
          if (_this.isDark(r, c) ) {
            mc = c*cellSize+margin;
            qrSvg += 'M' + mc + ',' + mr + rect;
          }
        }
      }

      qrSvg += '" stroke="transparent" fill="black"/>';
      qrSvg += '</svg>';

      return qrSvg;
    };

    _this.createDataURL = function(cellSize, margin) {

      cellSize = cellSize || 2;
      margin = (typeof margin == 'undefined')? cellSize * 4 : margin;

      var size = _this.getModuleCount() * cellSize + margin * 2;
      var min = margin;
      var max = size - margin;

      return createDataURL(size, size, function(x, y) {
        if (min <= x && x < max && min <= y && y < max) {
          var c = Math.floor( (x - min) / cellSize);
          var r = Math.floor( (y - min) / cellSize);
          return _this.isDark(r, c)? 0 : 1;
        } else {
          return 1;
        }
      } );
    };

    _this.createImgTag = function(cellSize, margin, alt) {

      cellSize = cellSize || 2;
      margin = (typeof margin == 'undefined')? cellSize * 4 : margin;

      var size = _this.getModuleCount() * cellSize + margin * 2;

      var img = '';
      img += '<img';
      img += '\u0020src="';
      img += _this.createDataURL(cellSize, margin);
      img += '"';
      img += '\u0020width="';
      img += size;
      img += '"';
      img += '\u0020height="';
      img += size;
      img += '"';
      if (alt) {
        img += '\u0020alt="';
        img += escapeXml(alt);
        img += '"';
      }
      img += '/>';

      return img;
    };

    var escapeXml = function(s) {
      var escaped = '';
      for (var i = 0; i < s.length; i += 1) {
        var c = s.charAt(i);
        switch(c) {
        case '<': escaped += '&lt;'; break;
        case '>': escaped += '&gt;'; break;
        case '&': escaped += '&amp;'; break;
        case '"': escaped += '&quot;'; break;
        default : escaped += c; break;
        }
      }
      return escaped;
    };

    var _createHalfASCII = function(margin) {
      var cellSize = 1;
      margin = (typeof margin == 'undefined')? cellSize * 2 : margin;

      var size = _this.getModuleCount() * cellSize + margin * 2;
      var min = margin;
      var max = size - margin;

      var y, x, r1, r2, p;

      var blocks = {
        '██': '█',
        '█ ': '▀',
        ' █': '▄',
        '  ': ' '
      };

      var blocksLastLineNoMargin = {
        '██': '▀',
        '█ ': '▀',
        ' █': ' ',
        '  ': ' '
      };

      var ascii = '';
      for (y = 0; y < size; y += 2) {
        r1 = Math.floor((y - min) / cellSize);
        r2 = Math.floor((y + 1 - min) / cellSize);
        for (x = 0; x < size; x += 1) {
          p = '█';

          if (min <= x && x < max && min <= y && y < max && _this.isDark(r1, Math.floor((x - min) / cellSize))) {
            p = ' ';
          }

          if (min <= x && x < max && min <= y+1 && y+1 < max && _this.isDark(r2, Math.floor((x - min) / cellSize))) {
            p += ' ';
          }
          else {
            p += '█';
          }

          // Output 2 characters per pixel, to create full square. 1 character per pixels gives only half width of square.
          ascii += (margin < 1 && y+1 >= max) ? blocksLastLineNoMargin[p] : blocks[p];
        }

        ascii += '\n';
      }

      if (size % 2 && margin > 0) {
        return ascii.substring(0, ascii.length - size - 1) + Array(size+1).join('▀');
      }

      return ascii.substring(0, ascii.length-1);
    };

    _this.createASCII = function(cellSize, margin) {
      cellSize = cellSize || 1;

      if (cellSize < 2) {
        return _createHalfASCII(margin);
      }

      cellSize -= 1;
      margin = (typeof margin == 'undefined')? cellSize * 2 : margin;

      var size = _this.getModuleCount() * cellSize + margin * 2;
      var min = margin;
      var max = size - margin;

      var y, x, r, p;

      var white = Array(cellSize+1).join('██');
      var black = Array(cellSize+1).join('  ');

      var ascii = '';
      var line = '';
      for (y = 0; y < size; y += 1) {
        r = Math.floor( (y - min) / cellSize);
        line = '';
        for (x = 0; x < size; x += 1) {
          p = 1;

          if (min <= x && x < max && min <= y && y < max && _this.isDark(r, Math.floor((x - min) / cellSize))) {
            p = 0;
          }

          // Output 2 characters per pixel, to create full square. 1 character per pixels gives only half width of square.
          line += p ? white : black;
        }

        for (r = 0; r < cellSize; r += 1) {
          ascii += line + '\n';
        }
      }

      return ascii.substring(0, ascii.length-1);
    };

    _this.renderTo2dContext = function(context, cellSize) {
      cellSize = cellSize || 2;
      var length = _this.getModuleCount();
      for (var row = 0; row < length; row++) {
        for (var col = 0; col < length; col++) {
          context.fillStyle = _this.isDark(row, col) ? 'black' : 'white';
          context.fillRect(row * cellSize, col * cellSize, cellSize, cellSize);
        }
      }
    }

    return _this;
  };

  //---------------------------------------------------------------------
  // qrcode.stringToBytes
  //---------------------------------------------------------------------

  qrcode.stringToBytesFuncs = {
    'default' : function(s) {
      var bytes = [];
      for (var i = 0; i < s.length; i += 1) {
        var c = s.charCodeAt(i);
        bytes.push(c & 0xff);
      }
      return bytes;
    }
  };

  qrcode.stringToBytes = qrcode.stringToBytesFuncs['default'];

  //---------------------------------------------------------------------
  // qrcode.createStringToBytes
  //---------------------------------------------------------------------

  /**
   * @param unicodeData base64 string of byte array.
   * [16bit Unicode],[16bit Bytes], ...
   * @param numChars
   */
  qrcode.createStringToBytes = function(unicodeData, numChars) {

    // create conversion map.

    var unicodeMap = function() {

      var bin = base64DecodeInputStream(unicodeData);
      var read = function() {
        var b = bin.read();
        if (b == -1) throw 'eof';
        return b;
      };

      var count = 0;
      var unicodeMap = {};
      while (true) {
        var b0 = bin.read();
        if (b0 == -1) break;
        var b1 = read();
        var b2 = read();
        var b3 = read();
        var k = String.fromCharCode( (b0 << 8) | b1);
        var v = (b2 << 8) | b3;
        unicodeMap[k] = v;
        count += 1;
      }
      if (count != numChars) {
        throw count + ' != ' + numChars;
      }

      return unicodeMap;
    }();

    var unknownChar = '?'.charCodeAt(0);

    return function(s) {
      var bytes = [];
      for (var i = 0; i < s.length; i += 1) {
        var c = s.charCodeAt(i);
        if (c < 128) {
          bytes.push(c);
        } else {
          var b = unicodeMap[s.charAt(i)];
          if (typeof b == 'number') {
            if ( (b & 0xff) == b) {
              // 1byte
              bytes.push(b);
            } else {
              // 2bytes
              bytes.push(b >>> 8);
              bytes.push(b & 0xff);
            }
          } else {
            bytes.push(unknownChar);
          }
        }
      }
      return bytes;
    };
  };

  //---------------------------------------------------------------------
  // QRMode
  //---------------------------------------------------------------------

  var QRMode = {
    MODE_NUMBER :    1 << 0,
    MODE_ALPHA_NUM : 1 << 1,
    MODE_8BIT_BYTE : 1 << 2,
    MODE_KANJI :     1 << 3
  };

  //---------------------------------------------------------------------
  // QRErrorCorrectionLevel
  //---------------------------------------------------------------------

  var QRErrorCorrectionLevel = {
    L : 1,
    M : 0,
    Q : 3,
    H : 2
  };

  //---------------------------------------------------------------------
  // QRMaskPattern
  //---------------------------------------------------------------------

  var QRMaskPattern = {
    PATTERN000 : 0,
    PATTERN001 : 1,
    PATTERN010 : 2,
    PATTERN011 : 3,
    PATTERN100 : 4,
    PATTERN101 : 5,
    PATTERN110 : 6,
    PATTERN111 : 7
  };

  //---------------------------------------------------------------------
  // QRUtil
  //---------------------------------------------------------------------

  var QRUtil = function() {

    var PATTERN_POSITION_TABLE = [
      [],
      [6, 18],
      [6, 22],
      [6, 26],
      [6, 30],
      [6, 34],
      [6, 22, 38],
      [6, 24, 42],
      [6, 26, 46],
      [6, 28, 50],
      [6, 30, 54],
      [6, 32, 58],
      [6, 34, 62],
      [6, 26, 46, 66],
      [6, 26, 48, 70],
      [6, 26, 50, 74],
      [6, 30, 54, 78],
      [6, 30, 56, 82],
      [6, 30, 58, 86],
      [6, 34, 62, 90],
      [6, 28, 50, 72, 94],
      [6, 26, 50, 74, 98],
      [6, 30, 54, 78, 102],
      [6, 28, 54, 80, 106],
      [6, 32, 58, 84, 110],
      [6, 30, 58, 86, 114],
      [6, 34, 62, 90, 118],
      [6, 26, 50, 74, 98, 122],
      [6, 30, 54, 78, 102, 126],
      [6, 26, 52, 78, 104, 130],
      [6, 30, 56, 82, 108, 134],
      [6, 34, 60, 86, 112, 138],
      [6, 30, 58, 86, 114, 142],
      [6, 34, 62, 90, 118, 146],
      [6, 30, 54, 78, 102, 126, 150],
      [6, 24, 50, 76, 102, 128, 154],
      [6, 28, 54, 80, 106, 132, 158],
      [6, 32, 58, 84, 110, 136, 162],
      [6, 26, 54, 82, 110, 138, 166],
      [6, 30, 58, 86, 114, 142, 170]
    ];
    var G15 = (1 << 10) | (1 << 8) | (1 << 5) | (1 << 4) | (1 << 2) | (1 << 1) | (1 << 0);
    var G18 = (1 << 12) | (1 << 11) | (1 << 10) | (1 << 9) | (1 << 8) | (1 << 5) | (1 << 2) | (1 << 0);
    var G15_MASK = (1 << 14) | (1 << 12) | (1 << 10) | (1 << 4) | (1 << 1);

    var _this = {};

    var getBCHDigit = function(data) {
      var digit = 0;
      while (data != 0) {
        digit += 1;
        data >>>= 1;
      }
      return digit;
    };

    _this.getBCHTypeInfo = function(data) {
      var d = data << 10;
      while (getBCHDigit(d) - getBCHDigit(G15) >= 0) {
        d ^= (G15 << (getBCHDigit(d) - getBCHDigit(G15) ) );
      }
      return ( (data << 10) | d) ^ G15_MASK;
    };

    _this.getBCHTypeNumber = function(data) {
      var d = data << 12;
      while (getBCHDigit(d) - getBCHDigit(G18) >= 0) {
        d ^= (G18 << (getBCHDigit(d) - getBCHDigit(G18) ) );
      }
      return (data << 12) | d;
    };

    _this.getPatternPosition = function(typeNumber) {
      return PATTERN_POSITION_TABLE[typeNumber - 1];
    };

    _this.getMaskFunction = function(maskPattern) {

      switch (maskPattern) {

      case QRMaskPattern.PATTERN000 :
        return function(i, j) { return (i + j) % 2 == 0; };
      case QRMaskPattern.PATTERN001 :
        return function(i, j) { return i % 2 == 0; };
      case QRMaskPattern.PATTERN010 :
        return function(i, j) { return j % 3 == 0; };
      case QRMaskPattern.PATTERN011 :
        return function(i, j) { return (i + j) % 3 == 0; };
      case QRMaskPattern.PATTERN100 :
        return function(i, j) { return (Math.floor(i / 2) + Math.floor(j / 3) ) % 2 == 0; };
      case QRMaskPattern.PATTERN101 :
        return function(i, j) { return (i * j) % 2 + (i * j) % 3 == 0; };
      case QRMaskPattern.PATTERN110 :
        return function(i, j) { return ( (i * j) % 2 + (i * j) % 3) % 2 == 0; };
      case QRMaskPattern.PATTERN111 :
        return function(i, j) { return ( (i * j) % 3 + (i + j) % 2) % 2 == 0; };

      default :
        throw 'bad maskPattern:' + maskPattern;
      }
    };

    _this.getErrorCorrectPolynomial = function(errorCorrectLength) {
      var a = qrPolynomial([1], 0);
      for (var i = 0; i < errorCorrectLength; i += 1) {
        a = a.multiply(qrPolynomial([1, QRMath.gexp(i)], 0) );
      }
      return a;
    };

    _this.getLengthInBits = function(mode, type) {

      if (1 <= type && type < 10) {

        // 1 - 9

        switch(mode) {
        case QRMode.MODE_NUMBER    : return 10;
        case QRMode.MODE_ALPHA_NUM : return 9;
        case QRMode.MODE_8BIT_BYTE : return 8;
        case QRMode.MODE_KANJI     : return 8;
        default :
          throw 'mode:' + mode;
        }

      } else if (type < 27) {

        // 10 - 26

        switch(mode) {
        case QRMode.MODE_NUMBER    : return 12;
        case QRMode.MODE_ALPHA_NUM : return 11;
        case QRMode.MODE_8BIT_BYTE : return 16;
        case QRMode.MODE_KANJI     : return 10;
        default :
          throw 'mode:' + mode;
        }

      } else if (type < 41) {

        // 27 - 40

        switch(mode) {
        case QRMode.MODE_NUMBER    : return 14;
        case QRMode.MODE_ALPHA_NUM : return 13;
        case QRMode.MODE_8BIT_BYTE : return 16;
        case QRMode.MODE_KANJI     : return 12;
        default :
          throw 'mode:' + mode;
        }

      } else {
        throw 'type:' + type;
      }
    };

    _this.getLostPoint = function(qrcode) {

      var moduleCount = qrcode.getModuleCount();

      var lostPoint = 0;

      // LEVEL1

      for (var row = 0; row < moduleCount; row += 1) {
        for (var col = 0; col < moduleCount; col += 1) {

          var sameCount = 0;
          var dark = qrcode.isDark(row, col);

          for (var r = -1; r <= 1; r += 1) {

            if (row + r < 0 || moduleCount <= row + r) {
              continue;
            }

            for (var c = -1; c <= 1; c += 1) {

              if (col + c < 0 || moduleCount <= col + c) {
                continue;
              }

              if (r == 0 && c == 0) {
                continue;
              }

              if (dark == qrcode.isDark(row + r, col + c) ) {
                sameCount += 1;
              }
            }
          }

          if (sameCount > 5) {
            lostPoint += (3 + sameCount - 5);
          }
        }
      };

      // LEVEL2

      for (var row = 0; row < moduleCount - 1; row += 1) {
        for (var col = 0; col < moduleCount - 1; col += 1) {
          var count = 0;
          if (qrcode.isDark(row, col) ) count += 1;
          if (qrcode.isDark(row + 1, col) ) count += 1;
          if (qrcode.isDark(row, col + 1) ) count += 1;
          if (qrcode.isDark(row + 1, col + 1) ) count += 1;
          if (count == 0 || count == 4) {
            lostPoint += 3;
          }
        }
      }

      // LEVEL3

      for (var row = 0; row < moduleCount; row += 1) {
        for (var col = 0; col < moduleCount - 6; col += 1) {
          if (qrcode.isDark(row, col)
              && !qrcode.isDark(row, col + 1)
              &&  qrcode.isDark(row, col + 2)
              &&  qrcode.isDark(row, col + 3)
              &&  qrcode.isDark(row, col + 4)
              && !qrcode.isDark(row, col + 5)
              &&  qrcode.isDark(row, col + 6) ) {
            lostPoint += 40;
          }
        }
      }

      for (var col = 0; col < moduleCount; col += 1) {
        for (var row = 0; row < moduleCount - 6; row += 1) {
          if (qrcode.isDark(row, col)
              && !qrcode.isDark(row + 1, col)
              &&  qrcode.isDark(row + 2, col)
              &&  qrcode.isDark(row + 3, col)
              &&  qrcode.isDark(row + 4, col)
              && !qrcode.isDark(row + 5, col)
              &&  qrcode.isDark(row + 6, col) ) {
            lostPoint += 40;
          }
        }
      }

      // LEVEL4

      var darkCount = 0;

      for (var col = 0; col < moduleCount; col += 1) {
        for (var row = 0; row < moduleCount; row += 1) {
          if (qrcode.isDark(row, col) ) {
            darkCount += 1;
          }
        }
      }

      var ratio = Math.abs(100 * darkCount / moduleCount / moduleCount - 50) / 5;
      lostPoint += ratio * 10;

      return lostPoint;
    };

    return _this;
  }();

  //---------------------------------------------------------------------
  // QRMath
  //---------------------------------------------------------------------

  var QRMath = function() {

    var EXP_TABLE = new Array(256);
    var LOG_TABLE = new Array(256);

    // initialize tables
    for (var i = 0; i < 8; i += 1) {
      EXP_TABLE[i] = 1 << i;
    }
    for (var i = 8; i < 256; i += 1) {
      EXP_TABLE[i] = EXP_TABLE[i - 4]
        ^ EXP_TABLE[i - 5]
        ^ EXP_TABLE[i - 6]
        ^ EXP_TABLE[i - 8];
    }
    for (var i = 0; i < 255; i += 1) {
      LOG_TABLE[EXP_TABLE[i] ] = i;
    }

    var _this = {};

    _this.glog = function(n) {

      if (n < 1) {
        throw 'glog(' + n + ')';
      }

      return LOG_TABLE[n];
    };

    _this.gexp = function(n) {

      while (n < 0) {
        n += 255;
      }

      while (n >= 256) {
        n -= 255;
      }

      return EXP_TABLE[n];
    };

    return _this;
  }();

  //---------------------------------------------------------------------
  // qrPolynomial
  //---------------------------------------------------------------------

  function qrPolynomial(num, shift) {

    if (typeof num.length == 'undefined') {
      throw num.length + '/' + shift;
    }

    var _num = function() {
      var offset = 0;
      while (offset < num.length && num[offset] == 0) {
        offset += 1;
      }
      var _num = new Array(num.length - offset + shift);
      for (var i = 0; i < num.length - offset; i += 1) {
        _num[i] = num[i + offset];
      }
      return _num;
    }();

    var _this = {};

    _this.getAt = function(index) {
      return _num[index];
    };

    _this.getLength = function() {
      return _num.length;
    };

    _this.multiply = function(e) {

      var num = new Array(_this.getLength() + e.getLength() - 1);

      for (var i = 0; i < _this.getLength(); i += 1) {
        for (var j = 0; j < e.getLength(); j += 1) {
          num[i + j] ^= QRMath.gexp(QRMath.glog(_this.getAt(i) ) + QRMath.glog(e.getAt(j) ) );
        }
      }

      return qrPolynomial(num, 0);
    };

    _this.mod = function(e) {

      if (_this.getLength() - e.getLength() < 0) {
        return _this;
      }

      var ratio = QRMath.glog(_this.getAt(0) ) - QRMath.glog(e.getAt(0) );

      var num = new Array(_this.getLength() );
      for (var i = 0; i < _this.getLength(); i += 1) {
        num[i] = _this.getAt(i);
      }

      for (var i = 0; i < e.getLength(); i += 1) {
        num[i] ^= QRMath.gexp(QRMath.glog(e.getAt(i) ) + ratio);
      }

      // recursive call
      return qrPolynomial(num, 0).mod(e);
    };

    return _this;
  };

  //---------------------------------------------------------------------
  // QRRSBlock
  //---------------------------------------------------------------------

  var QRRSBlock = function() {

    var RS_BLOCK_TABLE = [

      // L
      // M
      // Q
      // H

      // 1
      [1, 26, 19],
      [1, 26, 16],
      [1, 26, 13],
      [1, 26, 9],

      // 2
      [1, 44, 34],
      [1, 44, 28],
      [1, 44, 22],
      [1, 44, 16],

      // 3
      [1, 70, 55],
      [1, 70, 44],
      [2, 35, 17],
      [2, 35, 13],

      // 4
      [1, 100, 80],
      [2, 50, 32],
      [2, 50, 24],
      [4, 25, 9],

      // 5
      [1, 134, 108],
      [2, 67, 43],
      [2, 33, 15, 2, 34, 16],
      [2, 33, 11, 2, 34, 12],

      // 6
      [2, 86, 68],
      [4, 43, 27],
      [4, 43, 19],
      [4, 43, 15],

      // 7
      [2, 98, 78],
      [4, 49, 31],
      [2, 32, 14, 4, 33, 15],
      [4, 39, 13, 1, 40, 14],

      // 8
      [2, 121, 97],
      [2, 60, 38, 2, 61, 39],
      [4, 40, 18, 2, 41, 19],
      [4, 40, 14, 2, 41, 15],

      // 9
      [2, 146, 116],
      [3, 58, 36, 2, 59, 37],
      [4, 36, 16, 4, 37, 17],
      [4, 36, 12, 4, 37, 13],

      // 10
      [2, 86, 68, 2, 87, 69],
      [4, 69, 43, 1, 70, 44],
      [6, 43, 19, 2, 44, 20],
      [6, 43, 15, 2, 44, 16],

      // 11
      [4, 101, 81],
      [1, 80, 50, 4, 81, 51],
      [4, 50, 22, 4, 51, 23],
      [3, 36, 12, 8, 37, 13],

      // 12
      [2, 116, 92, 2, 117, 93],
      [6, 58, 36, 2, 59, 37],
      [4, 46, 20, 6, 47, 21],
      [7, 42, 14, 4, 43, 15],

      // 13
      [4, 133, 107],
      [8, 59, 37, 1, 60, 38],
      [8, 44, 20, 4, 45, 21],
      [12, 33, 11, 4, 34, 12],

      // 14
      [3, 145, 115, 1, 146, 116],
      [4, 64, 40, 5, 65, 41],
      [11, 36, 16, 5, 37, 17],
      [11, 36, 12, 5, 37, 13],

      // 15
      [5, 109, 87, 1, 110, 88],
      [5, 65, 41, 5, 66, 42],
      [5, 54, 24, 7, 55, 25],
      [11, 36, 12, 7, 37, 13],

      // 16
      [5, 122, 98, 1, 123, 99],
      [7, 73, 45, 3, 74, 46],
      [15, 43, 19, 2, 44, 20],
      [3, 45, 15, 13, 46, 16],

      // 17
      [1, 135, 107, 5, 136, 108],
      [10, 74, 46, 1, 75, 47],
      [1, 50, 22, 15, 51, 23],
      [2, 42, 14, 17, 43, 15],

      // 18
      [5, 150, 120, 1, 151, 121],
      [9, 69, 43, 4, 70, 44],
      [17, 50, 22, 1, 51, 23],
      [2, 42, 14, 19, 43, 15],

      // 19
      [3, 141, 113, 4, 142, 114],
      [3, 70, 44, 11, 71, 45],
      [17, 47, 21, 4, 48, 22],
      [9, 39, 13, 16, 40, 14],

      // 20
      [3, 135, 107, 5, 136, 108],
      [3, 67, 41, 13, 68, 42],
      [15, 54, 24, 5, 55, 25],
      [15, 43, 15, 10, 44, 16],

      // 21
      [4, 144, 116, 4, 145, 117],
      [17, 68, 42],
      [17, 50, 22, 6, 51, 23],
      [19, 46, 16, 6, 47, 17],

      // 22
      [2, 139, 111, 7, 140, 112],
      [17, 74, 46],
      [7, 54, 24, 16, 55, 25],
      [34, 37, 13],

      // 23
      [4, 151, 121, 5, 152, 122],
      [4, 75, 47, 14, 76, 48],
      [11, 54, 24, 14, 55, 25],
      [16, 45, 15, 14, 46, 16],

      // 24
      [6, 147, 117, 4, 148, 118],
      [6, 73, 45, 14, 74, 46],
      [11, 54, 24, 16, 55, 25],
      [30, 46, 16, 2, 47, 17],

      // 25
      [8, 132, 106, 4, 133, 107],
      [8, 75, 47, 13, 76, 48],
      [7, 54, 24, 22, 55, 25],
      [22, 45, 15, 13, 46, 16],

      // 26
      [10, 142, 114, 2, 143, 115],
      [19, 74, 46, 4, 75, 47],
      [28, 50, 22, 6, 51, 23],
      [33, 46, 16, 4, 47, 17],

      // 27
      [8, 152, 122, 4, 153, 123],
      [22, 73, 45, 3, 74, 46],
      [8, 53, 23, 26, 54, 24],
      [12, 45, 15, 28, 46, 16],

      // 28
      [3, 147, 117, 10, 148, 118],
      [3, 73, 45, 23, 74, 46],
      [4, 54, 24, 31, 55, 25],
      [11, 45, 15, 31, 46, 16],

      // 29
      [7, 146, 116, 7, 147, 117],
      [21, 73, 45, 7, 74, 46],
      [1, 53, 23, 37, 54, 24],
      [19, 45, 15, 26, 46, 16],

      // 30
      [5, 145, 115, 10, 146, 116],
      [19, 75, 47, 10, 76, 48],
      [15, 54, 24, 25, 55, 25],
      [23, 45, 15, 25, 46, 16],

      // 31
      [13, 145, 115, 3, 146, 116],
      [2, 74, 46, 29, 75, 47],
      [42, 54, 24, 1, 55, 25],
      [23, 45, 15, 28, 46, 16],

      // 32
      [17, 145, 115],
      [10, 74, 46, 23, 75, 47],
      [10, 54, 24, 35, 55, 25],
      [19, 45, 15, 35, 46, 16],

      // 33
      [17, 145, 115, 1, 146, 116],
      [14, 74, 46, 21, 75, 47],
      [29, 54, 24, 19, 55, 25],
      [11, 45, 15, 46, 46, 16],

      // 34
      [13, 145, 115, 6, 146, 116],
      [14, 74, 46, 23, 75, 47],
      [44, 54, 24, 7, 55, 25],
      [59, 46, 16, 1, 47, 17],

      // 35
      [12, 151, 121, 7, 152, 122],
      [12, 75, 47, 26, 76, 48],
      [39, 54, 24, 14, 55, 25],
      [22, 45, 15, 41, 46, 16],

      // 36
      [6, 151, 121, 14, 152, 122],
      [6, 75, 47, 34, 76, 48],
      [46, 54, 24, 10, 55, 25],
      [2, 45, 15, 64, 46, 16],

      // 37
      [17, 152, 122, 4, 153, 123],
      [29, 74, 46, 14, 75, 47],
      [49, 54, 24, 10, 55, 25],
      [24, 45, 15, 46, 46, 16],

      // 38
      [4, 152, 122, 18, 153, 123],
      [13, 74, 46, 32, 75, 47],
      [48, 54, 24, 14, 55, 25],
      [42, 45, 15, 32, 46, 16],

      // 39
      [20, 147, 117, 4, 148, 118],
      [40, 75, 47, 7, 76, 48],
      [43, 54, 24, 22, 55, 25],
      [10, 45, 15, 67, 46, 16],

      // 40
      [19, 148, 118, 6, 149, 119],
      [18, 75, 47, 31, 76, 48],
      [34, 54, 24, 34, 55, 25],
      [20, 45, 15, 61, 46, 16]
    ];

    var qrRSBlock = function(totalCount, dataCount) {
      var _this = {};
      _this.totalCount = totalCount;
      _this.dataCount = dataCount;
      return _this;
    };

    var _this = {};

    var getRsBlockTable = function(typeNumber, errorCorrectionLevel) {

      switch(errorCorrectionLevel) {
      case QRErrorCorrectionLevel.L :
        return RS_BLOCK_TABLE[(typeNumber - 1) * 4 + 0];
      case QRErrorCorrectionLevel.M :
        return RS_BLOCK_TABLE[(typeNumber - 1) * 4 + 1];
      case QRErrorCorrectionLevel.Q :
        return RS_BLOCK_TABLE[(typeNumber - 1) * 4 + 2];
      case QRErrorCorrectionLevel.H :
        return RS_BLOCK_TABLE[(typeNumber - 1) * 4 + 3];
      default :
        return undefined;
      }
    };

    _this.getRSBlocks = function(typeNumber, errorCorrectionLevel) {

      var rsBlock = getRsBlockTable(typeNumber, errorCorrectionLevel);

      if (typeof rsBlock == 'undefined') {
        throw 'bad rs block @ typeNumber:' + typeNumber +
            '/errorCorrectionLevel:' + errorCorrectionLevel;
      }

      var length = rsBlock.length / 3;

      var list = [];

      for (var i = 0; i < length; i += 1) {

        var count = rsBlock[i * 3 + 0];
        var totalCount = rsBlock[i * 3 + 1];
        var dataCount = rsBlock[i * 3 + 2];

        for (var j = 0; j < count; j += 1) {
          list.push(qrRSBlock(totalCount, dataCount) );
        }
      }

      return list;
    };

    return _this;
  }();

  //---------------------------------------------------------------------
  // qrBitBuffer
  //---------------------------------------------------------------------

  var qrBitBuffer = function() {

    var _buffer = [];
    var _length = 0;

    var _this = {};

    _this.getBuffer = function() {
      return _buffer;
    };

    _this.getAt = function(index) {
      var bufIndex = Math.floor(index / 8);
      return ( (_buffer[bufIndex] >>> (7 - index % 8) ) & 1) == 1;
    };

    _this.put = function(num, length) {
      for (var i = 0; i < length; i += 1) {
        _this.putBit( ( (num >>> (length - i - 1) ) & 1) == 1);
      }
    };

    _this.getLengthInBits = function() {
      return _length;
    };

    _this.putBit = function(bit) {

      var bufIndex = Math.floor(_length / 8);
      if (_buffer.length <= bufIndex) {
        _buffer.push(0);
      }

      if (bit) {
        _buffer[bufIndex] |= (0x80 >>> (_length % 8) );
      }

      _length += 1;
    };

    return _this;
  };

  //---------------------------------------------------------------------
  // qrNumber
  //---------------------------------------------------------------------

  var qrNumber = function(data) {

    var _mode = QRMode.MODE_NUMBER;
    var _data = data;

    var _this = {};

    _this.getMode = function() {
      return _mode;
    };

    _this.getLength = function(buffer) {
      return _data.length;
    };

    _this.write = function(buffer) {

      var data = _data;

      var i = 0;

      while (i + 2 < data.length) {
        buffer.put(strToNum(data.substring(i, i + 3) ), 10);
        i += 3;
      }

      if (i < data.length) {
        if (data.length - i == 1) {
          buffer.put(strToNum(data.substring(i, i + 1) ), 4);
        } else if (data.length - i == 2) {
          buffer.put(strToNum(data.substring(i, i + 2) ), 7);
        }
      }
    };

    var strToNum = function(s) {
      var num = 0;
      for (var i = 0; i < s.length; i += 1) {
        num = num * 10 + chatToNum(s.charAt(i) );
      }
      return num;
    };

    var chatToNum = function(c) {
      if ('0' <= c && c <= '9') {
        return c.charCodeAt(0) - '0'.charCodeAt(0);
      }
      throw 'illegal char :' + c;
    };

    return _this;
  };

  //---------------------------------------------------------------------
  // qrAlphaNum
  //---------------------------------------------------------------------

  var qrAlphaNum = function(data) {

    var _mode = QRMode.MODE_ALPHA_NUM;
    var _data = data;

    var _this = {};

    _this.getMode = function() {
      return _mode;
    };

    _this.getLength = function(buffer) {
      return _data.length;
    };

    _this.write = function(buffer) {

      var s = _data;

      var i = 0;

      while (i + 1 < s.length) {
        buffer.put(
          getCode(s.charAt(i) ) * 45 +
          getCode(s.charAt(i + 1) ), 11);
        i += 2;
      }

      if (i < s.length) {
        buffer.put(getCode(s.charAt(i) ), 6);
      }
    };

    var getCode = function(c) {

      if ('0' <= c && c <= '9') {
        return c.charCodeAt(0) - '0'.charCodeAt(0);
      } else if ('A' <= c && c <= 'Z') {
        return c.charCodeAt(0) - 'A'.charCodeAt(0) + 10;
      } else {
        switch (c) {
        case ' ' : return 36;
        case '$' : return 37;
        case '%' : return 38;
        case '*' : return 39;
        case '+' : return 40;
        case '-' : return 41;
        case '.' : return 42;
        case '/' : return 43;
        case ':' : return 44;
        default :
          throw 'illegal char :' + c;
        }
      }
    };

    return _this;
  };

  //---------------------------------------------------------------------
  // qr8BitByte
  //---------------------------------------------------------------------

  var qr8BitByte = function(data) {

    var _mode = QRMode.MODE_8BIT_BYTE;
    var _data = data;
    var _bytes = qrcode.stringToBytes(data);

    var _this = {};

    _this.getMode = function() {
      return _mode;
    };

    _this.getLength = function(buffer) {
      return _bytes.length;
    };

    _this.write = function(buffer) {
      for (var i = 0; i < _bytes.length; i += 1) {
        buffer.put(_bytes[i], 8);
      }
    };

    return _this;
  };

  //---------------------------------------------------------------------
  // qrKanji
  //---------------------------------------------------------------------

  var qrKanji = function(data) {

    var _mode = QRMode.MODE_KANJI;
    var _data = data;

    var stringToBytes = qrcode.stringToBytesFuncs['SJIS'];
    if (!stringToBytes) {
      throw 'sjis not supported.';
    }
    !function(c, code) {
      // self test for sjis support.
      var test = stringToBytes(c);
      if (test.length != 2 || ( (test[0] << 8) | test[1]) != code) {
        throw 'sjis not supported.';
      }
    }('\u53cb', 0x9746);

    var _bytes = stringToBytes(data);

    var _this = {};

    _this.getMode = function() {
      return _mode;
    };

    _this.getLength = function(buffer) {
      return ~~(_bytes.length / 2);
    };

    _this.write = function(buffer) {

      var data = _bytes;

      var i = 0;

      while (i + 1 < data.length) {

        var c = ( (0xff & data[i]) << 8) | (0xff & data[i + 1]);

        if (0x8140 <= c && c <= 0x9FFC) {
          c -= 0x8140;
        } else if (0xE040 <= c && c <= 0xEBBF) {
          c -= 0xC140;
        } else {
          throw 'illegal char at ' + (i + 1) + '/' + c;
        }

        c = ( (c >>> 8) & 0xff) * 0xC0 + (c & 0xff);

        buffer.put(c, 13);

        i += 2;
      }

      if (i < data.length) {
        throw 'illegal char at ' + (i + 1);
      }
    };

    return _this;
  };

  //=====================================================================
  // GIF Support etc.
  //

  //---------------------------------------------------------------------
  // byteArrayOutputStream
  //---------------------------------------------------------------------

  var byteArrayOutputStream = function() {

    var _bytes = [];

    var _this = {};

    _this.writeByte = function(b) {
      _bytes.push(b & 0xff);
    };

    _this.writeShort = function(i) {
      _this.writeByte(i);
      _this.writeByte(i >>> 8);
    };

    _this.writeBytes = function(b, off, len) {
      off = off || 0;
      len = len || b.length;
      for (var i = 0; i < len; i += 1) {
        _this.writeByte(b[i + off]);
      }
    };

    _this.writeString = function(s) {
      for (var i = 0; i < s.length; i += 1) {
        _this.writeByte(s.charCodeAt(i) );
      }
    };

    _this.toByteArray = function() {
      return _bytes;
    };

    _this.toString = function() {
      var s = '';
      s += '[';
      for (var i = 0; i < _bytes.length; i += 1) {
        if (i > 0) {
          s += ',';
        }
        s += _bytes[i];
      }
      s += ']';
      return s;
    };

    return _this;
  };

  //---------------------------------------------------------------------
  // base64EncodeOutputStream
  //---------------------------------------------------------------------

  var base64EncodeOutputStream = function() {

    var _buffer = 0;
    var _buflen = 0;
    var _length = 0;
    var _base64 = '';

    var _this = {};

    var writeEncoded = function(b) {
      _base64 += String.fromCharCode(encode(b & 0x3f) );
    };

    var encode = function(n) {
      if (n < 0) {
        // error.
      } else if (n < 26) {
        return 0x41 + n;
      } else if (n < 52) {
        return 0x61 + (n - 26);
      } else if (n < 62) {
        return 0x30 + (n - 52);
      } else if (n == 62) {
        return 0x2b;
      } else if (n == 63) {
        return 0x2f;
      }
      throw 'n:' + n;
    };

    _this.writeByte = function(n) {

      _buffer = (_buffer << 8) | (n & 0xff);
      _buflen += 8;
      _length += 1;

      while (_buflen >= 6) {
        writeEncoded(_buffer >>> (_buflen - 6) );
        _buflen -= 6;
      }
    };

    _this.flush = function() {

      if (_buflen > 0) {
        writeEncoded(_buffer << (6 - _buflen) );
        _buffer = 0;
        _buflen = 0;
      }

      if (_length % 3 != 0) {
        // padding
        var padlen = 3 - _length % 3;
        for (var i = 0; i < padlen; i += 1) {
          _base64 += '=';
        }
      }
    };

    _this.toString = function() {
      return _base64;
    };

    return _this;
  };

  //---------------------------------------------------------------------
  // base64DecodeInputStream
  //---------------------------------------------------------------------

  var base64DecodeInputStream = function(str) {

    var _str = str;
    var _pos = 0;
    var _buffer = 0;
    var _buflen = 0;

    var _this = {};

    _this.read = function() {

      while (_buflen < 8) {

        if (_pos >= _str.length) {
          if (_buflen == 0) {
            return -1;
          }
          throw 'unexpected end of file./' + _buflen;
        }

        var c = _str.charAt(_pos);
        _pos += 1;

        if (c == '=') {
          _buflen = 0;
          return -1;
        } else if (c.match(/^\s$/) ) {
          // ignore if whitespace.
          continue;
        }

        _buffer = (_buffer << 6) | decode(c.charCodeAt(0) );
        _buflen += 6;
      }

      var n = (_buffer >>> (_buflen - 8) ) & 0xff;
      _buflen -= 8;
      return n;
    };

    var decode = function(c) {
      if (0x41 <= c && c <= 0x5a) {
        return c - 0x41;
      } else if (0x61 <= c && c <= 0x7a) {
        return c - 0x61 + 26;
      } else if (0x30 <= c && c <= 0x39) {
        return c - 0x30 + 52;
      } else if (c == 0x2b) {
        return 62;
      } else if (c == 0x2f) {
        return 63;
      } else {
        throw 'c:' + c;
      }
    };

    return _this;
  };

  //---------------------------------------------------------------------
  // gifImage (B/W)
  //---------------------------------------------------------------------

  var gifImage = function(width, height) {

    var _width = width;
    var _height = height;
    var _data = new Array(width * height);

    var _this = {};

    _this.setPixel = function(x, y, pixel) {
      _data[y * _width + x] = pixel;
    };

    _this.write = function(out) {

      //---------------------------------
      // GIF Signature

      out.writeString('GIF87a');

      //---------------------------------
      // Screen Descriptor

      out.writeShort(_width);
      out.writeShort(_height);

      out.writeByte(0x80); // 2bit
      out.writeByte(0);
      out.writeByte(0);

      //---------------------------------
      // Global Color Map

      // black
      out.writeByte(0x00);
      out.writeByte(0x00);
      out.writeByte(0x00);

      // white
      out.writeByte(0xff);
      out.writeByte(0xff);
      out.writeByte(0xff);

      //---------------------------------
      // Image Descriptor

      out.writeString(',');
      out.writeShort(0);
      out.writeShort(0);
      out.writeShort(_width);
      out.writeShort(_height);
      out.writeByte(0);

      //---------------------------------
      // Local Color Map

      //---------------------------------
      // Raster Data

      var lzwMinCodeSize = 2;
      var raster = getLZWRaster(lzwMinCodeSize);

      out.writeByte(lzwMinCodeSize);

      var offset = 0;

      while (raster.length - offset > 255) {
        out.writeByte(255);
        out.writeBytes(raster, offset, 255);
        offset += 255;
      }

      out.writeByte(raster.length - offset);
      out.writeBytes(raster, offset, raster.length - offset);
      out.writeByte(0x00);

      //---------------------------------
      // GIF Terminator
      out.writeString(';');
    };

    var bitOutputStream = function(out) {

      var _out = out;
      var _bitLength = 0;
      var _bitBuffer = 0;

      var _this = {};

      _this.write = function(data, length) {

        if ( (data >>> length) != 0) {
          throw 'length over';
        }

        while (_bitLength + length >= 8) {
          _out.writeByte(0xff & ( (data << _bitLength) | _bitBuffer) );
          length -= (8 - _bitLength);
          data >>>= (8 - _bitLength);
          _bitBuffer = 0;
          _bitLength = 0;
        }

        _bitBuffer = (data << _bitLength) | _bitBuffer;
        _bitLength = _bitLength + length;
      };

      _this.flush = function() {
        if (_bitLength > 0) {
          _out.writeByte(_bitBuffer);
        }
      };

      return _this;
    };

    var getLZWRaster = function(lzwMinCodeSize) {

      var clearCode = 1 << lzwMinCodeSize;
      var endCode = (1 << lzwMinCodeSize) + 1;
      var bitLength = lzwMinCodeSize + 1;

      // Setup LZWTable
      var table = lzwTable();

      for (var i = 0; i < clearCode; i += 1) {
        table.add(String.fromCharCode(i) );
      }
      table.add(String.fromCharCode(clearCode) );
      table.add(String.fromCharCode(endCode) );

      var byteOut = byteArrayOutputStream();
      var bitOut = bitOutputStream(byteOut);

      // clear code
      bitOut.write(clearCode, bitLength);

      var dataIndex = 0;

      var s = String.fromCharCode(_data[dataIndex]);
      dataIndex += 1;

      while (dataIndex < _data.length) {

        var c = String.fromCharCode(_data[dataIndex]);
        dataIndex += 1;

        if (table.contains(s + c) ) {

          s = s + c;

        } else {

          bitOut.write(table.indexOf(s), bitLength);

          if (table.size() < 0xfff) {

            if (table.size() == (1 << bitLength) ) {
              bitLength += 1;
            }

            table.add(s + c);
          }

          s = c;
        }
      }

      bitOut.write(table.indexOf(s), bitLength);

      // end code
      bitOut.write(endCode, bitLength);

      bitOut.flush();

      return byteOut.toByteArray();
    };

    var lzwTable = function() {

      var _map = {};
      var _size = 0;

      var _this = {};

      _this.add = function(key) {
        if (_this.contains(key) ) {
          throw 'dup key:' + key;
        }
        _map[key] = _size;
        _size += 1;
      };

      _this.size = function() {
        return _size;
      };

      _this.indexOf = function(key) {
        return _map[key];
      };

      _this.contains = function(key) {
        return typeof _map[key] != 'undefined';
      };

      return _this;
    };

    return _this;
  };

  var createDataURL = function(width, height, getPixel) {
    var gif = gifImage(width, height);
    for (var y = 0; y < height; y += 1) {
      for (var x = 0; x < width; x += 1) {
        gif.setPixel(x, y, getPixel(x, y) );
      }
    }

    var b = byteArrayOutputStream();
    gif.write(b);

    var base64 = base64EncodeOutputStream();
    var bytes = b.toByteArray();
    for (var i = 0; i < bytes.length; i += 1) {
      base64.writeByte(bytes[i]);
    }
    base64.flush();

    return 'data:image/gif;base64,' + base64;
  };

  //---------------------------------------------------------------------
  // returns qrcode function.

  return qrcode;
}();

// multibyte support
!function() {

  qrcode.stringToBytesFuncs['UTF-8'] = function(s) {
    // http://stackoverflow.com/questions/18729405/how-to-convert-utf8-string-to-byte-array
    function toUTF8Array(str) {
      var utf8 = [];
      for (var i=0; i < str.length; i++) {
        var charcode = str.charCodeAt(i);
        if (charcode < 0x80) utf8.push(charcode);
        else if (charcode < 0x800) {
          utf8.push(0xc0 | (charcode >> 6),
              0x80 | (charcode & 0x3f));
        }
        else if (charcode < 0xd800 || charcode >= 0xe000) {
          utf8.push(0xe0 | (charcode >> 12),
              0x80 | ((charcode>>6) & 0x3f),
              0x80 | (charcode & 0x3f));
        }
        // surrogate pair
        else {
          i++;
          // UTF-16 encodes 0x10000-0x10FFFF by
          // subtracting 0x10000 and splitting the
          // 20 bits of 0x0-0xFFFFF into two halves
          charcode = 0x10000 + (((charcode & 0x3ff)<<10)
            | (str.charCodeAt(i) & 0x3ff));
          utf8.push(0xf0 | (charcode >>18),
              0x80 | ((charcode>>12) & 0x3f),
              0x80 | ((charcode>>6) & 0x3f),
              0x80 | (charcode & 0x3f));
        }
      }
      return utf8;
    }
    return toUTF8Array(s);
  };

}();

(function (factory) {
  if (typeof define === 'function' && define.amd) {
      define([], factory);
  } else if (typeof exports === 'object') {
      module.exports = factory();
  }
}(function () {
    return qrcode;
}));
