// VERZE 2027-01-01 21:26 · LUX Koupelny · Zpracovani.gs   (při vložení zkontrolujte v LUX ADMIN → Nastavení → Verze serveru)
const VERZE_ZPRACOVANI = '2027-01-01 21:26';
/**
 * LUX Koupelny – Zpracovani.gs   (samostatná kopie aplikace LENKA)
 * ----------------------------------------------------------------------------
 * Zpracování přijatých dokladů na serveru (v telefonu se nic nezpracovává):
 *   1. Rozpoznání dokladu umělou inteligencí Gemini (bezplatná úroveň, klíč z aistudio.google.com).
 *   2. Upravená kopie: oříznutí na samotný doklad a otočení na výšku (PDF), originál ve složce „originály“.
 *   3. List Doklady (jeden řádek = jeden doklad, částky vč. DPH), barevné upozornění na problémy,
 *      list Položky, list Měsíce (součty) a kontrola duplicit.
 *   4. Hotovost a platby kartou se jen zaúčtují; faktury/předpisy účetní schválí → Kolja (proplácí) dostane e-mail, odesílatelé ne
 *      (s historií dříve potvrzených dokladů). Každé odeslání se zapíše do listu Oznámení.
 *
 * Spouští se samo (časovače založí uložení klíče ve Správě):
 *   zpracovatDoklady  – po přijetí dokladu a každých 15 minut (dožene i doklady odložené kvůli limitům)
 *   odeslatOznameni   – denně kolem 7:00 (účetní může poslat i hned tlačítkem)
 */

const LIST_DOKLADY = 'Doklady';
const LIST_POLOZKY = 'Položky';
const LIST_MESICE = 'Měsíce';
const LIST_OZNAMENI = 'Oznámení';

// Sloupce listu Doklady
const DK = {
  DOKLAD: 1, PRIJATO: 2, KDO: 3, DRUH: 4, DATUM: 5, SPLATNOST: 6, DODAVATEL: 7, ICO: 8, CISLO: 9, VS: 10,
  POPIS: 11, CASTKA: 12, MENA: 13, UHRADA: 14, CITELNOST: 15, UPOZORNENI: 16, KONTROLA: 17, KONTROLA_DNE: 18,
  OZNAMENO: 19, SOUBOR: 20, ORIGINAL: 21, POZN_ODES: 22, POZN_UCETNI: 23, STAV: 24, POKUSY: 25, ZAVAZNOST: 26, ZAUCTOVANO: 27, OTISK: 28, NENI_DUP: 29,
  ODBERATEL: 30, ODB_ICO: 31, POSILA: 32,
  // Plátce DPH: rozpis DPH podle sazeb, účet dodavatele (QR platba), úhrada (z výpisů)
  DUZP: 33, DIC: 34, ZAKLAD21: 35, DPH21: 36, ZAKLAD12: 37, DPH12: 38, ZAKLAD0: 39, UCET: 40, ZAPLACENO: 41, PLATBA: 42,
  PDP: 43,   // přenesená daňová povinnost (§ 92e): sazba, kterou daň přizná odběratel (21 / 12), jinak prázdné
  PRIJETI: 45,    // datum přijetí opravené ručně (jinak platí den, kdy doklad přišel do aplikace)
  DAVKA: 46,      // dávka exportu do POHODY (dokud import nepotvrdí Vít, doklad není zaúčtovaný a nejde exportovat znovu)
  MISTO: 47,      // kde soubor na Disku leží (kontrola / schvalene / duplicity / vracene / 2027/01), řídí srovnejSlozky_
  NEPLATCE: 44,   // dodavatel není plátce DPH: jak se to ví ('na dokladu', 'ARES', 'ručně'), jinak prázdné
  DOD_ADRESA: 48, // sídlo dodavatele na dokladu (jen faktury a smlouvy), porovnává se s ARES
  OVERENI: 49,    // kdy se dodavatel ověřil v ARES a registru plátců DPH; prázdné = ověří se při dalším běhu
};
const DK_HLAVICKA = ['Doklad', 'Přijato', 'Odesílatel', 'Druh', 'Datum dokladu', 'Splatnost', 'Dodavatel', 'IČO',
  'Číslo dokladu', 'Var. symbol', 'Popis', 'Částka vč. DPH', 'Měna', 'Úhrada', 'Čitelnost', 'Upozornění', 'Kontrola',
  'Zkontrolováno dne', 'Oznámeno odesílateli', 'Soubor (upravený)', 'Originál', 'Poznámka odesílatele',
  'Poznámka účetní', 'Stav zpracování', 'Pokusy', 'Závažnost', 'Zaúčtováno', 'Otisk souboru', 'Není duplicita',
  'Odběratel na dokladu', 'IČO odběratele', 'Odeslal(a)',
  'DUZP', 'DIČ dodavatele', 'Základ 21 %', 'DPH 21 %', 'Základ 12 %', 'DPH 12 %', 'Bez DPH (0 %, osvobozeno)', 'Účet dodavatele',
  'Zaplaceno', 'Úhrada podle výpisu', 'PDP – sazba samovyměření', 'Neplátce DPH', 'Datum přijetí (opravené)', 'Dávka do POHODY', 'Umístění na Disku',
  'Sídlo dodavatele na dokladu', 'Dodavatel ověřen v registrech'];
const DRUHY = { hotovost: 'Hotovost', karta: 'Platba kartou', faktura: 'Faktura', predpis: 'Předpis', jine: 'Jiné' };
/** Zaplaceno na místě (hotově nebo kartou): neschvaluje se, jen zaúčtuje. */
const naMiste_ = druh => druh === 'hotovost' || druh === 'karta';
const UHRADY = { hotove: 'Hotově', kartou: 'Kartou', prevodem: 'Převodem', neuvedeno: '' };
const CITELNOST = { dobra: 'Dobrá', zhorsena: 'Zhoršená', spatna: 'Špatná' };

// Flash-Lite: bezplatně 15 dotazů/min a 500/den (Flash jen 5/min a 20/den). Jeden doklad = jeden dotaz.
const AI_MODEL_VYCHOZI = 'gemini-3.5-flash-lite';
const AI_PAUZA_MS = 4500;   // mezi doklady, aby se nepřekročilo 15 dotazů za minutu
const ZPRACOVANI_MAX_POKUSU = 3;

// ============================================================================
// HLAVNÍ BĚH – zpracování čekajících dokladů
// ============================================================================
async function zpracovatDoklady() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'zpracovatDoklady' && t.getTriggerSource() === ScriptApp.TriggerSource.CLOCK)
    .forEach(t => { if (!jePravidelny_(t)) ScriptApp.deleteTrigger(t); });
  // Zámek jen pro zpracování (ne LockService – ten by na minuty zablokoval příjem nových dokladů)
  const cache = CacheService.getScriptCache();
  if (cache.get('zpracovani_bezi')) return;   // už běží jiný běh
  cache.put('zpracovani_bezi', '1', 330);
  try {
    if (prop_('GEMINI_KLIC', true) && prop_('OZNAM_CAS', true) !== OZNAM_CAS) try { zalozCasovace_(); } catch (e) { /* zkusí se příště */ }
    const ss = SpreadsheetApp.openById(prop_('SPREADSHEET_ID'));
    const dk = pripravListDoklady_(ss);
    try { nactiZDisku_(); } catch (e) { /* ručně vložené soubory se zkusí příště */ }
    prevezmiZPrijmu_(ss, dk);
    kontrolaDuplicit_(ss);
    srovnejSlozky_(ss, 60 * 1000);   // soubory do složek podle stavu dokladu
    if (prop_('MESICE_ZASTARALE', true)) prepocitejMesice_(ss);   // list Měsíce po úpravách z aplikace
    const klic = prop_('GEMINI_KLIC', true);
    if (!klic) { prepocitejMesice_(ss); return; }

    const zacatek = Date.now();
    const posledni = dk.getLastRow();
    if (posledni < 2) return;
    const data = dk.getRange(2, 1, posledni - 1, DK_HLAVICKA.length).getValues();
    let zmena = false, zpracovanoTed = 0, opakovano = false;
    for (let i = 0; i < data.length; i++) {
      const stav = String(data[i][DK.STAV - 1]);
      if (stav !== 'Čeká' && stav.indexOf('Opakuje se') !== 0) continue;
      if (Date.now() - zacatek > 4 * 60 * 1000) break;   // limit běhu skriptu je 6 min
      const radek = i + 2;
      try {
        if (zpracovanoTed++) Utilities.sleep(AI_PAUZA_MS);
        await zpracujDoklad_(ss, dk, radek, data, klic);
        if (!zmena) PropertiesService.getScriptProperties().deleteProperty('AI_POSLEDNI_CHYBA');   // funguje → stará chyba pryč
        zmena = true;
      } catch (err) {
        const zprava = String(err && err.message || err).slice(0, 150);
        if (err && err.limit && !opakovano && Date.now() - zacatek < 3 * 60 * 1000) {   // minutový limit: chvíli počkat a zkusit znovu
          opakovano = true; Utilities.sleep(30 * 1000); i--; continue;
        }
        if (err && err.limit) {   // limit bezplatné úrovně: nic nepočítat jako chybu, zkusí se později
          PropertiesService.getScriptProperties().setProperty('AI_POSLEDNI_CHYBA', Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'd. M. H:mm') + ' ' + zprava);
          break;
        }
        const pokusy = (Number(data[i][DK.POKUSY - 1]) || 0) + 1;
        dk.getRange(radek, DK.POKUSY).setValue(pokusy);
        PropertiesService.getScriptProperties().setProperty('AI_POSLEDNI_CHYBA', Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'd. M. H:mm') + ' ' + data[i][0] + ': ' + zprava);
        if (pokusy >= ZPRACOVANI_MAX_POKUSU) {
          dk.getRange(radek, DK.STAV).setValue('Chyba: ' + zprava);
          dk.getRange(radek, DK.UPOZORNENI).setValue('Nezpracováno automaticky – zkontrolujte ručně');
          dk.getRange(radek, DK.ZAVAZNOST).setValue(2);
          zmena = true;
        } else {
          dk.getRange(radek, DK.STAV).setValue('Opakuje se (' + zprava + ')');
        }
      }
    }
    if (zmena) prepocitejMesice_(ss);
    if (zmena) { kontrolaDuplicit_(ss); naplanujSrovnani_(); }
    if (Date.now() - zacatek < 4.5 * 60 * 1000) overDodavatele_(ss);   // jinak za 15 minut
  } finally {
    cache.remove('zpracovani_bezi');
  }
}

/**
 * Spustit JEDNOU z editoru po nahrání tohoto souboru: povolí oprávnění (e-maily, časovače),
 * založí listy Doklady, Položky, Oznámení a Měsíce. Klíč Gemini se pak vkládá v LUX ADMIN.
 */
function povolitZpracovani() {
  const ss = SpreadsheetApp.openById(prop_('SPREADSHEET_ID'));
  pripravListDoklady_(ss); pripravListPolozky_(ss); pripravListOznameni_(ss); prepocitejMesice_(ss);
  Logger.log('E-mailů dnes ještě lze poslat: ' + MailApp.getRemainingDailyQuota());
  const klic = prop_('GEMINI_KLIC', true);
  if (klic) {
    const chyba = testKlice_(klic);
    Logger.log(chyba ? 'KLÍČ GEMINI NEFUNGUJE: ' + chyba : 'Klíč Gemini funguje.');
    zalozCasovace_(); Logger.log('Časovače běží.');
  }
  else Logger.log('Hotovo. Teď vložte klíč Gemini v LUX ADMIN → Nastavení.');
}

function jePravidelny_(t) {
  return PropertiesService.getScriptProperties().getProperty('TRIGGER_ZPRAC') === t.getUniqueId();
}

/** Brzké zpracování po přijetí dokladu (volá Prijem.gs). */
function naplanujZpracovani_() {
  if (!prop_('GEMINI_KLIC', true)) return;
  const jednorazove = ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'zpracovatDoklady' && !jePravidelny_(t));
  if (jednorazove.length) return;
  ScriptApp.newTrigger('zpracovatDoklady').timeBased().after(60 * 1000).create();
}

const OZNAM_CAS = '7';   // hodina, kdy Koljovi chodí schválené doklady; po změně si časovač přenastaví nejbližší zpracování
/** Založí pravidelné časovače (volá se při uložení klíče v LUX ADMIN a po změně OZNAM_CAS). */
function zalozCasovace_() {
  const props = PropertiesService.getScriptProperties();
  const vsechny = ScriptApp.getProjectTriggers();
  const ma = (fn, klic) => vsechny.some(t => t.getHandlerFunction() === fn && props.getProperty(klic) === t.getUniqueId());
  if (!ma('zpracovatDoklady', 'TRIGGER_ZPRAC')) {
    const t = ScriptApp.newTrigger('zpracovatDoklady').timeBased().everyMinutes(15).create();
    props.setProperty('TRIGGER_ZPRAC', t.getUniqueId());
  }
  if (!ma('odeslatOznameni', 'TRIGGER_OZNAM') || props.getProperty('OZNAM_CAS') !== OZNAM_CAS) {
    vsechny.filter(t => t.getHandlerFunction() === 'odeslatOznameni').forEach(t => ScriptApp.deleteTrigger(t));
    const t = ScriptApp.newTrigger('odeslatOznameni').timeBased().everyDays(1).atHour(Number(OZNAM_CAS)).nearMinute(0).inTimezone('Europe/Prague').create();
    props.setProperty('TRIGGER_OZNAM', t.getUniqueId());
    props.setProperty('OZNAM_CAS', OZNAM_CAS);
  }
}

/** Nové doklady z listu Příjem → list Doklady (stav Čeká). */
function prevezmiZPrijmu_(ss, dk) {
  const pr = ss.getSheetByName(LIST_PRIJEM);
  if (!pr || pr.getLastRow() < 2) return;
  const mam = new Set(dk.getLastRow() > 1 ? dk.getRange(2, DK.DOKLAD, dk.getLastRow() - 1, 1).getValues().map(r => String(r[0])) : []);
  const od = Math.max(2, pr.getLastRow() - 999);
  const nove = [];
  pr.getRange(od, 1, pr.getLastRow() - od + 1, PR_HLAVICKA.length).getValues().forEach(r => {
    const doklad = String(r[PR.DOKLAD - 1]);
    const stav = String(r[PR.STAV - 1]);
    if (!/^D\d+$/.test(doklad) || mam.has(doklad)) return;
    if (stav.indexOf('Spojuje se') === 0) return;   // počká na spojení stránek
    const radek = new Array(DK_HLAVICKA.length).fill('');
    radek[DK.DOKLAD - 1] = doklad;
    radek[DK.PRIJATO - 1] = r[PR.CAS - 1];
    radek[DK.KDO - 1] = r[PR.KDO - 1];
    radek[DK.POSILA - 1] = r[PR.POSILA - 1] || '';
    radek[DK.ORIGINAL - 1] = r[PR.SOUBOR - 1];
    radek[DK.SOUBOR - 1] = r[PR.SOUBOR - 1];
    radek[DK.POZN_ODES - 1] = r[PR.POZN - 1];
    radek[DK.STAV - 1] = 'Čeká';
    radek[DK.POKUSY - 1] = 0;
    radek[DK.ZAVAZNOST - 1] = 0;
    radek[DK.MISTO - 1] = 'kontrola';   // příjem ukládá rovnou do složky 1 Ke kontrole
    if (stav.indexOf('Nespojeno') === 0) radek[DK.UPOZORNENI - 1] = 'Stránky nebyly spojeny, zpracována jen první';
    nove.push(radek);
  });
  if (nove.length) dk.getRange(dk.getLastRow() + 1, 1, nove.length, DK_HLAVICKA.length).setValues(nove);
}

// ============================================================================
// ZPRACOVÁNÍ JEDNOHO DOKLADU
// ============================================================================
async function zpracujDoklad_(ss, dk, radek, data, klic) {
  const r = data[radek - 2];
  const id = idZOdkazu_(r[DK.ORIGINAL - 1]);
  if (!id) throw new Error('Chybí odkaz na soubor');
  const f = DriveApp.getFileById(id);
  const typ = f.getMimeType();

  // Vstup pro AI i pro upravenou kopii: PDF tak, jak je, obrázek jako JPEG (s orientací z fotoaparátu)
  let vstup;
  if (typ === 'application/pdf') {
    vstup = { typ: 'application/pdf', bajty: f.getBlob().getBytes() };
  } else {
    let bajty;
    try { bajty = nahledJpeg_(id); } catch (e) {
      if (typ !== 'image/jpeg' && typ !== 'image/png') throw e;   // HEIC apod. bez náhledu: zkusí se později
      bajty = f.getBlob().getBytes();
    }
    vstup = { typ: 'image/jpeg', bajty };
  }

  const v = rozpoznejDoklad_(vstup, klic);
  // Datum v budoucnu nebo starší než rok bývá špatně přečtené (např. z čísla dokladu) → vzít DUZP, je-li uvedené a rozumné
  const dnes = Date.now(), d0 = datumZTextu_(v.datum), duzp = datumZTextu_(v.duzp);
  const rozumne = d => d && d.getTime() - dnes <= 2 * 864e5 && dnes - d.getTime() <= 365 * 864e5;
  if (d0 && !rozumne(d0) && rozumne(duzp)) v.datum = v.duzp;   // i datum starší než rok (špatně přečtený rok)
  // Druh a způsob úhrady musí souhlasit (paragon placený kartou = Platba kartou)
  if (v.druh === 'hotovost' && v.uhrada === 'kartou') v.druh = 'karta';
  if (v.druh === 'karta' && (!v.uhrada || v.uhrada === 'neuvedeno' || v.uhrada === 'hotove')) v.uhrada = 'kartou';
  // Výběr z bankomatu = příjem do hotovosti (pokladny), i když se vybíralo kartou
  if (v.vyber_hotovosti === true) {
    v.druh = 'hotovost'; v.uhrada = 'hotove';
    if (!/bankomat|výběr/i.test(v.popis || '')) v.popis = ('Výběr z bankomatu ' + (v.popis || '')).trim();
  }
  v.otisk = otiskSouboru_(id);
  r[DK.OTISK - 1] = v.otisk;
  const org = organizaceOdesilatele_(ss, r[DK.KDO - 1]);
  prohodRoleOdpadu_(v, org);
  const neplatce = zjistiNeplatce_(v);
  if (neplatce) { v.jeNeplatce = true; v.pdp = false; v.dph = []; }   // neplátce DPH neúčtuje, rozpis ani PDP nemá
  const kontroly = kontrolaDokladu_(v, data, radek - 2, org);
  const prev = String(r[DK.UPOZORNENI - 1] || '');
  if (prev && prev.indexOf('Nezpracováno') !== 0) kontroly.texty.unshift(prev);

  // Upravená kopie (oříznutí + otočení). Když se nic nemění, zůstane originál.
  let upraveny = r[DK.ORIGINAL - 1];
  try {
    const pdf = await upravenePdf_(vstup, v.stranky || []);
    if (pdf) {
      const slozka = f.getParents().next();
      const zaklad = f.getName().replace(/\.[a-z0-9]+$/i, '');
      const nova = slozka.createFile(Utilities.newBlob(pdf, 'application/pdf', zaklad + '_upraveno.pdf'));
      upraveny = nova.getUrl();
      const it = slozka.getFoldersByName('originály');
      f.moveTo(it.hasNext() ? it.next() : slozka.createFolder('originály'));
    }
  } catch (e) {
    kontroly.texty.push('Úprava (ořez/otočení) se nepovedla');
  }

  const radekData = data[radek - 2];
  const nastav = (sl, hodnota) => { radekData[sl - 1] = hodnota; };
  nastav(DK.DRUH, DRUHY[v.druh] || 'Jiné');
  nastav(DK.DATUM, datumZTextu_(v.datum) || '');
  nastav(DK.SPLATNOST, datumZTextu_(v.splatnost) || '');
  nastav(DK.DODAVATEL, String(v.dodavatel || '').slice(0, 120));
  nastav(DK.ICO, String(v.ico || '').replace(/\D/g, '').slice(0, 10));
  nastav(DK.CISLO, String(v.cislo || '').slice(0, 40));
  nastav(DK.VS, String(v.vs || '').replace(/\D/g, '').slice(0, 10));
  nastav(DK.POPIS, String(v.popis || '').slice(0, 200));
  nastav(DK.CASTKA, typeof v.castka === 'number' ? Math.round(v.castka * 100) / 100 : '');
  nastav(DK.MENA, menaKod_(v.mena));
  nastav(DK.UHRADA, UHRADY[v.uhrada] || '');
  nastav(DK.CITELNOST, CITELNOST[v.citelnost] || '');
  nastav(DK.UPOZORNENI, kontroly.texty.join('; '));
  nastav(DK.ZAVAZNOST, kontroly.zavaznost);
  nastav(DK.SOUBOR, upraveny);
  nastav(DK.ODBERATEL, String(v.odberatel || '').slice(0, 150));
  nastav(DK.ODB_ICO, icoZTextu_(v.odberatel_ico));
  nastav(DK.DUZP, datumZTextu_(v.duzp) || '');
  nastav(DK.DIC, String(v.dodavatel_dic || '').replace(/\s/g, '').toUpperCase().slice(0, 14));
  // Přenesená daňová povinnost: dodavatel DPH neúčtuje, daň přizná LUX (samovyměření). Částka = základ.
  const pdp = v.pdp === true;
  nastav(DK.PDP, pdp ? ([21, 12].indexOf(v.pdp_sazba) >= 0 ? v.pdp_sazba : 21) : '');
  const roz = pdp ? Object.assign(rozpisDph_([]), { z0: typeof v.castka === 'number' ? v.castka : '' }) : rozpisDph_(v.dph);
  const kontrolaDph = pdp || roz.jina ? { texty: [], problem: false } : kontrolaRozpisuDph_(roz, v.castka, v.mena);   // případně doplní chybějící DPH do roz
  [[DK.ZAKLAD21, roz.z21], [DK.DPH21, roz.d21], [DK.ZAKLAD12, roz.z12], [DK.DPH12, roz.d12], [DK.ZAKLAD0, roz.z0]].forEach(([sl, h]) => nastav(sl, h));
  nastav(DK.NEPLATCE, neplatce);
  if (neplatce) srovnejNeplatce_(radekData);
  nastav(DK.DOD_ADRESA, v.smlouva === true || v.druh === 'faktura' ? String(v.dodavatel_adresa || '').slice(0, 200) : '');
  nastav(DK.OVERENI, '');   // ARES a registr plátců DPH: overDodavatele_ na konci běhu
  nastav(DK.UCET, ucetDodavatele_(v.ucet, v.iban));
  // Účet z faktury s chybným kontrolním součtem nebo neznámou bankou = ověřit (AI mohla špatně přečíst číslice)
  const ku = kontrolaUctu_(radekData[DK.UCET - 1]);
  if (ku.chyba || ku.varovani) {
    radekData[DK.UPOZORNENI - 1] = [radekData[DK.UPOZORNENI - 1], ku.chyba || ku.varovani].filter(Boolean).join('; ');
    if (!(Number(radekData[DK.ZAVAZNOST - 1]) > 0)) nastav(DK.ZAVAZNOST, 1);
  }
  // DPH musí odpovídat základu, součet částce (s tolerancí na zaokrouhlení); jiná sazba než 21/12/0 = ověřit
  const dphTexty = roz.texty.concat(roz.jina ? [] : kontrolaDph.texty);
  if (dphTexty.length) radekData[DK.UPOZORNENI - 1] = [radekData[DK.UPOZORNENI - 1]].concat(dphTexty).filter(Boolean).join('; ');
  if ((roz.jina || kontrolaDph.problem) && !(Number(radekData[DK.ZAVAZNOST - 1]) > 0)) nastav(DK.ZAVAZNOST, 1);
  nastav(DK.STAV, 'Hotovo');
  if (kontroly.duplicita) nastav(DK.STAV, 'Duplicita');   // soubor přesune srovnejSlozky_
  // IČO a VS jako text (nuly na začátku)
  dk.getRange(radek, DK.VS).setNumberFormat('@');
  dk.getRange(radek, DK.ODB_ICO).setNumberFormat('@');
  dk.getRange(radek, DK.UCET).setNumberFormat('@');
  dk.getRange(radek, 1, 1, DK_HLAVICKA.length).setValues([radekData]);

  // Položky
  const pol = (v.polozky || []).slice(0, 60).filter(p => p && String(p.popis || '').trim());
  if (pol.length) {
    const ps = pripravListPolozky_(ss);
    ps.getRange(ps.getLastRow() + 1, 1, pol.length, 7).setValues(pol.map(p => [
      radekData[DK.DOKLAD - 1], radekData[DK.KDO - 1], radekData[DK.DATUM - 1], radekData[DK.DODAVATEL - 1],
      String(p.popis).slice(0, 150), typeof p.mnozstvi === 'number' ? p.mnozstvi : '', typeof p.cena === 'number' ? p.cena : '']));
  }
}

/** Rozpis DPH z AI → základy a daň podle sazeb 21 / 12 / 0 (prázdné, když doklad rozpis neuvádí). */
function rozpisDph_(dph) {
  const o = { z21: '', d21: '', z12: '', d12: '', z0: '', jina: false, texty: [] };
  const r2 = x => Math.round(x * 100) / 100;
  const radky = (dph || []).filter(x => x && typeof x.sazba === 'number' && (typeof x.zaklad === 'number' || typeof x.dan === 'number'));
  if (!radky.length) return o;
  radky.forEach(x => {
    const pricti1 = (k, x) => { if (k && typeof x === 'number') o[k] = r2((Number(o[k]) || 0) + x); };   // co na dokladu není, zůstane prázdné
    const pricti = (kz, kd) => { pricti1(kz, x.zaklad); pricti1(kd, x.dan); };
    if (x.sazba === 21) pricti('z21', 'd21');
    else if (x.sazba === 12) pricti('z12', 'd12');
    else if (x.sazba === 0) pricti('z0', '');
    else { o.jina = true; o.texty.push('Sazba DPH ' + x.sazba + ' % – ověřit'); }
  });
  return o;
}

/** Částka do upozornění: 1425.87 → 1425,87 */
function castkaText_(n) { return Number(n).toFixed(2).replace('.', ','); }

/** Poznámka „Zaokrouhlení −0,30 Kč“ (částka dokladu minus základ + DPH), nebo '' když doklad zaokrouhlený není. */
function textZaokrouhleni_(castka, soucet, mena) {
  const rozdil = Math.round((castka - soucet) * 100) / 100;
  if (!rozdil || !Number.isInteger(castka)) return '';
  const kod = menaKod_(mena);
  return 'Zaokrouhlení ' + (rozdil < 0 ? '−' : '+') + castkaText_(Math.abs(rozdil)) + ' ' + (kod === 'CZK' ? 'Kč' : kod);
}
/** Výstrahy, které mají smysl jen u plátce DPH. */
const RE_JEN_PLATCE = /^(Sazba DPH |Chybí sazba a výše DPH$|Chybí datum zdanitelného plnění)/;
/** Texty, které jsou jen poznámka (ℹ️), ne výstraha. */
const RE_JEN_POZNAMKA = /^(AI: |Zaokrouhlení |Info: )/;

const TOLERANCE_DPH = 0.03;           // DPH na dokladu × vypočtená (základ × sazba): nejvýš 3 haléře
const TOLERANCE_ZAOKROUHLENI = 0.99;  // základ + DPH × částka v celých Kč (zaokrouhlení); u částky s haléři platí TOLERANCE_DPH
const RE_UPOZORNENI_DPH = /^(Rozpis DPH \(|DPH \d+ % (neodpovídá|na dokladu)|Základ \+ DPH|Chybí (DPH|základ DPH) \d+ %|AI: DPH \d+ % dopočítaná|Zaokrouhlení )/;

/**
 * Kontrola rozpisu DPH. Pravidla:
 *  1. U každé sazby musí DPH odpovídat základu (základ × sazba, tolerance TOLERANCE_DPH).
 *  2. Součet základů a DPH smí být od částky jinak nejvýš o zaokrouhlení na celé Kč (TOLERANCE_ZAOKROUHLENI);
 *     částka s haléři zaokrouhlená není, tam platí TOLERANCE_DPH.
 *  3. Chybí-li jen výše DPH a dopočítaná daň na částku sedí, tiše se doplní.
 *  Když vše sedí a rozdíl je jen zaokrouhlení dokladu, vrátí se poznámka „Zaokrouhlení … Kč“, žádná výstraha.
 * o = { z21, d21, z12, d12, z0 } (čísla nebo ''), dopočítanou daň zapíše přímo do o. Vrací { texty, problem }.
 */
function kontrolaRozpisuDph_(o, castka, mena) {
  const r2 = x => Math.round(x * 100) / 100, cislo = x => typeof x === 'number';
  const sazby = [[21, 'z21', 'd21'], [12, 'z12', 'd12']];
  const v = { texty: [], problem: false };
  const chyba = t => { v.texty.push(t); v.problem = true; };
  if (![o.z21, o.d21, o.z12, o.d12, o.z0].some(cislo)) return v;   // doklad rozpis neuvádí
  const chybi = sazby.filter(([s, z, d]) => cislo(o[z]) && Math.abs(o[z] * s / 100) > TOLERANCE_DPH && !o[d]);
  const soucet = dopocet => r2(sazby.reduce((a, [, z, d]) => a + (Number(o[z]) || 0) + (Number(o[d]) || 0), Number(o.z0) || 0) +
    (dopocet ? chybi.reduce((a, [s, z]) => a + r2(o[z] * s / 100), 0) : 0));
  const mez = Number.isInteger(castka) ? TOLERANCE_ZAOKROUHLENI : TOLERANCE_DPH;
  const sedi = x => Math.abs(x - castka) <= mez + 0.001;
  if (chybi.length) {
    if (cislo(castka) && sedi(soucet(true))) {
      chybi.forEach(([s, z, d]) => { o[d] = r2(o[z] * s / 100); });
    } else chybi.forEach(([s, z]) => chyba('Chybí DPH ' + s + ' % (základ ' + castkaText_(o[z]) + (cislo(castka) ? ', částka ' + castkaText_(castka) : '') + ')'));
  }
  let neuplny = v.problem;
  sazby.forEach(([s, z, d]) => {
    if (!cislo(o[d]) || !o[d]) return;
    if (!cislo(o[z]) || !o[z]) { if (Math.abs(o[d]) > TOLERANCE_DPH) { chyba('Chybí základ DPH ' + s + ' % (DPH ' + castkaText_(o[d]) + ')'); neuplny = true; } return; }
    const ma = r2(o[z] * s / 100);
    if (Math.abs(o[d] - ma) > TOLERANCE_DPH + 0.001) chyba('DPH ' + s + ' % neodpovídá základu ' + castkaText_(o[z]) + ' (na dokladu ' + castkaText_(o[d]) + ', má být ' + castkaText_(ma) + ')');
  });
  if (!neuplny && cislo(castka) && !sedi(soucet(false))) chyba('Základ + DPH (' + castkaText_(soucet(false)) + ') nesedí na částku ' + castkaText_(castka));
  const zaokr = !v.problem && cislo(castka) ? textZaokrouhleni_(castka, soucet(false), mena) : '';
  if (zaokr) v.texty.push(zaokr);
  return v;
}

// ============================================================================
// NEPLÁTCE DPH
// ============================================================================
/** Je na dokladu vyčíslená DPH? (nenulová daň, nebo základ v sazbě 21/12 %, který není celou částkou) */
function maDph_(dph, castka) {
  const radky = (dph || []).filter(x => x && typeof x.sazba === 'number');
  if (radky.some(x => typeof x.dan === 'number' && x.dan)) return true;
  if (!radky.some(x => x.sazba > 0 && x.zaklad)) return false;
  const zaklad = radky.reduce((a, x) => a + (Number(x.zaklad) || 0), 0);
  return typeof castka !== 'number' || Math.abs(zaklad - castka) > TOLERANCE_ZAOKROUHLENI + 0.001;
}

/**
 * Pozná dodavatele, který není plátce DPH. Vrací, podle čeho ('na dokladu' / 'ARES'), nebo ''.
 * Doklad s vyčíslenou DPH se za doklad neplátce nepovažuje nikdy. Napsané „Neplátce DPH“ má přednost, jinak rozhodne registr ARES.
 * Když ARES neodpoví nebo IČO chybí, zůstane běžný režim (opraví se ručně v Opravit údaje → Režim DPH).
 */
function zjistiNeplatce_(v) {
  if (maDph_(v.dph, v.castka)) return '';
  if (v.neplatce === true) return 'na dokladu';
  if (v.pdp === true) return '';
  return stavyDphAres_([v.ico])[icoZTextu_(v.ico)] === 'neplatce' ? 'ARES' : '';
}

/** Registrace k DPH podle ARES: { IČO: 'neplatce' | 'platce' | 'nejasne' }; IČO, u kterého ARES neodpověděl, ve výsledku chybí. */
function stavyDphAres_(seznam) {
  const zaznamy = aresZaznamy_(seznam), vysledek = {};
  Object.keys(zaznamy).forEach(ico => { vysledek[ico] = zaznamy[ico].neni ? 'nejasne' : zaznamy[ico].dph; });   // IČO v registru není – nejspíš špatně přečtené
  return vysledek;
}

/**
 * Záznamy z ARES: { IČO: { neni: true } | { nazev, adresy, zanik, dph, dic, dicSk } }. IČO, u kterého ARES neodpověděl, ve výsledku chybí.
 * jenCache = true: nic se nestahuje, jen co se zjistilo v posledních 6 hodinách.
 */
function aresZaznamy_(seznam, jenCache) {
  const cache = CacheService.getScriptCache(), vysledek = {};
  const ica = seznam.map(icoZTextu_).filter((x, i, a) => x && icoPlatne_(x) && a.indexOf(x) === i);
  const chybi = ica.filter(ico => { const c = cache.get('ares_' + ico); if (c) vysledek[ico] = JSON.parse(c); return !c; });
  for (let i = 0; i < chybi.length && !jenCache; i += 20) {
    const davka = chybi.slice(i, i + 20);
    let odpovedi;
    try {
      odpovedi = UrlFetchApp.fetchAll(davka.map(ico => ({ url: 'https://ares.gov.cz/ekonomicke-subjekty-v-be/rest/ekonomicke-subjekty/' + ico,
        muteHttpExceptions: true, headers: { Accept: 'application/json' } })));
    } catch (e) { break; }   // ARES nejde kontaktovat
    odpovedi.forEach((o, k) => {
      let z = null;
      try { z = zaznamZAres_(o.getResponseCode(), JSON.parse(o.getContentText())); } catch (e) { /* nečitelná odpověď */ }
      if (z) { vysledek[davka[k]] = z; cache.put('ares_' + davka[k], JSON.stringify(z), 21600); }
    });
  }
  return vysledek;
}

/** Odpověď ARES → záznam, nebo null. 404 platí jen s výslovným NENALEZENO (ne když ARES změní adresu služby). */
function zaznamZAres_(kod, j) {
  if (kod === 404) return /NENALEZEN/.test(String(j.kod) + ' ' + String(j.subKod)) ? { neni: true } : null;
  if (kod !== 200 || !j.ico) return null;
  const s = j.sidlo || {}, d = j.adresaDorucovaci || {};
  const sidlo = s.textovaAdresa || [[s.nazevUlice || s.nazevCastiObce || s.nazevObce, [s.cisloDomovni, s.cisloOrientacni].filter(Boolean).join('/')].filter(Boolean).join(' '),
    [s.psc, s.nazevObce].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  return { nazev: String(j.obchodniJmeno || '').trim(), zanik: String(j.datumZaniku || '').slice(0, 10), dph: stavDphZAres_(j),
    adresy: [sidlo, [d.radekAdresy1, d.radekAdresy2, d.radekAdresy3].filter(Boolean).join(', ')].map(x => String(x || '').trim()).filter(Boolean),
    dic: cisloDic_(j.dic), dicSk: cisloDic_(j.dicSkDph) };
}

/** Zaniklá registrace nebo členství ve skupině DPH = nejasné (v době dokladu mohl být plátce). */
function stavDphZAres_(j) {
  const stav = String((j.seznamRegistraci || {}).stavZdrojeDph || '');
  if (stav === 'AKTIVNI') return 'platce';
  return stav === 'NEEXISTUJICI' && !j.dic && !j.dicSkDph ? 'neplatce' : 'nejasne';
}

/** Řádek dokladu od neplátce: žádná PDP ani sazby, celá částka je bez DPH. */
function srovnejNeplatce_(r) {
  [DK.PDP, DK.ZAKLAD21, DK.DPH21, DK.ZAKLAD12, DK.DPH12].forEach(c => { r[c - 1] = ''; });
  r[DK.ZAKLAD0 - 1] = typeof r[DK.CASTKA - 1] === 'number' ? r[DK.CASTKA - 1] : '';
}

/** Rozpis DPH je úplný a sedí na částku → částky jsou ověřené a součet položek (např. ceny před slevou) už nic neříká. */
function rozpisSedi_(o, castka) {
  return typeof castka === 'number' && !o.jina && [o.z21, o.z12, o.z0].some(x => typeof x === 'number') && !kontrolaRozpisuDph_(o, castka).problem;
}

/** Znovu zkontroluje rozpis DPH uloženého dokladu (po opravě částky, po změně pravidel) a upraví jeho upozornění. */
function prekontrolujDphRadku_(r) {
  if (r[DK.NEPLATCE - 1]) {   // neplátce: DPH se nekontroluje
    const text = String(r[DK.UPOZORNENI - 1] || '');
    if (!/^Vyřešeno: /.test(text)) r[DK.UPOZORNENI - 1] = text.split('; ').filter(t => t && !RE_UPOZORNENI_DPH.test(t) && !RE_JEN_PLATCE.test(t)).join('; ');
    return;
  }
  if (r[DK.PDP - 1] || /Sazba DPH .* – ověřit/.test(String(r[DK.UPOZORNENI - 1] || ''))) return;
  const o = { z21: r[DK.ZAKLAD21 - 1], d21: r[DK.DPH21 - 1], z12: r[DK.ZAKLAD12 - 1], d12: r[DK.DPH12 - 1], z0: r[DK.ZAKLAD0 - 1] };
  const k = kontrolaRozpisuDph_(o, r[DK.CASTKA - 1], r[DK.MENA - 1]);
  r[DK.DPH21 - 1] = o.d21; r[DK.DPH12 - 1] = o.d12;
  const puvodni = String(r[DK.UPOZORNENI - 1] || '');
  if (/^Vyřešeno: /.test(puvodni)) return;
  const texty = puvodni.split('; ').filter(t => t && !RE_UPOZORNENI_DPH.test(t) && !(/^Součet položek /.test(t) && rozpisSedi_(o, r[DK.CASTKA - 1]))).concat(k.texty);
  r[DK.UPOZORNENI - 1] = texty.join('; ');
}

/** Součet základů daně z řádku / rozpisu, nebo null, když rozpis není. */
function soucetZakladu_(hodnoty) {
  const c = hodnoty.filter(x => typeof x === 'number');
  return c.length ? c.reduce((a, b) => a + b, 0) : null;
}

/** Součet položek sedí: na částku, nebo (ceny položek bez DPH) na základ daně / částku bez DPH 21 či 12 %. Tolerance 1 Kč. */
function polozkySedi_(soucet, castka, zaklad) {
  const bezDph = typeof zaklad === 'number' ? [zaklad] : [castka / 1.21, castka / 1.12];
  return [castka].concat(bezDph).some(c => Math.abs(soucet - c) <= 1.005);
}

/** Účet dodavatele: český tvar [předčíslí-]číslo/kód banky, jinak IBAN (pro QR platbu). */
// ============================================================================
// OVĚŘENÍ DODAVATELE V REGISTRECH (ARES + registr plátců DPH Finanční správy)
//   1. IČO v ARES existuje a subjekt nezanikl (zaniklý z ARES zmizí, vypadá stejně jako neexistující).   2. Název a sídlo souhlasí s ARES (jen faktury a smlouvy, ne účtenky a předpisy).
//   3. Kdo účtuje DPH nebo přenáší daňovou povinnost, je plátce.   4. Nespolehlivý plátce, zveřejněný účet.
// Jen oranžová upozornění, schválení neblokují. Když registr neodpoví, doklad dostane poznámku „Info: … zkusí se znovu“ a ověří se při dalším běhu.
// ============================================================================
const RE_DODAVATEL = /^(IČO dodavatele \d+ v registru ARES není|Dodavatel podle ARES |(Název|Sídlo) dodavatele „|Dodavatel účtuje DPH|Dodavatel přenáší daň|NESPOLEHLIVÝ PLÁTCE|Účet dodavatele \S+ není zveřejněný|Info: )/;
/** Nálezy, kvůli kterým LUX může ručit za DPH nebo přijít o odpočet: doplní se i ke schválenému nebo vyřešenému dokladu. */
const RE_DODAVATEL_VAZNE = /^(Dodavatel účtuje DPH|Dodavatel přenáší daň|NESPOLEHLIVÝ PLÁTCE|Účet dodavatele |Info: dodavatel zatím)/;
const RUCENI_UCET_OD = 540000;   // § 109 odst. 2 písm. c) zákona o DPH: dvojnásobek limitu pro platby v hotovosti (270 000 Kč)

// Dosavadní adresa služby a adresa uvedená v jejím popisu (WSDL) po přesunu na portál MOJE daně
const ADRESY_REGISTRU_DPH = ['https://adisrws.mfcr.cz/adistc/axis2/services/rozhraniCRPDPH.rozhraniCRPDPHSOAP', 'https://mojedane.gov.cz/dpr/axis2/services/rozhraniCRPDPH.rozhraniCRPDPHSOAP'];

/** 'CZ 123' → '123' (registr plátců DPH se ptá na DIČ bez CZ); cizí nebo nečitelné DIČ → ''. */
function cisloDic_(t) {
  const m = /^(?:CZ)?(\d{8,10})$/.exec(String(t || '').replace(/\s/g, '').toUpperCase());
  return m ? m[1] : '';
}

/** Zahraniční dodavatel: české registry ho neznají (slovenské IČO vypadá stejně jako české). */
function zahranicni_(r) {
  const dic = String(r[DK.DIC - 1] || '').replace(/\s/g, '').toUpperCase(), ucet = String(r[DK.UCET - 1] || '');
  if (/^CZ/.test(dic)) return false;
  return /^[A-Z]{2}[0-9A-Z]/.test(dic) || /^(?!CZ)[A-Z]{2}\d{2}/.test(ucet) || /slovensk|slovakia|polsk|poland|deutschland|nemeck|germany|osterreich|rakousk|austria/.test(bezDiakritiky_(r[DK.DOD_ADRESA - 1]));
}

/**
 * Registr plátců DPH (webová služba Finanční správy, nejvýš 100 DIČ na dotaz):
 * { DIČ bez CZ: { stav: 'ANO' (nespolehlivý) | 'NE' | 'NENALEZEN', od, ucty } }. Bez odpovědi DIČ ve výsledku chybí.
 */
function platciDph_(seznam, jenCache) {
  const cache = CacheService.getScriptCache(), vysledek = {};
  const chybi = seznam.filter((x, i, a) => x && a.indexOf(x) === i).filter(d => { const c = cache.get('platce_' + d); if (c) vysledek[d] = JSON.parse(c); return !c; });
  for (let i = 0; i < chybi.length && !jenCache; i += 100) {
    let odpoved = {};
    for (const adresa of ADRESY_REGISTRU_DPH) try {
      const r = UrlFetchApp.fetch(adresa, {
        method: 'post', contentType: 'text/xml; charset=utf-8', muteHttpExceptions: true,
        headers: { SOAPAction: 'http://adis.mfcr.cz/rozhraniCRPDPH/getStatusNespolehlivyPlatce' },
        payload: '<?xml version="1.0" encoding="UTF-8"?><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:roz="http://adis.mfcr.cz/rozhraniCRPDPH/">' +
          '<soapenv:Body><roz:StatusNespolehlivyPlatceRequest>' + chybi.slice(i, i + 100).map(d => '<roz:dic>' + d + '</roz:dic>').join('') +
          '</roz:StatusNespolehlivyPlatceRequest></soapenv:Body></soapenv:Envelope>' });
      if (r.getResponseCode() === 200) odpoved = platciZXml_(r.getContentText('UTF-8'));
      if (Object.keys(odpoved).length) break;
    } catch (e) { /* registr nejde kontaktovat, zkusí se další adresa */ }
    Object.keys(odpoved).forEach(d => {
      vysledek[d] = odpoved[d];
      try { cache.put('platce_' + d, JSON.stringify(odpoved[d]), 21600); } catch (e) { /* příliš mnoho účtů na mezipaměť */ }
    });
  }
  return vysledek;
}

/** XML odpověď registru plátců DPH → záznamy. Jiný stav služby než 0 (údržba, výpadek) = žádná odpověď. */
function platciZXml_(xml) {
  const atr = (t, k) => { const m = new RegExp('\\b' + k + '\\s*=\\s*["\']([^"\']*)["\']').exec(t || ''); return m ? m[1].trim() : ''; };
  const sluzba = /<(?:[\w-]+:)?status\s([^>]*)>/.exec(xml), vysledek = {};
  if (!sluzba || atr(sluzba[1], 'statusCode') !== '0') return vysledek;
  const dnes = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
  const re = /<(?:[\w-]+:)?statusPlatceDPH\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:[\w-]+:)?statusPlatceDPH>)/g;
  let m;
  while ((m = re.exec(xml))) {
    const dic = cisloDic_(atr(m[1], 'dic')), stav = atr(m[1], 'nespolehlivyPlatce').toUpperCase();
    if (!dic || ['ANO', 'NE', 'NENALEZEN'].indexOf(stav) < 0) continue;
    const ucty = [], reU = /<(?:[\w-]+:)?ucet\b([^>]*)>([\s\S]*?)<\/(?:[\w-]+:)?ucet>/g;
    let u;
    while ((u = reU.exec(m[2] || ''))) {
      const konec = atr(u[1], 'datumZverejneniUkonceni').slice(0, 10);
      if (konec && konec < dnes) continue;
      const c = /<(?:[\w-]+:)?(?:ne)?standardniUcet\b([^>]*)>/.exec(u[2]);
      if (!c) continue;
      const banka = atr(c[1], 'kodBanky'), pred = atr(c[1], 'predcisli');
      ucty.push(klicUctu_((pred ? pred + '-' : '') + atr(c[1], 'cislo') + (banka ? '/' + banka : '')));
    }
    vysledek[dic] = { stav, od: atr(m[1], 'datumZverejneniNespolehlivosti').slice(0, 10), ucty };
  }
  return vysledek;
}

/** Jednotný tvar účtu pro porovnání: bez úvodních nul, český IBAN převedený na předčíslí-číslo/banka. */
function klicUctu_(ucet) {
  const u = String(ucet || '').replace(/\s/g, '').toUpperCase(), nuly = t => String(t || '').replace(/^0+/, '');
  const i = /^CZ\d{2}(\d{4})(\d{6})(\d{10})$/.exec(u), m = i ? [0, i[2], i[3], i[1]] : /^(?:(\d{1,6})-)?(\d{1,10})\/(\d{4})$/.exec(u);
  return m ? (nuly(m[1]) ? nuly(m[1]) + '-' : '') + nuly(m[2]) + '/' + m[3] : u;
}

/** Je na uloženém dokladu vyčíslená DPH? */
function maDphRadek_(r) {
  return maDph_([{ sazba: 21, zaklad: r[DK.ZAKLAD21 - 1], dan: r[DK.DPH21 - 1] }, { sazba: 12, zaklad: r[DK.ZAKLAD12 - 1], dan: r[DK.DPH12 - 1] }, { sazba: 0, zaklad: r[DK.ZAKLAD0 - 1] }], r[DK.CASTKA - 1]);
}

/** DIČ, pod kterými se dodavatel hledá v registru plátců: podle ARES, skupina DPH, z dokladu, podle IČO. */
function dicDodavatele_(r, ares) {
  const a = ares || {}, ico = icoZTextu_(r[DK.ICO - 1]);
  return [a.dic, a.dicSk, cisloDic_(r[DK.DIC - 1]), icoPlatne_(ico) ? ico : ''].filter((x, i, p) => x && p.indexOf(x) === i);
}

/** Porovná doklad s registry. Vrací { texty, hotovo }; hotovo = false, když některý registr neodpověděl. */
function posudDodavatele_(r, aresVse, platci) {
  if (zahranicni_(r)) return { texty: [], hotovo: true };
  const texty = [], ico = icoZTextu_(r[DK.ICO - 1]), druh = klicDruhu_(r[DK.DRUH - 1]);
  const jeIco = icoPlatne_(ico), ares = jeIco ? aresVse[ico] : null;
  const cisty = (t, n) => String(t || '').replace(/;/g, ',').replace(/\s+/g, ' ').trim().slice(0, n);   // „; “ odděluje upozornění
  const datum = t => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(t); return m ? Number(m[3]) + '. ' + Number(m[2]) + '. ' + m[1] : ''; };
  let hotovo = !jeIco || !!ares;
  if (ares && ares.neni) texty.push('IČO dodavatele ' + ico + ' v registru ARES není – dodavatel zanikl, nebo je IČO špatně přečtené');
  else if (ares) {
    if (ares.zanik && ares.zanik <= Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd')) texty.push('Dodavatel podle ARES zanikl ' + datum(ares.zanik));
    if (druh === 'faktura' || druh === 'jine') {   // na účtence bývá obchodní značka a adresa prodejny, na předpisu pobočka úřadu
      const jmeno = cisty(r[DK.DODAVATEL - 1], 80), bezTitulu = t => bezDiakritiky_(t).replace(/\b(ing|mgr|bc|arch|judr|mudr|phdr|rndr|dis|phd|mba)\b/g, ' ');
      if (jmeno && ares.nazev && !podobnyNazev_(bezTitulu(jmeno), bezTitulu(ares.nazev))) texty.push('Název dodavatele „' + jmeno + '“ nesedí s ARES („' + cisty(ares.nazev, 100) + '“)');
      const adresa = cisty(r[DK.DOD_ADRESA - 1], 100);
      if (adresa && ares.adresy.length && !ares.adresy.some(a => podobnaAdresa_(adresa, a))) texty.push('Sídlo dodavatele „' + adresa + '“ nesedí s ARES („' + cisty(ares.adresy[0], 100) + '“)');
    }
  }
  // Registr plátců DPH (neplátce podle dokladu nebo ARES se v něm nehledá)
  const pdp = !!r[DK.PDP - 1], dph = maDphRadek_(r);
  if (!r[DK.NEPLATCE - 1]) {
    const dic = dicDodavatele_(r, ares), zaznamy = dic.map(d => platci[d]), platce = zaznamy.find(x => x && x.stav !== 'NENALEZEN');
    const uplne = zaznamy.every(Boolean);
    const castka = typeof r[DK.CASTKA - 1] === 'number' ? r[DK.CASTKA - 1] : 0;
    if (platce) {
      if (platce.stav === 'ANO') texty.push('NESPOLEHLIVÝ PLÁTCE DPH' + (platce.od ? ' (od ' + datum(platce.od) + ')' : '') + (dph ? ' – při zaplacení ručíte za jeho DPH' : ''));
      const ucet = String(r[DK.UCET - 1] || '');
      if (ucet && !naMiste_(druh) && !kontrolaUctu_(ucet).chyba) {
        const ruceni = dph && castka > RUCENI_UCET_OD ? ' – u platby nad 540 000 Kč ručíte za jeho DPH' : '';
        if (platce.ucty.indexOf(klicUctu_(ucet)) < 0 && (platce.ucty.length || ruceni)) texty.push('Účet dodavatele ' + ucet + ' není zveřejněný v registru plátců DPH' + ruceni);
        else if (!platce.ucty.length) texty.push('Info: dodavatel nemá v registru plátců DPH zveřejněný žádný účet');
      }
    } else if (!uplne) {
      hotovo = false;
      if ((dph || pdp) && ares && ares.dph === 'neplatce') texty.push((dph ? 'Dodavatel účtuje DPH' : 'Dodavatel přenáší daň') + ', ale podle ARES není plátce DPH');
    } else if (dic.length && (dph || pdp) && hotovo) {
      if (ares && ares.dph === 'platce') texty.push('Info: spolehlivost plátce DPH se nepodařilo ověřit (DIČ v registru nenalezeno)');
      else texty.push((dph ? 'Dodavatel účtuje DPH' : 'Dodavatel přenáší daň') + ', ale v registru plátců DPH není');
    }
  }
  if (!hotovo) texty.push('Info: dodavatel zatím není ověřený, registr neodpovídá, zkusí se znovu');
  return { texty, hotovo };
}

/** Zapíše nálezy do řádku dokladu. Schválený nebo vyřešený doklad dostane jen vážné nálezy (DPH, účet). */
function zapisOvereni_(r, v) {
  const puvodni = String(r[DK.UPOZORNENI - 1] || ''), vyreseno = /^Vyřešeno: /.test(puvodni);
  const jenVazne = vyreseno || r[DK.KONTROLA - 1] === 'Zkontrolováno';
  const nove = jenVazne ? v.texty.filter(t => RE_DODAVATEL_VAZNE.test(t)) : v.texty;
  r[DK.OVERENI - 1] = v.hotovo ? 'ověřeno ' + Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'd. M. yyyy') : '';
  if (vyreseno && (!v.hotovo || !nove.length)) return;
  const stare = vyreseno ? [] : puvodni.split('; ').filter(Boolean), zbyle = stare.filter(t => !RE_DODAVATEL.test(t));
  const text = zbyle.concat(nove).join('; ');
  if (text === puvodni) return;
  r[DK.UPOZORNENI - 1] = text;
  const vystraha = t => !RE_JEN_POZNAMKA.test(t);
  if (nove.some(vystraha)) r[DK.ZAVAZNOST - 1] = Math.max(Number(r[DK.ZAVAZNOST - 1]) || 0, 1);
  else if (stare.filter(vystraha).length > zbyle.filter(vystraha).length) prepocitejUpozorneni_(r, {});   // výstraha pominula
}

/** Ověří dodavatele u dokladů, které to ještě nemají (nové, starší nezaúčtované a ty, u kterých registr neodpověděl). Nejvýš 60 najednou. */
function overDodavatele_(ss) {
  const dk = pripravListDoklady_(ss);
  if (dk.getLastRow() < 2) return;
  const nacti = () => dk.getRange(2, 1, dk.getLastRow() - 1, DK_HLAVICKA.length).getValues();
  const ceka = r => r[DK.DOKLAD - 1] && String(r[DK.STAV - 1]) === 'Hotovo' && !r[DK.OVERENI - 1] && !r[DK.ZAUCTOVANO - 1] && !r[DK.DAVKA - 1] && r[DK.KONTROLA - 1] !== 'Vráceno';
  const radky = nacti().filter(ceka).slice(-60);
  if (!radky.length) return;
  const ares = aresZaznamy_(radky.filter(r => !zahranicni_(r)).map(r => r[DK.ICO - 1]));
  const platci = platciDph_([].concat(...radky.filter(r => !zahranicni_(r) && !r[DK.NEPLATCE - 1]).map(r => dicDodavatele_(r, ares[icoZTextu_(r[DK.ICO - 1])]))));
  const cisla = new Set(radky.map(r => String(r[DK.DOKLAD - 1])));
  // Zápis až po stažení a z čerstvých hodnot, aby se nepřepsala úprava účetní
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20 * 1000)) return;   // zkusí se při dalším běhu
  try {
    nacti().forEach((r, i) => {
      if (!ceka(r) || !cisla.has(String(r[DK.DOKLAD - 1]))) return;
      const pred = r.slice();
      zapisOvereni_(r, posudDodavatele_(r, ares, platci));
      [DK.UPOZORNENI, DK.ZAVAZNOST, DK.OVERENI].forEach(c => { if (r[c - 1] !== pred[c - 1]) dk.getRange(i + 2, c).setValue(r[c - 1]); });
    });
    SpreadsheetApp.flush();
  } finally { lock.releaseLock(); }
}

/** Po opravě údajů: znovu porovnat s tím, co se z registrů ví (bez stahování, jen u opraveného IČO se registrů zeptá hned); když to nestačí, doplní se při dalším běhu. */
function preverDodavatele_(r, stahnout) {
  const cizi = zahranicni_(r), ares = cizi ? {} : aresZaznamy_([r[DK.ICO - 1]], !stahnout);
  const v = posudDodavatele_(r, ares, platciDph_(dicDodavatele_(r, ares[icoZTextu_(r[DK.ICO - 1])]), !stahnout || cizi || !!r[DK.NEPLATCE - 1]));
  if (!v.hotovo && !stahnout) v.texty = v.texty.filter(t => !/^Info: dodavatel zatím/.test(t));   // registr nevypadl, jen se ho ještě nikdo neptal
  zapisOvereni_(r, v);
}

/** Kontrola účtu: české číslo modulo 11 (předčíslí i číslo), kód banky podle číselníku ČNB, IBAN modulo 97.
 *  Vrací { chyba } (účet je určitě špatně), nebo { varovani } (neznámý kód banky), nebo {}. */
const KODY_BANK_ = '0100 0300 0600 0710 0800 2010 2060 2070 2100 2200 2220 2250 2260 2275 2600 2700 3030 3050 3060 3500 4000 4300 5500 5800 6000 6100 6200 6210 6300 6363 6700 6800 7910 7950 7960 7970 7990 8030 8040 8060 8090 8150 8190 8198 8199 8200 8220 8250 8255 8265 8270 8280 8293 8299 8500'.split(' ');
function kontrolaUctu_(ucet) {
  const u = String(ucet || '').replace(/\s/g, '').toUpperCase();
  if (!u) return {};
  const m = /^(?:(\d{1,6})-)?(\d{2,10})\/(\d{4})$/.exec(u);
  const mod11 = (t, vahy) => t.padStart(vahy.length, '0').split('').reduce((s, c, i) => s + Number(c) * vahy[i], 0) % 11 === 0;
  if (m) {
    if (m[1] && !mod11(m[1], [10, 5, 8, 4, 2, 1])) return { chyba: 'Předčíslí účtu ' + m[1] + ' nemá platný kontrolní součet – překlep?' };
    if (!mod11(m[2], [6, 3, 7, 9, 10, 5, 8, 4, 2, 1])) return { chyba: 'Číslo účtu ' + m[2] + ' nemá platný kontrolní součet – překlep?' };
    if (KODY_BANK_.indexOf(m[3]) < 0) return { varovani: 'Kód banky ' + m[3] + ' není v číselníku ČNB – ověřte.' };
    return {};
  }
  if (/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(u)) {
    const n = (u.slice(4) + u.slice(0, 4)).replace(/[A-Z]/g, c => String(c.charCodeAt(0) - 55));
    let z = 0; for (let i = 0; i < n.length; i += 7) z = Number(String(z) + n.slice(i, i + 7)) % 97;
    return z === 1 ? {} : { chyba: 'IBAN ' + u + ' nemá platný kontrolní součet – překlep?' };
  }
  return { chyba: 'Účet zadejte jako 123456789/0800, 19-123456789/0710 nebo IBAN.' };
}
function ucetDodavatele_(ucet, iban) {
  const u = String(ucet || '').replace(/\s/g, '');
  const m = /^(?:(\d{1,6})-)?(\d{2,10})\/(\d{4})$/.exec(u);
  if (m) return (m[1] && Number(m[1]) ? m[1] + '-' : '') + m[2] + '/' + m[3];
  const i = String(iban || ucet || '').replace(/\s/g, '').toUpperCase();
  return /^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(i) ? i : '';
}

// ============================================================================
// GEMINI
// ============================================================================
const AI_POKYN = [
  'Jsi asistent účetní organizace, která vede účetnictví české firmy (plátce DPH). Soubor obsahuje jeden účetní doklad (může mít víc stránek).',
  'Vytěž z něj údaje. Nic si nevymýšlej: co na dokladu není nebo nejde přečíst, vrať jako prázdný text nebo null.',
  'castka je vždy celková částka vč. DPH. Čísla piš jako čísla s desetinnou tečkou.',
  'dph = rozpis DPH přesně podle dokladu: pro každou sazbu jeden řádek {sazba (21, 12 nebo 0), zaklad = základ daně, dan = výše DPH}.',
  'U sazby 21 a 12 uveď vždy zaklad i dan, když jsou na dokladu (dan bývá ve sloupci DPH vedle základu). zaklad je bez DPH, dan je jen daň. Řádek Zaokrouhlení do dph nepatří.',
  'Plnění osvobozené nebo bez DPH = sazba 0, dan 0. Když doklad rozpis DPH neuvádí (neplátce, paragon bez rozpisu), vrať prázdné pole. Nic nedopočítávej.',
  'pdp = true, když je doklad v režimu přenesené daňové povinnosti (tuzemský reverse charge, § 92a–92e zákona o DPH, typicky stavební a montážní práce):',
  'na dokladu je např. „daň odvede zákazník“, „přenesená daňová povinnost“, „režim přenesení daňové povinnosti“, „§ 92e“, „reverse charge“ a DPH na něm není vyčíslena.',
  'U PDP: castka = částka k úhradě (bez DPH), dph = prázdné pole, pdp_sazba = sazba DPH, kterou má odběratel přiznat, jen když je na dokladu uvedená (21 nebo 12), jinak null.',
  'neplatce = true, jen když je na dokladu napsáno, že DODAVATEL není plátce DPH (např. „Neplátce DPH“, „Nejsem plátce DPH“, „Nejsme plátci DPH“, „Dodavatel není plátcem DPH“), jinak false. Neodvozuj to jen z toho, že DPH chybí.',
  'ucet = číslo bankovního účtu dodavatele pro úhradu v českém tvaru (např. 19-2000145399/0800 nebo 2000145399/0800), iban = IBAN, jen když jsou uvedené.',
  'druh: "hotovost" = paragon, účtenka nebo pokladní doklad zaplacený na místě HOTOVĚ;',
  '"karta" = paragon, účtenka nebo doklad zaplacený PLATEBNÍ KARTOU (na dokladu je např. „platba kartou“, „karta“, VISA, Mastercard, Maestro, maskované číslo karty ****1234, výpis z terminálu, Apple/Google Pay, online platba kartou);',
  'když z paragonu nejde poznat, jak se platilo, zvol "hotovost";',
  'Výběr hotovosti z bankomatu (ATM, „výběr hotovosti“, „cash withdrawal“, potvrzení z bankomatu) je VŽDY "hotovost" s uhrada hotove a vyber_hotovosti = true, i když se vybíralo kartou; jinak vyber_hotovosti = false.',
  '"faktura" = faktura nebo zálohová faktura k úhradě převodem; "predpis" = platební předpis, výzva k platbě, rozpis záloh, platební kalendář;',
  '"jine" = cokoli jiného (dobropis, výpis, potvrzení, smlouva bez platby).',
  'datum = datum vystavení / uskutečnění plnění, splatnost = datum splatnosti, obojí ve formátu RRRR-MM-DD.',
  'Datum ber jen z údaje, který je jako datum označený (Datum, Datum vystavení, Vystaveno, D.Z.P., DUZP, Datum prodeje) nebo stojí u času nákupu.',
  'NIKDY ho nečti z čísla dokladu, účtenky, pokladny, transakce ani jiného kódu: např. „Doklad: 26.12.02/01 02/00000031“ je číslo dokladu, ne datum.',
  'Na paragonu čerpací stanice bývá skutečné datum u D.Z.P. nebo u času. Když se nabízí víc dat, platí datum prodeje / D.Z.P. Doklad nemůže mít datum v budoucnu.',
  'dodavatel = název prodejce / vystavitele, ico = jeho IČO (8 číslic), cislo = číslo dokladu, vs = variabilní symbol.',
  'dodavatel_adresa = sídlo dodavatele, jak je na dokladu; dodavatel_dic = DIČ dodavatele (např. CZ12345678), jen když je uvedené.',
  'odberatel = název odběratele (kupující, objednatel, pro koho je doklad vystavený, u smlouvy druhá smluvní strana), odberatel_ico = jeho IČO,',
  'odberatel_adresa = jeho sídlo, jak je na dokladu. Když odběratel na dokladu není, nech prázdné. Nezaměňuj dodavatele a odběratele.',
  'Příjemka odpadu / doklad o převzetí odpadu / vážní lístek (sběrný dvůr, skládka, recyklace) má role obráceně: „Odběratel odpadu“ (kdo odpad převzal a peníze inkasuje) je dodavatel služby,',
  'tedy patří do dodavatel, ico, dodavatel_adresa a dodavatel_dic; „Dodavatel“ / „Původce odpadu“ (kdo odpad přivezl a platí) patří do odberatel. U takového dokladu prijemka_odpadu = true, jinak false.',
  'duzp = datum uskutečnění zdanitelného plnění (DUZP), jen když je uvedené, RRRR-MM-DD. dph_uvedeno = true, když doklad uvádí sazbu a výši DPH.',
  'smlouva = true, když je dokument smlouva, dodatek ke smlouvě nebo objednávka potvrzená oběma stranami.',
  'podpis = jen u smlouvy: ano = podepsaná oběma stranami (i elektronicky), ne = chybí podpis některé strany; u ostatních neuvedeno.',
  'popis = stručně česky, co bylo koupeno (max 10 slov). castka = celková částka k úhradě vč. DPH. mena = ISO kód měny (Kč = CZK, € = EUR).',
  'Když je na dokladu řádek Zaokrouhlení, castka = částka po zaokrouhlení (skutečně zaplacená, např. 853,05 a zaokrouhlení −0,05 → 853).',
  'uhrada: hotove / kartou / prevodem / neuvedeno.',
  'polozky = jednotlivé řádky dokladu (nejvýš 40); cena = cena řádku celkem vč. DPH a po slevě (slevu z řádku odečti, neuváděj ji jako samostatnou položku).',
  'citelnost: dobra = vše jasně čitelné; zhorsena = některé údaje se čtou špatně; spatna = hlavní údaje (částka, datum, dodavatel) nejdou spolehlivě přečíst.',
  'jistota = 0–100, jak moc si jsi jistý správností castka, datum a druh.',
  'problem = krátce česky, co je na dokladu nejasné nebo podezřelé (jinak prázdné).',
  'pocet_dokladu = kolik SAMOSTATNÝCH dokladů je v souboru (např. dvě účtenky vedle sebe na jedné fotce = 2; víc stránek téže faktury = 1).',
  'Když je dokladů víc, vytěž jen ten největší / nejčitelnější a do problem napiš, že je na fotce víc dokladů.',
  'stranky = pro každou stránku souboru v pořadí: horni_okraj = kde je horní okraj textu dokladu na stránce, jak je teď uložená',
  '(nahore = je správně, vpravo = text je otočený o 90° doprava, dole = vzhůru nohama, vlevo = otočený o 90° doleva);',
  'prvni_radek = [y, x] střed PRVNÍHO řádku textu dokladu (hlavička, název prodejce) a posledni_radek = [y, x] střed POSLEDNÍHO řádku textu (patička),',
  'slovo_od = [y, x] střed prvního slova a slovo_do = [y, x] střed posledního slova téhož dlouhého řádku. Vše 0–1000 podle toho, kde to na stránce skutečně leží,',
  'i když je text vzhůru nohama (pak je první řádek dole, tedy y prvního řádku je větší než y posledního).',
  'ramecek = [ymin, xmin, ymax, xmax] v rozsahu 0–1000 = ohraničení samotného papíru dokladu na stránce, jak je teď uložená (bez stolu a pozadí).',
].join('\n');

const AI_SCHEMA = {
  type: 'OBJECT',
  properties: {
    druh: { type: 'STRING', enum: ['hotovost', 'karta', 'faktura', 'predpis', 'jine'] },
    datum: { type: 'STRING' }, splatnost: { type: 'STRING' }, dodavatel: { type: 'STRING' }, ico: { type: 'STRING' },
    dodavatel_adresa: { type: 'STRING' }, dodavatel_dic: { type: 'STRING' },
    odberatel: { type: 'STRING' }, odberatel_ico: { type: 'STRING' }, odberatel_adresa: { type: 'STRING' },
    duzp: { type: 'STRING' }, dph_uvedeno: { type: 'BOOLEAN' }, smlouva: { type: 'BOOLEAN' }, vyber_hotovosti: { type: 'BOOLEAN' }, prijemka_odpadu: { type: 'BOOLEAN' },
    podpis: { type: 'STRING', enum: ['ano', 'ne', 'neuvedeno'] },
    cislo: { type: 'STRING' }, vs: { type: 'STRING' }, popis: { type: 'STRING' },
    dph: { type: 'ARRAY', items: { type: 'OBJECT', properties: {
      sazba: { type: 'NUMBER' }, zaklad: { type: 'NUMBER', nullable: true }, dan: { type: 'NUMBER', nullable: true } }, required: ['sazba', 'zaklad', 'dan'] } },
    ucet: { type: 'STRING' }, iban: { type: 'STRING' },
    neplatce: { type: 'BOOLEAN' }, pdp: { type: 'BOOLEAN' }, pdp_sazba: { type: 'NUMBER', nullable: true },
    castka: { type: 'NUMBER', nullable: true }, mena: { type: 'STRING' },
    uhrada: { type: 'STRING', enum: ['hotove', 'kartou', 'prevodem', 'neuvedeno'] },
    polozky: { type: 'ARRAY', items: { type: 'OBJECT', properties: {
      popis: { type: 'STRING' }, mnozstvi: { type: 'NUMBER', nullable: true }, cena: { type: 'NUMBER', nullable: true } }, required: ['popis'] } },
    citelnost: { type: 'STRING', enum: ['dobra', 'zhorsena', 'spatna'] },
    jistota: { type: 'INTEGER' },
    problem: { type: 'STRING' },
    pocet_dokladu: { type: 'INTEGER' },
    stranky: { type: 'ARRAY', items: { type: 'OBJECT', properties: {
      horni_okraj: { type: 'STRING', enum: ['nahore', 'vpravo', 'dole', 'vlevo'] },
      ramecek: { type: 'ARRAY', items: { type: 'INTEGER' } },
      prvni_radek: { type: 'ARRAY', items: { type: 'INTEGER' } }, posledni_radek: { type: 'ARRAY', items: { type: 'INTEGER' } },
      slovo_od: { type: 'ARRAY', items: { type: 'INTEGER' } }, slovo_do: { type: 'ARRAY', items: { type: 'INTEGER' } } },
      required: ['ramecek', 'prvni_radek', 'posledni_radek', 'slovo_od', 'slovo_do', 'horni_okraj'],
      propertyOrdering: ['ramecek', 'prvni_radek', 'posledni_radek', 'slovo_od', 'slovo_do', 'horni_okraj'] } },
  },
  required: ['druh', 'datum', 'dodavatel', 'castka', 'citelnost', 'jistota', 'stranky'],
  propertyOrdering: ['vyber_hotovosti', 'prijemka_odpadu', 'druh', 'smlouva', 'datum', 'splatnost', 'duzp', 'dodavatel', 'ico', 'dodavatel_adresa', 'dodavatel_dic',
    'odberatel', 'odberatel_ico', 'odberatel_adresa', 'cislo', 'vs', 'popis', 'castka', 'mena', 'uhrada', 'dph_uvedeno', 'neplatce', 'dph', 'pdp', 'pdp_sazba', 'ucet', 'iban', 'podpis',
    'polozky', 'citelnost', 'jistota', 'problem', 'pocet_dokladu', 'stranky'],
};

function aktualniModel_() {
  const m = prop_('GEMINI_MODEL', true);
  return m && /lite/.test(m) ? m : AI_MODEL_VYCHOZI;   // starší uložený „Flash“ má jen 20 dotazů denně
}

function rozpoznejDoklad_(vstup, klic, znovu) {
  const model = aktualniModel_();
  const generace = /gemini-2\./.test(model)
    ? { thinkingConfig: { thinkingBudget: 0 } } : {};   // novější modely si přemýšlení řídí samy
  const telo = {
    contents: [{ parts: [
      { inline_data: { mime_type: vstup.typ, data: Utilities.base64Encode(vstup.bajty) } },
      { text: AI_POKYN },
    ] }],
    generationConfig: Object.assign({ temperature: 0, responseMimeType: 'application/json', responseSchema: AI_SCHEMA }, generace),
  };
  const r = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent', {
    method: 'post', contentType: 'application/json', payload: JSON.stringify(telo),
    headers: { 'x-goog-api-key': klic }, muteHttpExceptions: true,
  });
  const kod = r.getResponseCode();
  const text = r.getContentText();
  if (kod === 429 && !znovu && /per ?day|PerDay|daily/i.test(text)) {
    // Denní limit tohoto modelu vyčerpán → jiný Flash-Lite (každý model má vlastní limit)
    const novy = nejlepsiModel_(klic, model);
    if (novy && novy !== model) {
      PropertiesService.getScriptProperties().setProperty('GEMINI_MODEL', novy);
      return rozpoznejDoklad_(vstup, klic, true);
    }
  }
  if (kod === 429 || kod === 503) {
    const e = new Error(kod === 429 ? 'Vyčerpán limit bezplatné úrovně Gemini, pokračuje se později' : 'Gemini je přetížené, pokračuje se později');
    e.limit = true; throw e;
  }
  if (kod !== 200) {
    let zprava = text;
    try { zprava = JSON.parse(text).error.message; } catch (e) { /* text */ }
    // Model Google zrušil nebo ho nedává novým účtům → sám vybere nejnovější dostupný Flash a zkusí znovu
    if (!znovu && (kod === 404 || /no longer available|not found|not supported/i.test(zprava))) {
      const novy = nejlepsiModel_(klic, model);
      if (novy && novy !== model) {
        PropertiesService.getScriptProperties().setProperty('GEMINI_MODEL', novy);
        return rozpoznejDoklad_(vstup, klic, true);
      }
    }
    throw new Error('Gemini ' + kod + ': ' + String(zprava).slice(0, 120));
  }
  const j = JSON.parse(text);
  const kand = j.candidates && j.candidates[0];
  const vystup = kand && kand.content && kand.content.parts && kand.content.parts.map(p => p.text || '').join('');
  if (!vystup) throw new Error('Gemini nevrátilo výsledek (' + (kand && kand.finishReason || 'bez důvodu') + ')');
  return JSON.parse(vystup);
}

// ============================================================================
// KONTROLY – barevné upozornění (0 = v pořádku, 1 = oranžová, 2 = červená)
// ============================================================================
function kontrolaDokladu_(v, data, index, org) {
  const texty = [];
  let z = 0;
  const cervena = t => { texty.push(t); z = 2; };
  if (Number(v.pocet_dokladu) > 1) cervena('Na fotce je víc dokladů (' + Number(v.pocet_dokladu) + ') – vraťte odesílateli, ať pošle každý zvlášť');
  const oranzova = t => { texty.push(t); z = Math.max(z, 1); };

  if (v.citelnost === 'spatna') cervena('Špatně čitelné');
  if (typeof v.castka !== 'number') cervena('Chybí částka');
  const datum = datumZTextu_(v.datum);
  if (!datum) cervena('Chybí datum');
  if (v.citelnost === 'zhorsena') oranzova('Hůř čitelné');
  if (typeof v.jistota === 'number' && v.jistota < 70) oranzova('AI si není jistá (' + v.jistota + ' %)');
  if (datum) {
    const dny = (Date.now() - datum.getTime()) / 864e5;
    if (dny < -2) oranzova('Datum v budoucnu');
    else if (dny > 365) oranzova('Doklad starší než rok');
  }
  if (menaKod_(v.mena) !== 'CZK') oranzova('Cizí měna (' + v.mena + ')');
  const ceny = (v.polozky || []).map(p => p && p.cena).filter(c => typeof c === 'number');
  if (typeof v.castka === 'number' && ceny.length >= 2) {
    const soucet = ceny.reduce((a, b) => a + b, 0);
    if (!rozpisSedi_(rozpisDph_(v.dph), v.castka) && !polozkySedi_(soucet, v.castka, soucetZakladu_((v.dph || []).map(x => x && x.zaklad)))) oranzova('Součet položek (' + soucet.toFixed(2) + ') nesedí na celkovou částku');
  }
  if (v.druh === 'jine' && v.smlouva !== true) oranzova('Nezařazený druh dokladu');
  kontrolaNalezitosti_(v, org, cervena, oranzova);
  if (!naMiste_(v.druh) && v.splatnost) {
    const s = datumZTextu_(v.splatnost);
    if (s && s.getTime() < Date.now() - 864e5) oranzova('Po splatnosti');
  }
  const dup = najdiDuplicitu_(v, data, index);
  let duplicita = '';
  if (dup && dup.jista) { duplicita = dup.doklad; oranzova('Duplicita – stejný doklad už je jako ' + dup.doklad + ', vyřazeno do složky Duplicity'); }
  else if (dup) oranzova('Možná duplicita s ' + dup.doklad);
  if (v.problem) texty.push('AI: ' + String(v.problem).slice(0, 120));
  return { texty, zavaznost: z, duplicita };
}

// ============================================================================
// NÁLEŽITOSTI DOKLADU (faktura, předpis, smlouva; hotovost a karta nad 10 000 Kč)
// Odběratel se porovnává s organizací odesílatele (Správa → odesílatel → Více… → Organizace).
// Jiné IČO odběratele = červená (doklad je na jinou organizaci), ostatní nedostatky oranžově.
// ============================================================================
function kontrolaNalezitosti_(v, org, cervena, oranzova) {
  const smlouva = v.smlouva === true;
  const plny = smlouva || v.druh === 'faktura' || v.druh === 'predpis';
  let odbIco = icoZTextu_(v.odberatel_ico);
  if (odbIco && odbIco === icoZTextu_(v.ico)) odbIco = '';   // AI zaměnila dodavatele za odběratele
  const vysoka = typeof v.castka === 'number' && v.castka > 10000 && menaKod_(v.mena) === 'CZK';

  if (org && org.ico && (plny || vysoka || odbIco)) {
    const kdo = org.nazev || 'organizace';
    if (!odbIco) oranzova('Chybí IČO odběratele (má být ' + org.ico + ' ' + kdo + ')');
    else if (odbIco !== org.ico) cervena('Doklad je vystavený na jiné IČO odběratele (' + odbIco + '), ' + kdo + ' má IČO ' + org.ico);
    if (!String(v.odberatel || '').trim()) oranzova('Chybí název odběratele');
    else if (org.nazev && !podobnyNazev_(v.odberatel, org.nazev)) oranzova('Název odběratele „' + String(v.odberatel).slice(0, 80) + '“ se liší od „' + org.nazev + '“');
    if (!String(v.odberatel_adresa || '').trim()) oranzova('Chybí adresa odběratele');
    else if (org.adresa && !podobnaAdresa_(v.odberatel_adresa, org.adresa)) oranzova('Adresa odběratele „' + String(v.odberatel_adresa).slice(0, 80) + '“ nesedí na „' + org.adresa + '“');
  }
  if (!plny) return;

  // Dodavatel (§ 29 zákona o DPH, § 11 zákona o účetnictví)
  const icoD = icoZTextu_(v.ico);
  if (!icoD) oranzova('Chybí IČO dodavatele');
  else if (!icoPlatne_(icoD)) oranzova('IČO dodavatele ' + icoD + ' je neplatné');
  if (!String(v.dodavatel_adresa || '').trim()) oranzova('Chybí sídlo dodavatele');
  if (smlouva) {
    if (v.podpis === 'ne') oranzova('Smlouva není podepsaná oběma stranami');
    return;
  }
  if (!String(v.cislo || '').trim()) oranzova('Chybí číslo dokladu');
  if (!String(v.popis || '').trim() && !(v.polozky || []).length) oranzova('Chybí předmět plnění (co se dodává)');
  // Plátce DPH (uvádí DIČ): daňový doklad musí mít DUZP a sazbu/výši DPH
  if (v.druh === 'faktura' && !v.jeNeplatce && /^[A-Z]{2}\d{8,10}$/.test(String(v.dodavatel_dic || '').replace(/\s/g, '').toUpperCase())) {
    if (!datumZTextu_(v.duzp)) oranzova('Chybí datum zdanitelného plnění (DUZP)');
    if (v.dph_uvedeno === false && v.pdp !== true) oranzova('Chybí sazba a výše DPH');
  }
}

/**
 * Příjemka odpadu (sběrný dvůr, skládka) má role obráceně: „Odběratel odpadu“ je firma, která službu poskytla a inkasuje,
 * „Dodavatel“ je ten, kdo odpad přivezl a platí (naše organizace). Pro účetnictví se role prohodí.
 * Prohazuje se, jen když je jako dodavatel uvedená naše organizace a jako odběratel někdo jiný.
 * Bez označení od AI (prijemka_odpadu) navíc jen tehdy, když u dodavatele není IČO – vlastní vydané doklady ho mají.
 */
function prohodRoleOdpadu_(v, org) {
  if (!org || !org.ico) return false;
  const icoD = icoZTextu_(v.ico), icoO = icoZTextu_(v.odberatel_ico);
  if (!icoO || icoO === org.ico) return false;
  if (v.prijemka_odpadu !== true && (icoD || !/odpad/i.test(v.popis || ''))) return false;
  const jmeno = String(v.dodavatel || '').trim();
  if (icoD ? icoD !== org.ico : !(jmeno && org.nazev && podobnyNazev_(jmeno, org.nazev))) return false;
  [v.dodavatel, v.odberatel] = [v.odberatel, v.dodavatel];
  [v.dodavatel_adresa, v.odberatel_adresa] = [v.odberatel_adresa, v.dodavatel_adresa];
  v.ico = icoO; v.odberatel_ico = icoD;
  if (String(v.dodavatel_dic || '').replace(/\D/g, '') !== icoO) v.dodavatel_dic = '';   // DIČ patřilo naší organizaci
  return true;
}

/** Organizace odesílatele podle jména, nebo null. */
function organizaceOdesilatele_(ss, jmeno) {
  const sh = ss.getSheetByName(LIST_ODESILATELE);
  if (!sh || sh.getLastRow() < 2 || sh.getMaxColumns() < OD.ORG_DIC) return null;
  const hledam = String(jmeno || '').trim();
  const r = sh.getRange(2, 1, sh.getLastRow() - 1, OD.ORG_DIC).getValues().find(x => String(x[OD.JMENO - 1]).trim() === hledam);
  if (!r || !r[OD.ORG_ICO - 1]) return null;
  return { ico: icoZTextu_(r[OD.ORG_ICO - 1]), nazev: String(r[OD.ORG_NAZEV - 1]).trim(), adresa: String(r[OD.ORG_ADRESA - 1]).trim() };
}

function icoZTextu_(t) {
  const c = String(t == null ? '' : t).replace(/\D/g, '');
  if (!c) return '';
  return c.length < 8 ? ('00000000' + c).slice(-8) : c.slice(0, 10);
}

const ZKRATKY_NAZVU = /\b(prispevkova organizace|p ?o|zakladni skola|zs|materska skola|ms|stredni skola|ss|skola|a ?s|s ?r ?o|spol|z ?s|o ?p ?s|z ?u|v ?o ?s|k ?s|obec|mesto|statutarni)\b/g;
function bezDiakritiky_(t) {
  return String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}
/** Název na dokladu odpovídá organizaci: všechna podstatná slova kratšího názvu jsou v delším (zkratky ZŠ, p. o. atd. se nepočítají). */
function podobnyNazev_(a, b) {
  const slova = t => bezDiakritiky_(t).replace(ZKRATKY_NAZVU, ' ').split(' ').filter(w => w.length >= 3);
  const x = slova(a), y = slova(b);
  if (!x.length || !y.length) return true;
  const [kratsi, delsi] = x.length <= y.length ? [x, y] : [y, x];
  const mnozina = new Set(delsi);
  const shoda = kratsi.filter(w => mnozina.has(w) || delsi.some(d => d.indexOf(w) === 0 || w.indexOf(d) === 0)).length;
  return shoda / kratsi.length >= 0.75;
}
/** Adresa odpovídá: stejné PSČ (když je na obou) a stejné číslo popisné / orientační. */
function podobnaAdresa_(a, b) {
  const psc = t => { const m = /\b(\d{3}) ?(\d{2})\b/.exec(String(t)); return m ? m[1] + m[2] : ''; };
  const pa = psc(a), pb = psc(b);
  if (pa && pb && pa !== pb) return false;
  const cisla = t => (String(t).replace(/\b\d{3} ?\d{2}\b/g, ' ').match(/\d+/g) || []);
  const ca = cisla(a), cb = cisla(b);
  if (ca.length && cb.length && !ca.some(c => cb.indexOf(c) >= 0)) return false;
  return true;
}

function najdiDuplicitu_(v, data, index) {
  const a = udajeProDuplicitu_({ castka: v.castka, datum: datumZTextu_(v.datum), ico: v.ico, dodavatel: v.dodavatel, cislo: v.cislo, otisk: v.otisk });
  let mozna = null;
  for (let i = 0; i < data.length; i++) {
    if (i === index) continue;
    const r = data[i];
    if (String(r[DK.STAV - 1]) !== 'Hotovo' || r[DK.KONTROLA - 1] === 'Vráceno') continue;   // vrácený doklad pošle odesílatel znovu
    const vysledek = porovnejDoklady_(a, udajeZRadku_(r));
    if (vysledek === 'jista') return { doklad: String(r[DK.DOKLAD - 1]), jista: true };
    if (vysledek === 'mozna' && !mozna) mozna = { doklad: String(r[DK.DOKLAD - 1]), jista: false };
  }
  return mozna;
}

function udajeZRadku_(r) {
  return udajeProDuplicitu_({ castka: r[DK.CASTKA - 1], datum: r[DK.DATUM - 1] instanceof Date ? r[DK.DATUM - 1] : null,
    ico: r[DK.ICO - 1], dodavatel: r[DK.DODAVATEL - 1], cislo: r[DK.CISLO - 1], otisk: r[DK.OTISK - 1] });
}

/** Normalizované údaje: bez diakritiky, mezer, právních forem a úvodních nul – drobné rozdíly ve čtení AI nevadí. */
function udajeProDuplicitu_(u) {
  const bez = t => String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const dod = bez(u.dodavatel).replace(/\b(s\s*\.?\s*r\s*\.?\s*o|spol|a\s*\.?\s*s|v\s*\.?\s*o\s*\.?\s*s|k\s*\.?\s*s|z\s*\.?\s*s|o\s*\.?\s*p\s*\.?\s*s|se|cz|czech republic|ceska republika)\b\.?/g, ' ')
    .replace(/[^a-z0-9]/g, '');
  const cislo = bez(u.cislo).replace(/[^a-z0-9]/g, '');
  return {
    castka: typeof u.castka === 'number' ? Math.round(u.castka * 100) / 100 : null,
    den: u.datum instanceof Date ? Math.floor((u.datum.getTime() + 43200000) / 864e5) : null,
    ico: String(u.ico || '').replace(/\D/g, '').replace(/^0+/, ''),
    dod,
    cislo,
    cisliceCisla: cislo.replace(/\D/g, '').replace(/^0+/, ''),
    slova: bez(u.dodavatel).split(/[^a-z0-9]+/).filter(w => w.length >= 3 && !OBECNA_SLOVA.has(w)),
    otisk: String(u.otisk || ''),
  };
}

/** 'jista' = stejný doklad (vyřadí se), 'mozna' = podezřelý (jen se označí), null = různé doklady. */
// Obecná slova v názvu dodavatele, podle kterých se doklady nespojují
const OBECNA_SLOVA = new Set(['cerpaci', 'stanice', 'obchod', 'prodejna', 'spol', 'sro', 'czech', 'republic', 'republika', 'ceska',
  'group', 'shop', 'market', 'trade', 'service', 'servis', 'centrum', 'the', 'and', 'pro']);
function porovnejDoklady_(a, b) {
  if (a.otisk && a.otisk === b.otisk) return 'jista';                       // úplně stejný soubor
  if (a.castka === null || b.castka === null || Math.abs(a.castka - b.castka) > 0.01) return null;
  // Dodavatel: stejné IČO, stejný/obsažený název, nebo společné výrazné slovo (Tank ONO × ČS ONO OSTROV)
  const dodavatel = (a.ico && a.ico === b.ico) ||
    (a.dod.length >= 3 && b.dod.length >= 3 && (a.dod === b.dod || a.dod.indexOf(b.dod) >= 0 || b.dod.indexOf(a.dod) >= 0)) ||
    a.slova.some(w => b.slova.indexOf(w) >= 0);
  // Číslo: stejné, stejné číslice, nebo jedno obsahuje číslice druhého (AI někdy přidá k číslu datum či pokladnu)
  const kratsi = a.cisliceCisla.length <= b.cisliceCisla.length ? a.cisliceCisla : b.cisliceCisla;
  const delsi = kratsi === a.cisliceCisla ? b.cisliceCisla : a.cisliceCisla;
  const cislo = (a.cislo && a.cislo === b.cislo) || (a.cisliceCisla.length >= 3 && a.cisliceCisla === b.cisliceCisla) ||
    (kratsi.length >= 5 && delsi.indexOf(kratsi) >= 0);
  const jinaCisla = a.cislo && b.cislo && !cislo;
  const rozdil = a.den !== null && b.den !== null ? Math.abs(a.den - b.den) : null;
  const den = rozdil !== null && rozdil <= 1;
  const blizko = rozdil !== null && rozdil <= 7;
  const divneDatum = rozdil === null || rozdil > 400;                         // chybí nebo nejspíš špatně přečtený rok
  if (cislo && (dodavatel || den)) return 'jista';                            // stejné číslo + částka + (dodavatel nebo den)
  if (dodavatel && den && !jinaCisla) return 'jista';                         // stejný dodavatel, den, částka; číslo chybí
  if (dodavatel && (den || blizko || divneDatum)) return 'mozna';             // jinak přečtené číslo nebo datum
  if (cislo) return 'mozna';
  if (den && a.castka >= 100) return 'mozna';                                // stejná částka týž den, dodavatel přečtený jinak
  return null;
}

/** MD5 otisk původního souboru z Disku (bez stahování). */
function otiskSouboru_(id) {
  try {
    const odp = UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files/' + id + '?fields=md5Checksum&supportsAllDrives=true',
      { muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() } });
    return odp.getResponseCode() === 200 ? String(JSON.parse(odp.getContentText()).md5Checksum || '') : '';
  } catch (e) { return ''; }
}

/** Projde všechny zpracované doklady a vyřadí pozdější kopie (i těch zpracovaných dřív, než kontrola existovala). */
/** Spustí kontrolu duplicit a výsledek (nebo chybu) uloží, aby byl vidět v přehledu účetní. */
function kontrolaDuplicit_(ss) {
  const cas = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'd. M. H:mm');
  try {
    const n = proveritDuplicity_(ss);
    PropertiesService.getScriptProperties().setProperty('DUPLICITY_STAV', cas + ' OK' + (n ? ', vyřazeno ' + n : ''));
  } catch (e) {
    PropertiesService.getScriptProperties().setProperty('DUPLICITY_STAV', cas + ' CHYBA: ' + String(e && e.message || e).slice(0, 200));
  }
}

function proveritDuplicity_(ss) {
  const dk = pripravListDoklady_(ss);
  if (dk.getLastRow() < 2) return 0;
  const rozsah = dk.getRange(2, 1, dk.getLastRow() - 1, DK_HLAVICKA.length);
  const data = rozsah.getValues();
  const zmenene = new Set();
  let vyrazeno = 0;
  data.forEach((r, i) => {
    if (r[DK.OTISK - 1] || !r[DK.DOKLAD - 1] || ['Hotovo', 'Duplicita'].indexOf(String(r[DK.STAV - 1])) < 0) return;
    const id = idZOdkazu_(r[DK.ORIGINAL - 1]);
    if (id) { r[DK.OTISK - 1] = otiskSouboru_(id); if (r[DK.OTISK - 1]) zmenene.add(i); }
  });
  const udaje = data.map(udajeZRadku_);
  data.forEach((r, j) => {
    if (String(r[DK.STAV - 1]) !== 'Hotovo' || r[DK.NENI_DUP - 1] || r[DK.ZAUCTOVANO - 1] || r[DK.DAVKA - 1] || r[DK.KONTROLA - 1] === 'Vráceno') return;
    let mozna = '';
    for (let i = 0; i < j; i++) {
      if (String(data[i][DK.STAV - 1]) !== 'Hotovo' || data[i][DK.KONTROLA - 1] === 'Vráceno') continue;
      const v = porovnejDoklady_(udaje[j], udaje[i]);
      const puvodni = String(data[i][DK.DOKLAD - 1]);
      if (v === 'jista') {
        const texty = String(r[DK.UPOZORNENI - 1] || '').split('; ').filter(t => t && t.indexOf('Možná duplicita') !== 0);
        texty.push('Duplicita – stejný doklad už je jako ' + puvodni + ', vyřazeno do složky Duplicity');
        r[DK.UPOZORNENI - 1] = texty.join('; ');
        r[DK.STAV - 1] = 'Duplicita';
        r[DK.ZAVAZNOST - 1] = Math.max(1, Number(r[DK.ZAVAZNOST - 1]) || 0);
        vyrazeno++; zmenene.add(j); mozna = '';
        return;
      }
      if (v === 'mozna' && !mozna) mozna = puvodni;
    }
    if (mozna && String(r[DK.UPOZORNENI - 1] || '').indexOf('uplicit') < 0) {
      r[DK.UPOZORNENI - 1] = [r[DK.UPOZORNENI - 1], 'Možná duplicita s ' + mozna].filter(Boolean).join('; ');
      r[DK.ZAVAZNOST - 1] = Math.max(1, Number(r[DK.ZAVAZNOST - 1]) || 0);
      zmenene.add(j);
    }
  });
  // Zapisovat jen změněné řádky (souběžně může běžet zpracování jiných dokladů)
  zmenene.forEach(i => dk.getRange(i + 2, 1, 1, DK_HLAVICKA.length).setValues([data[i]]));
  if (vyrazeno) { mesiceZastarale_(); naplanujSrovnani_(); }
  return vyrazeno;
}

// ============================================================================
// UPRAVENÁ KOPIE – oříznutí a otočení (pdf-lib; originální obraz zůstává beze ztráty kvality)
// ============================================================================
const OTOCENI = { nahore: 0, vpravo: 270, dole: 180, vlevo: 90 };   // /Rotate po směru hodinových ručiček

/**
 * Kde je horní okraj textu. Samotný odhad AI (horni_okraj) se občas splete, proto se ověřuje podle polohy textu:
 * směr od prvního řádku k poslednímu a směr čtení jednoho řádku. Platí, na čem se shodnou aspoň dva údaje ze tří, jinak poloha řádků.
 */
function horniOkraj_(info) {
  const smer = (a, b, podle) => {   // podle: strana, na které je horní okraj, když text míří dolů / nahoru / doprava / doleva
    if (![a, b].every(z => Array.isArray(z) && z.length === 2 && z.every(n => typeof n === 'number'))) return '';
    const dy = b[0] - a[0], dx = b[1] - a[1], ay = Math.abs(dy), ax = Math.abs(dx);
    if (Math.max(ay, ax) < 80 || Math.max(ay, ax) < 1.5 * Math.min(ay, ax)) return '';   // moc blízko nebo šikmo: nic neříká
    return ay > ax ? (dy > 0 ? podle[0] : podle[1]) : (dx > 0 ? podle[2] : podle[3]);
  };
  const radky = smer(info.prvni_radek, info.posledni_radek, ['nahore', 'dole', 'vlevo', 'vpravo']);
  const cteni = smer(info.slovo_od, info.slovo_do, ['vpravo', 'vlevo', 'nahore', 'dole']);
  const ai = OTOCENI[info.horni_okraj] === undefined ? '' : info.horni_okraj;
  if (cteni && cteni === ai) return ai;
  return radky || cteni || ai || 'nahore';
}

/**
 * Ruční otočení v náhledu (LUX Účetní): uhel 90 / 180 / 270 po směru hodinových ručiček, strana 0 = všechny.
 * Vznikne nová upravená kopie (Disk by u stejného souboru ukazoval starý náhled), originál zůstává beze změny.
 */
function otocDoklad_(p) {
  const uhel = Number(p.uhel), strana = Number(p.strana) || 0;
  if ([90, 180, 270].indexOf(uhel) < 0) throw new Error('Neplatné otočení.');
  const dk = pripravListDoklady_(SpreadsheetApp.openById(prop_('SPREADSHEET_ID')));
  const radek = radekDokladu_(dk, p.doklad);
  const r = dk.getRange(radek, 1, 1, DK_HLAVICKA.length).getValues()[0];
  nesmiBytUzavreny_(r);
  if (['Hotovo', 'Duplicita'].indexOf(String(r[DK.STAV - 1])) < 0) throw new Error('Doklad se ještě zpracovává, otočte ho za chvíli.');
  const idO = idZOdkazu_(r[DK.ORIGINAL - 1]), id = idZOdkazu_(r[DK.SOUBOR - 1]) || idO;
  if (!id) throw new Error('Chybí odkaz na soubor.');
  const f = DriveApp.getFileById(id), typ = f.getMimeType(), PDFLib = pdfLibHned_();
  let pdf;
  if (typ === 'application/pdf') {
    pdf = vysledekHned_(PDFLib.PDFDocument.load(new Uint8Array(f.getBlob().getBytes()), { ignoreEncryption: true }));
  } else {   // dosud neupravená fotka
    const bajty = nahledJpeg_(id);
    pdf = vysledekHned_(PDFLib.PDFDocument.create());
    vlozObrazek_(pdf, vysledekHned_(pdf.embedJpg(new Uint8Array(bajty))), exifOtoceni_(bajty), 595);
  }
  const stranky = pdf.getPages();
  if (strana < 0 || strana > stranky.length) throw new Error('Doklad má jen ' + stranky.length + ' str.');
  stranky.forEach((s, i) => { if (!strana || i + 1 === strana) s.setRotation(PDFLib.degrees((((s.getRotation().angle + uhel) % 360) + 360) % 360)); });
  const bajty = Array.from(vysledekHned_(pdf.save())).map(b => b > 127 ? b - 256 : b);
  const slozka = f.getParents().next(), nazev = f.getName().replace(/(_upraveno)?\.[a-z0-9]+$/i, '') + '_upraveno.pdf';
  const nova = slozka.createFile(Utilities.newBlob(bajty, 'application/pdf', nazev));
  dk.getRange(radek, DK.SOUBOR).setValue(nova.getUrl());
  if (id === idO) f.moveTo(podslozka_(slozka, 'originály')); else f.setTrashed(true);
}

/** Vrátí bajty upraveného PDF, nebo null, když není co upravovat. */
async function upravenePdf_(vstup, stranky) {
  const PDFLib = pdfLib_();
  const pdf = await PDFLib.PDFDocument.create();
  let zmena = false;
  const uprav = (strana, info, w, h, x0, y0) => {
    if (!info) return;
    const rot = OTOCENI[horniOkraj_(info)];
    const b = info.ramecek;
    if (Array.isArray(b) && b.length === 4 && b.every(n => typeof n === 'number')) {
      const [ymin, xmin, ymax, xmax] = b.map(n => Math.min(1000, Math.max(0, n)));
      const plocha = (ymax - ymin) * (xmax - xmin) / 1e6;
      if (ymax > ymin && xmax > xmin && plocha > 0.05 && plocha < 0.85) {
        const okraj = 0.02;
        const left = Math.max(0, xmin / 1000 - okraj) * w, right = Math.min(1, xmax / 1000 + okraj) * w;
        const top = Math.max(0, ymin / 1000 - okraj) * h, bottom = Math.min(1, ymax / 1000 + okraj) * h;
        strana.setMediaBox(x0 + left, y0 + h - bottom, right - left, bottom - top);
        strana.setCropBox(x0 + left, y0 + h - bottom, right - left, bottom - top);
        zmena = true;
      }
    }
    if (rot) { strana.setRotation(PDFLib.degrees(rot)); zmena = true; }
  };

  if (vstup.typ === 'application/pdf') {
    const zdroj = await PDFLib.PDFDocument.load(new Uint8Array(vstup.bajty), { ignoreEncryption: true });
    const kopie = await pdf.copyPages(zdroj, zdroj.getPageIndices());
    kopie.forEach((s, i) => {
      pdf.addPage(s);
      if (s.getRotation().angle % 360 !== 0) return;   // stránky s vlastním otočením nechat být
      const mb = s.getMediaBox();
      uprav(s, stranky[i], mb.width, mb.height, mb.x, mb.y);
    });
  } else {
    const img = await pdf.embedJpg(new Uint8Array(vstup.bajty));
    const s = vlozObrazek_(pdf, img, exifOtoceni_(vstup.bajty), 595);
    const mb = s.getMediaBox();
    if (exifOtoceni_(vstup.bajty) !== 1) zmena = true;   // už samotné narovnání podle EXIF je úprava
    uprav(s, stranky[0], mb.width, mb.height, 0, 0);
  }
  if (!zmena) return null;
  return Array.from(await pdf.save()).map(b => b > 127 ? b - 256 : b);
}

// ============================================================================
// MĚSÍČNÍ SOUČTY (list Měsíce, přepočítá se po každém zpracování a kontrole)
// ============================================================================
/** List Měsíce se po úpravě z aplikace přepočítá až při běhu zpracování (každých 15 min) – ukládání je tak rychlé. Aplikace počítá součty sama. */
function mesiceZastarale_() { PropertiesService.getScriptProperties().setProperty('MESICE_ZASTARALE', '1'); }

function prepocitejMesice_(ss) {
  PropertiesService.getScriptProperties().deleteProperty('MESICE_ZASTARALE');
  const souhrn = mesicniSouhrn_(ss);
  let sh = ss.getSheetByName(LIST_MESICE);
  if (!sh) sh = ss.insertSheet(LIST_MESICE);
  sh.clear();
  const h1 = ['Měsíc', 'Dokladů', 'Hotovost', 'Platby kartou', 'Faktury', 'Předpisy', 'Jiné', 'Celkem vč. DPH', 'Ke schválení', 'Problémových'];
  const r1 = souhrn.mesice.map(m => [m.mesic, m.pocet, m.hotovost, m.karta, m.faktura, m.predpis, m.jine, m.celkem, m.kKontrole, m.problemu]);
  sh.getRange(1, 1, 1, h1.length).setValues([h1]).setFontWeight('bold').setBackground('#13253d').setFontColor('#ffffff');
  if (r1.length) sh.getRange(2, 1, r1.length, h1.length).setValues(r1);
  const start = r1.length + 4;
  const h2 = ['Měsíc', 'Odesílatel', 'Dokladů', 'Celkem vč. DPH', 'Hotovost', 'Platby kartou', 'Schváleno k proplacení', 'Oznámeno'];
  const r2 = souhrn.odesilatele.map(o => [o.mesic, o.kdo, o.pocet, o.celkem, o.hotovost, o.karta, o.zkontrolovano, o.oznameno]);
  sh.getRange(start - 1, 1).setValue('Podle odesílatelů').setFontWeight('bold');
  sh.getRange(start, 1, 1, h2.length).setValues([h2]).setFontWeight('bold').setBackground('#13253d').setFontColor('#ffffff');
  if (r2.length) sh.getRange(start + 1, 1, r2.length, h2.length).setValues(r2);
  sh.getRange('C2:H' + Math.max(2, r1.length + 1)).setNumberFormat('#,##0.00 "Kč"');
  if (r2.length) sh.getRange(start + 1, 4, r2.length, 5).setNumberFormat('#,##0.00 "Kč"');
  sh.setFrozenRows(1);
}

/** Součty podle měsíce dokladu (bez data podle přijetí). Jen CZK. */
function mesicniSouhrn_(ss) {
  const dk = pripravListDoklady_(ss);
  const tz = Session.getScriptTimeZone();
  const mesice = {}, odes = {};
  if (dk && dk.getLastRow() > 1) {
    dk.getRange(2, 1, dk.getLastRow() - 1, DK_HLAVICKA.length).getValues().forEach(r => {
      if (!r[DK.DOKLAD - 1] || r[DK.STAV - 1] === 'Duplicita' || r[DK.KONTROLA - 1] === 'Vráceno') return;   // vyřazené duplicity a vrácené doklady se nepočítají
      const d = r[DK.DATUM - 1] instanceof Date ? r[DK.DATUM - 1] : (r[DK.PRIJATO - 1] instanceof Date ? r[DK.PRIJATO - 1] : null);
      if (!d) return;
      const mesic = Utilities.formatDate(d, tz, 'yyyy-MM');
      const castka = typeof r[DK.CASTKA - 1] === 'number' && menaKod_(r[DK.MENA - 1]) === 'CZK' ? r[DK.CASTKA - 1] : 0;
      const druh = klicDruhu_(r[DK.DRUH - 1]);
      const m = mesice[mesic] = mesice[mesic] || { mesic, pocet: 0, hotovost: 0, karta: 0, faktura: 0, predpis: 0, jine: 0, celkem: 0, kKontrole: 0, problemu: 0 };
      m.pocet++; m.celkem += castka;
      if (druh) m[druh] += castka;
      if (druh && !naMiste_(druh) && !r[DK.KONTROLA - 1] && r[DK.STAV - 1] === 'Hotovo') m.kKontrole++;   // ke schválení
      if (Number(r[DK.ZAVAZNOST - 1]) >= 1) m.problemu++;
      const k = mesic + '|' + r[DK.KDO - 1];
      const o = odes[k] = odes[k] || { mesic, kdo: String(r[DK.KDO - 1]), pocet: 0, celkem: 0, hotovost: 0, karta: 0, zkontrolovano: 0, oznameno: 0 };
      o.pocet++; o.celkem += castka;
      if (naMiste_(druh)) o[druh] += castka;
      else {
        if (r[DK.KONTROLA - 1] === 'Zkontrolováno') o.zkontrolovano += castka;   // schváleno k proplacení
        if (r[DK.OZNAMENO - 1] && r[DK.KONTROLA - 1] === 'Zkontrolováno') o.oznameno += castka;
      }
    });
  }
  const zaokr = o => { Object.keys(o).forEach(k => { if (typeof o[k] === 'number') o[k] = Math.round(o[k] * 100) / 100; }); return o; };
  return {
    mesice: Object.values(mesice).sort((a, b) => b.mesic.localeCompare(a.mesic)).map(zaokr),
    odesilatele: Object.values(odes).sort((a, b) => b.mesic.localeCompare(a.mesic) || a.kdo.localeCompare(b.kdo, 'cs')).map(zaokr),
  };
}

function klicDruhu_(text) {
  return Object.keys(DRUHY).find(k => DRUHY[k] === text) || '';
}

// ============================================================================
// KONTROLA ÚČETNÍ A OZNÁMENÍ ODESÍLATELŮM
// ============================================================================
/** Označí / zruší „Zkontrolováno“ u dokladů (pole čísel D00001…). */
function nastavKontrolu_(doklady, ok) {
  const ss = SpreadsheetApp.openById(prop_('SPREADSHEET_ID'));
  const dk = pripravListDoklady_(ss);
  const hledane = new Set(doklady.map(String));
  if (dk.getLastRow() < 2) return 0;
  const rozsah = dk.getRange(2, DK.KONTROLA, dk.getLastRow() - 1, 3);
  const hodnoty = rozsah.getValues();
  const cele = dk.getRange(2, 1, dk.getLastRow() - 1, DK_HLAVICKA.length).getValues();
  const cisla = cele.map(r => [r[DK.DOKLAD - 1]]);
  cele.filter(r => hledane.has(String(r[DK.DOKLAD - 1]))).forEach(r => {
    nesmiBytUzavreny_(r);
    if (ok && String(r[DK.STAV - 1]) !== 'Hotovo') throw new Error('Doklad ' + r[DK.DOKLAD - 1] + ' ještě není zpracovaný nebo je vyřazený.');
    if (ok && r[DK.KONTROLA - 1] === 'Vráceno') throw new Error('Doklad ' + r[DK.DOKLAD - 1] + ' je vrácený odesílateli.');
    if (ok && moznaDuplicita_(r)) throw new Error('Doklad ' + r[DK.DOKLAD - 1] + ' může být duplicita. Nejdřív rozhodněte: Je duplicita, nebo Není duplicita.');
  });
  let n = 0;
  cisla.forEach((c, i) => {
    if (!hledane.has(String(c[0]))) return;
    if (ok && hodnoty[i][0] !== 'Zkontrolováno') { hodnoty[i][0] = 'Zkontrolováno'; hodnoty[i][1] = new Date(); n++; }
    if (!ok && hodnoty[i][0] === 'Zkontrolováno' && !hodnoty[i][2]) { hodnoty[i][0] = ''; hodnoty[i][1] = ''; n++; }
  });
  rozsah.setValues(hodnoty);
  mesiceZastarale_();
  naplanujSrovnani_();
  return n;
}

/** Uloží opravené IČO dodavatele a srovná upozornění, která se ho týkají. Vrací true, když se IČO změnilo. */
function opravIco_(r, text) {
  const stare = icoZTextu_(r[DK.ICO - 1]), nove = icoZTextu_(text);
  if (nove === stare) return false;
  if (String(text).trim() && !nove) throw new Error('IČO dodavatele zadejte jako číslo.');
  if (nove && !icoPlatne_(nove) && !zahranicni_(r)) throw new Error('IČO dodavatele ' + nove + ' je neplatné – překlep?');
  r[DK.ICO - 1] = nove;
  if (stare && cisloDic_(r[DK.DIC - 1]) === stare) r[DK.DIC - 1] = nove ? 'CZ' + nove : '';   // DIČ firmy = CZ + IČO, přečetlo se stejně špatně
  const up = String(r[DK.UPOZORNENI - 1] || '');
  if (!/^Vyřešeno: /.test(up)) {
    const texty = up.split('; ').filter(t => t && !/^(Chybí IČO dodavatele$|IČO dodavatele \S+ je neplatné$)/.test(t));
    if (!nove && !naMiste_(klicDruhu_(r[DK.DRUH - 1]))) texty.push('Chybí IČO dodavatele');
    r[DK.UPOZORNENI - 1] = texty.join('; ');
  }
  return true;
}

/** Režim „Neplátce DPH“ zjištěný z ARES platil pro staré IČO → zjistit znovu. Ruční volba a text na dokladu se nemění. */
function neplatceProNoveIco_(r) {
  const byl = r[DK.NEPLATCE - 1];
  if ((byl && byl !== 'ARES') || r[DK.PDP - 1] || zahranicni_(r)) return;
  const stav = stavyDphAres_([r[DK.ICO - 1]])[icoZTextu_(r[DK.ICO - 1])];
  if (byl && stav !== 'neplatce') { r[DK.NEPLATCE - 1] = ''; r[DK.ZAKLAD0 - 1] = ''; }
  else if (!byl && stav === 'neplatce' && !maDphRadek_(r)) { r[DK.NEPLATCE - 1] = 'ARES'; prekontrolujDphRadku_(r); }
}

/** Oprava údajů účetní (když AI přečte něco špatně). */
function opravDoklad_(p) {
  const ss = SpreadsheetApp.openById(prop_('SPREADSHEET_ID'));
  const dk = pripravListDoklady_(ss);
  if (dk.getLastRow() < 2) throw new Error('Doklad nenalezen.');
  const i = dk.getRange(2, DK.DOKLAD, dk.getLastRow() - 1, 1).getValues().findIndex(r => String(r[0]) === String(p.doklad));
  if (i < 0) throw new Error('Doklad nenalezen.');
  const radek = i + 2;
  const r = dk.getRange(radek, 1, 1, DK_HLAVICKA.length).getValues()[0];
  nesmiBytUzavreny_(r);
  // Údaje, na kterých závisí ověření dodavatele v registrech
  const proOvereni = () => JSON.stringify([r[DK.DODAVATEL - 1], r[DK.ICO - 1], r[DK.DIC - 1], r[DK.UCET - 1], r[DK.DRUH - 1], r[DK.PDP - 1], r[DK.NEPLATCE - 1], maDphRadek_(r), r[DK.CASTKA - 1] > RUCENI_UCET_OD]);
  const predOpravou = proOvereni(), jineIco = p.ico !== undefined && opravIco_(r, p.ico);
  if (p.prijeti !== undefined) {   // stejný den jako přijetí do aplikace = bez opravy
    const d = datumZTextu_(p.prijeti);
    if (String(p.prijeti).trim() && !d) throw new Error('Neplatné datum přijetí.');
    if (d && den_(d) > den_(new Date())) throw new Error('Datum přijetí nemůže být v budoucnu.');
    r[DK.PRIJETI - 1] = d && den_(d) !== den_(r[DK.PRIJATO - 1]) ? d : '';
  }
  if (p.druh !== undefined) { if (!DRUHY[p.druh]) throw new Error('Neplatný druh.'); r[DK.DRUH - 1] = DRUHY[p.druh]; }
  if (p.datum !== undefined) r[DK.DATUM - 1] = datumZTextu_(p.datum) || '';
  if (p.castka !== undefined) {
    const c = Number(String(p.castka).replace(/\s/g, '').replace(',', '.'));
    r[DK.CASTKA - 1] = String(p.castka).trim() === '' ? '' : (isFinite(c) ? Math.round(c * 100) / 100 : r[DK.CASTKA - 1]);
  }
  if (p.dodavatel !== undefined) r[DK.DODAVATEL - 1] = String(p.dodavatel).slice(0, 120);
  if (p.pdp !== undefined) {
    const sazba = Number(p.pdp), byl = r[DK.NEPLATCE - 1];
    r[DK.NEPLATCE - 1] = p.pdp === 'N' ? byl || 'ručně' : '';
    if (byl && p.pdp !== 'N') r[DK.ZAKLAD0 - 1] = '';   // už není neplátce, rozpis zadá účetní
    r[DK.PDP - 1] = sazba === 21 || sazba === 12 ? sazba : '';
    if (r[DK.PDP - 1]) {   // PDP: celá částka je základ, bez rozpisu DPH dodavatele
      [DK.ZAKLAD21, DK.DPH21, DK.ZAKLAD12, DK.DPH12].forEach(c => { r[c - 1] = ''; });
      r[DK.ZAKLAD0 - 1] = typeof r[DK.CASTKA - 1] === 'number' ? r[DK.CASTKA - 1] : '';
    }
  }
  if (jineIco) neplatceProNoveIco_(r);
  if (r[DK.NEPLATCE - 1]) srovnejNeplatce_(r);
  // Rozpis DPH zadaný ručně: [{ sazba: 21 | 12 | 0, zaklad, dan }]; u přenesené daňové povinnosti a neplátce se nepoužije
  if (Array.isArray(p.dph) && !r[DK.PDP - 1] && !r[DK.NEPLATCE - 1]) {
    p.dph.forEach(x => { if (!x || [21, 12, 0].indexOf(x.sazba) < 0) throw new Error('Neplatná sazba DPH.'); });
    const o = rozpisDph_(p.dph);
    [[DK.ZAKLAD21, o.z21], [DK.DPH21, o.d21], [DK.ZAKLAD12, o.z12], [DK.DPH12, o.d12], [DK.ZAKLAD0, o.z0]].forEach(([c, h]) => { r[c - 1] = h; });
  }
  if (p.splatnost !== undefined) r[DK.SPLATNOST - 1] = datumZTextu_(p.splatnost) || '';
  if (p.vs !== undefined) r[DK.VS - 1] = String(p.vs).replace(/\D/g, '').slice(0, 10);
  if (p.ucet !== undefined) {
    const u = ucetDodavatele_(p.ucet, p.ucet);
    if (String(p.ucet).trim() && !u) throw new Error('Účet zadejte jako 123456789/0800 nebo IBAN.');
    const ku = kontrolaUctu_(u);
    if (ku.chyba) throw new Error(ku.chyba);
    r[DK.UCET - 1] = u;
  }
  if (p.poznamka !== undefined) r[DK.POZN_UCETNI - 1] = String(p.poznamka).slice(0, 500);
  prepocitejUpozorneni_(r, p);
  if (proOvereni() !== predOpravou) try { preverDodavatele_(r, jineIco); } catch (e) { r[DK.OVERENI - 1] = ''; }
  if (p.vyreseno) { r[DK.ZAVAZNOST - 1] = 0; r[DK.UPOZORNENI - 1] = r[DK.UPOZORNENI - 1] ? 'Vyřešeno: ' + String(r[DK.UPOZORNENI - 1]).replace(/^Vyřešeno: /, '') : ''; }
  [DK.ICO, DK.VS, DK.UCET].forEach(c => dk.getRange(radek, c).setNumberFormat('@'));
  dk.getRange(radek, 1, 1, DK_HLAVICKA.length).setValues([r]);
  mesiceZastarale_();
}

/** Po ruční opravě údajů přepočítá upozornění, která se týkají opravených polí (datum, částka, druh), a závažnost. */
function prepocitejUpozorneni_(r, p) {
  const puvodni = String(r[DK.UPOZORNENI - 1] || '');
  if (/^Vyřešeno: /.test(puvodni)) return;
  let texty = puvodni.split('; ').filter(Boolean);
  const pryc = re => { texty = texty.filter(t => !re.test(t)); };
  if (p.datum !== undefined) {
    pryc(/^(Datum v budoucnu|Doklad starší než rok|Chybí datum)$/);
    const d = r[DK.DATUM - 1] instanceof Date ? r[DK.DATUM - 1] : null;
    if (!d) texty.push('Chybí datum');
    else {
      const dny = (Date.now() - d.getTime()) / 864e5;
      if (dny < -2) texty.push('Datum v budoucnu');
      else if (dny > 365) texty.push('Doklad starší než rok');
    }
  }
  if (p.castka !== undefined) {
    pryc(/^(Chybí částka|Součet položek .*)$/);
    if (typeof r[DK.CASTKA - 1] !== 'number') texty.push('Chybí částka');
  }
  if (Array.isArray(p.dph)) pryc(/^Sazba DPH /);   // rozpis zadala účetní
  if (p.castka !== undefined || p.pdp !== undefined || Array.isArray(p.dph)) {   // rozpis DPH proti opravené částce
    if (r[DK.PDP - 1]) pryc(RE_UPOZORNENI_DPH);
    else { r[DK.UPOZORNENI - 1] = texty.join('; '); prekontrolujDphRadku_(r); texty = String(r[DK.UPOZORNENI - 1]).split('; ').filter(Boolean); }
  }
  if (p.druh !== undefined && p.druh !== 'jine') pryc(/^Nezařazený druh dokladu$/);
  const cervene = /^(Špatně čitelné|Chybí částka|Chybí datum|Na fotce je víc dokladů|Doklad je vystavený na jiné IČO)/;
  let z = 0;
  texty.forEach(t => { if (cervene.test(t)) z = 2; else if (!RE_JEN_POZNAMKA.test(t)) z = Math.max(z, 1); });
  r[DK.UPOZORNENI - 1] = texty.join('; ');
  r[DK.ZAVAZNOST - 1] = z;
}

/** Pošle Koljovi (proplácí on; KLIENT_EMAIL z LUX ADMIN) schválené, dosud neoznámené faktury, předpisy a smlouvy. Odesílatelům nic. */
function odeslatOznameni() {
  const lock = LockService.getScriptLock();
  lock.waitLock(30 * 1000);
  try { return odeslatOznameni_(); } finally { lock.releaseLock(); }
}

function odeslatOznameni_() {
  const ss = SpreadsheetApp.openById(prop_('SPREADSHEET_ID'));
  const dk = pripravListDoklady_(ss);
  const vysledek = { odeslano: 0, bezEmailu: [] };
  if (dk.getLastRow() < 2) return vysledek;
  const tz = Session.getScriptTimeZone();
  const data = dk.getRange(2, 1, dk.getLastRow() - 1, DK_HLAVICKA.length).getValues();
  const s = { nove: [], historie: [] };
  data.forEach((r, i) => {
    // Schvaluje se proplacení faktur, předpisů a smluv (ne hotovosti ani plateb kartou)
    if (r[DK.KONTROLA - 1] !== 'Zkontrolováno' || r[DK.STAV - 1] !== 'Hotovo' || naMiste_(klicDruhu_(r[DK.DRUH - 1]))) return;
    s[r[DK.OZNAMENO - 1] ? 'historie' : 'nove'].push(i);
  });
  if (!s.nove.length) return vysledek;
  const email = PropertiesService.getScriptProperties().getProperty('KLIENT_EMAIL');
  if (!email) { vysledek.bezEmailu.push('Kolja'); return vysledek; }
  let potvrzene = {};
  try { potvrzene = potvrzeneDoklady_(ss); } catch (e) { /* bez potvrzení od Kolji */ }
  const zaplaceno = i => !!(data[i][DK.ZAPLACENO - 1] || potvrzene[String(data[i][DK.DOKLAD - 1])]);
  const log = pripravListOznameni_(ss);
  const ted = new Date();
  const fd = d => d instanceof Date ? Utilities.formatDate(d, tz, 'd. M. yyyy') : '';
  const kc = n => typeof n === 'number' ? (n < 0 ? '-' : '') + Math.abs(n).toFixed(2).replace(/\B(?=(\d{3})+\.)/g, ' ').replace('.', ',') + ' Kč' : '';
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const tabulka = (radky, sOznamenim) => '<table cellpadding="6" style="border-collapse:collapse;font-size:14px">' +
    '<tr style="background:#13253d;color:#fff"><th align="left">Doklad</th><th align="left">Datum</th><th align="left">Dodavatel / popis</th><th align="left">Poslal(a)</th><th align="right">Částka vč. DPH</th>' +
    (sOznamenim ? '<th align="left">Oznámeno</th>' : '') + '</tr>' +
    radky.map(i => { const r = data[i]; return '<tr style="border-bottom:1px solid #ddd"><td>' + esc(r[DK.DOKLAD - 1]) + '</td>' +
      '<td>' + fd(r[DK.DATUM - 1]) + '</td><td>' + esc(r[DK.DODAVATEL - 1]) + (r[DK.POPIS - 1] ? '<br><small>' + esc(r[DK.POPIS - 1]) + '</small>' : '') + '</td>' +
      '<td>' + esc(r[DK.POSILA - 1] || r[DK.KDO - 1]) + '</td><td align="right">' + kc(r[DK.CASTKA - 1]) + (zaplaceno(i) ? '<br><small>už zaplaceno</small>' : '') + '</td>' + (sOznamenim ? '<td>' + fd(r[DK.OZNAMENO - 1]) + '</td>' : '') + '</tr>'; }).join('') + '</table>';

  const soucet = s.nove.reduce((a, i) => a + (typeof data[i][DK.CASTKA - 1] === 'number' && !zaplaceno(i) ? data[i][DK.CASTKA - 1] : 0), 0);
  const pulRoku = ted.getTime() - 183 * 864e5;
  const hist = s.historie.filter(i => data[i][DK.OZNAMENO - 1] instanceof Date && data[i][DK.OZNAMENO - 1].getTime() > pulRoku)
    .sort((a, b) => data[b][DK.OZNAMENO - 1] - data[a][DK.OZNAMENO - 1]).slice(0, 50);
  const odkaz = odkazRozcestniku_();   // Zakazky.gs
  const html = '<div style="font-family:Arial,sans-serif;color:#13253d">' +
    '<p>' + esc(osloveniKlienta_()) + ',</p><p><b>schválil jsem k proplacení</b> tyto doklady:</p>' +
    tabulka(s.nove, false) + '<p><b>Celkem k proplacení: ' + kc(soucet) + '</b></p>' +
    (odkaz ? '<p style="margin:22px 0"><a href="' + esc(odkaz) + '" style="background:#13253d;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none;display:inline-block">Otevřít aplikaci LUX BIG BOSS</a></p>' : '') +
    (hist.length ? '<h3 style="margin-top:28px">Dříve schválené doklady (posledních 6 měsíců)</h3>' + tabulka(hist, true) : '') +
    '<p>Díky<br>' + esc(podpis_('PODPIS_DOKLADY', 'Dalibor')) + '</p>' +
    '<p style="color:#666;font-size:12px;margin-top:28px">Zpráva je odeslána automaticky z aplikace LUX Účetní. Na tento e-mail neodpovídej, s dotazy napiš na adresu <a href="mailto:info@luxkoupelny.com">info@luxkoupelny.com</a>.</p></div>';
  MailApp.sendEmail({ to: email, subject: 'Schváleno k proplacení (' + s.nove.length + ', ' + kc(soucet) + ')', htmlBody: html, name: 'LUX Koupelny' });
  s.nove.forEach(i => dk.getRange(i + 2, DK.OZNAMENO).setValue(ted));
  log.appendRow([ted, [...new Set(s.nove.map(i => String(data[i][DK.KDO - 1])))].join(', '), email, 'Schváleno k proplacení: ' + s.nove.map(i => data[i][DK.DOKLAD - 1]).join(', '),
    s.nove.length, Math.round(soucet * 100) / 100]);
  vysledek.odeslano = 1;
  if (vysledek.odeslano) prepocitejMesice_(ss);
  return vysledek;
}

function emailyOdesilatelu_(ss) {
  const sh = ss.getSheetByName(LIST_ODESILATELE);
  const m = {};
  if (!sh || sh.getLastRow() < 2) return m;
  sh.getRange(2, 1, sh.getLastRow() - 1, OD.EMAIL).getValues().forEach(r => {
    // Může být víc e-mailů oddělených čárkou (např. zástup při nemoci nebo dovolené)
    const e = String(r[OD.EMAIL - 1] || '').split(/[\s,;]+/).filter(x => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x)).join(', ');
    if (String(r[OD.JMENO - 1]).trim() && e) m[String(r[OD.JMENO - 1]).trim()] = e;
  });
  return m;
}

// ============================================================================
// DATA PRO APLIKACE (účetní, správa)
// ============================================================================
/** Údaje ze zpracování podle čísla dokladu (pro přehled účetní). */
function dokladyProPrehled_(ss) {
  const dk = pripravListDoklady_(ss);
  const tz = Session.getScriptTimeZone();
  const m = {};
  if (!dk || dk.getLastRow() < 2) return m;
  const od = Math.max(2, dk.getLastRow() - 1999);
  const fd = d => d instanceof Date ? Utilities.formatDate(d, tz, 'yyyy-MM-dd') : '';
  dk.getRange(od, 1, dk.getLastRow() - od + 1, DK_HLAVICKA.length).getValues().forEach(r => {
    m[String(r[DK.DOKLAD - 1])] = {
      druh: klicDruhu_(r[DK.DRUH - 1]), datum: fd(r[DK.DATUM - 1]), splatnost: fd(r[DK.SPLATNOST - 1]),
      dodavatel: String(r[DK.DODAVATEL - 1]), ico: String(r[DK.ICO - 1]), cislo: String(r[DK.CISLO - 1]), vs: String(r[DK.VS - 1]),
      popis: String(r[DK.POPIS - 1]), castka: typeof r[DK.CASTKA - 1] === 'number' ? r[DK.CASTKA - 1] : null,
      mena: menaKod_(r[DK.MENA - 1]), zauctovano: fd(r[DK.ZAUCTOVANO - 1]), uhrada: String(r[DK.UHRADA - 1]), citelnost: String(r[DK.CITELNOST - 1]),
      upozorneni: String(r[DK.UPOZORNENI - 1]), zavaznost: Number(r[DK.ZAVAZNOST - 1]) || 0,
      kontrola: r[DK.KONTROLA - 1] === 'Zkontrolováno', vraceno: r[DK.KONTROLA - 1] === 'Vráceno', kontrolaDne: fd(r[DK.KONTROLA_DNE - 1]), oznameno: fd(r[DK.OZNAMENO - 1]),
      soubor: String(r[DK.SOUBOR - 1]), original: String(r[DK.ORIGINAL - 1]), poznUcetni: String(r[DK.POZN_UCETNI - 1]),
      zpracovani: String(r[DK.STAV - 1]),
      odberatel: String(r[DK.ODBERATEL - 1] || ''), odbIco: String(r[DK.ODB_ICO - 1] || ''),
      duzp: fd(r[DK.DUZP - 1]), dic: String(r[DK.DIC - 1] || ''), ucet: String(r[DK.UCET - 1] || ''),
      dph: [DK.ZAKLAD21, DK.DPH21, DK.ZAKLAD12, DK.DPH12, DK.ZAKLAD0].map(c => typeof r[c - 1] === 'number' ? r[c - 1] : null),
      zaplaceno: fd(r[DK.ZAPLACENO - 1]), platba: String(r[DK.PLATBA - 1] || ''),
      prijeti: den_(r[DK.PRIJETI - 1] || r[DK.PRIJATO - 1]), zarazeni: zarazeni_(r), pozde: pozde_(r), davka: String(r[DK.DAVKA - 1] || ''),
      pdp: typeof r[DK.PDP - 1] === 'number' ? r[DK.PDP - 1] : null, neplatce: String(r[DK.NEPLATCE - 1] || ''),
    };
  });
  return m;
}

function historieOznameni_(ss) {
  const sh = ss.getSheetByName(LIST_OZNAMENI);
  if (!sh || sh.getLastRow() < 2) return [];
  const tz = Session.getScriptTimeZone();
  const od = Math.max(2, sh.getLastRow() - 299);
  return sh.getRange(od, 1, sh.getLastRow() - od + 1, 6).getValues().reverse().map(r => ({
    cas: r[0] instanceof Date ? Utilities.formatDate(r[0], tz, 'd.M.yyyy H:mm') : '', kdo: r[1], email: r[2],
    doklady: r[3], pocet: r[4], castka: r[5] }));
}

function stavAi_() {
  const props = PropertiesService.getScriptProperties();
  const s = { klic: !!props.getProperty('GEMINI_KLIC'), model: aktualniModel_(),
    ceka: 0, hotovo: 0, chyby: 0, posledniChyba: props.getProperty('AI_POSLEDNI_CHYBA') || '' };
  const dk = SpreadsheetApp.openById(prop_('SPREADSHEET_ID')).getSheetByName(LIST_DOKLADY);
  if (dk && dk.getLastRow() > 1) dk.getRange(2, DK.STAV, dk.getLastRow() - 1, 1).getValues().forEach(r => {
    const t = String(r[0]);
    if (t === 'Hotovo' || t === 'Duplicita') s.hotovo++; else if (t.indexOf('Chyba') === 0) s.chyby++; else if (t) s.ceka++;
  });
  return s;
}

/** Uloží a ověří klíč Gemini, založí časovače. */
/** Nejnovější model „gemini-X.Y-flash-lite“ (bez preview), který umí generateContent. */
function nejlepsiModel_(klic, nechci) {
  const r = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000', {
    headers: { 'x-goog-api-key': klic }, muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) return '';
  const verze = n => Number((/gemini-(\d+(?:\.\d+)?)-flash-lite$/.exec(n) || [, 0])[1]);
  const modely = (JSON.parse(r.getContentText()).models || [])
    .filter(m => (m.supportedGenerationMethods || []).indexOf('generateContent') >= 0)
    .map(m => String(m.name).replace(/^models\//, ''))
    .filter(n => verze(n) > 0 && n !== nechci)
    .sort((a, b) => verze(b) - verze(a));
  return modely[0] || '';
}

/** Vrátí '' když klíč funguje, jinak popis chyby od Gemini. */
function testKlice_(klic) {
  const r = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1', {
    headers: { 'x-goog-api-key': klic }, muteHttpExceptions: true });
  if (r.getResponseCode() === 200) return '';
  let zprava = r.getContentText();
  try { zprava = JSON.parse(zprava).error.message; } catch (e) { /* text */ }
  return 'Gemini ' + r.getResponseCode() + ' – ' + String(zprava).slice(0, 200);
}

function ulozKlicAi_(klic) {
  klic = String(klic || '').trim();
  if (!/^[A-Za-z0-9_.-]{20,}$/.test(klic)) throw new Error('Vložte celý klíč z aistudio.google.com (bez mezer).');
  const chyba = testKlice_(klic);
  if (chyba) throw new Error('Klíč nefunguje: ' + chyba);
  const props = PropertiesService.getScriptProperties();
  props.setProperty('GEMINI_KLIC', klic);
  props.deleteProperty('AI_POSLEDNI_CHYBA');
  zalozCasovace_();
  naplanujZpracovani_();
}

/** Doklady s chybou zpracování zařadí znovu do fronty. */
function znovuZpracovat_() {
  const dk = SpreadsheetApp.openById(prop_('SPREADSHEET_ID')).getSheetByName(LIST_DOKLADY);
  if (dk && dk.getLastRow() > 1) {
    const r = dk.getRange(2, DK.STAV, dk.getLastRow() - 1, 1);
    const v = r.getValues();
    const p = dk.getRange(2, DK.POKUSY, v.length, 1).getValues();
    v.forEach((x, i) => { if (String(x[0]).indexOf('Chyba') === 0) { x[0] = 'Čeká'; p[i][0] = 0; } });
    r.setValues(v); dk.getRange(2, DK.POKUSY, v.length, 1).setValues(p);
  }
  naplanujZpracovani_();
}

// ============================================================================
// LISTY
// ============================================================================
function pripravListDoklady_(ss) {
  let sh = ss.getSheetByName(LIST_DOKLADY);
  if (sh) {
    // Starší list bez nových sloupců (např. Zaúčtováno): doplnit
    if (sh.getMaxColumns() < DK_HLAVICKA.length) sh.insertColumnsAfter(sh.getMaxColumns(), DK_HLAVICKA.length - sh.getMaxColumns());
    if (!sh.getRange(1, DK_HLAVICKA.length).getValue()) {
      sh.getRange(1, 1, 1, DK_HLAVICKA.length).setValues([DK_HLAVICKA]);
      [DK.ZAUCTOVANO, DK.PRIJETI].forEach(c => sh.getRange(2, c, sh.getMaxRows() - 1, 1).setNumberFormat('d.M.yyyy'));
      [DK.DAVKA, DK.MISTO, DK.DOD_ADRESA, DK.OVERENI].forEach(c => sh.getRange(2, c, sh.getMaxRows() - 1, 1).setNumberFormat('@'));
    }
    return sh;
  }
  sh = ss.insertSheet(LIST_DOKLADY);
  if (sh.getMaxColumns() < DK_HLAVICKA.length) sh.insertColumnsAfter(sh.getMaxColumns(), DK_HLAVICKA.length - sh.getMaxColumns());
  sh.getRange(1, 1, 1, DK_HLAVICKA.length).setValues([DK_HLAVICKA])
    .setFontWeight('bold').setBackground('#13253d').setFontColor('#ffffff').setWrap(true);
  sh.setFrozenRows(1); sh.setFrozenColumns(1);
  const n = sh.getMaxRows() - 1;
  sh.getRange(2, DK.PRIJATO, n, 1).setNumberFormat('d.M.yyyy H:mm');
  [DK.DATUM, DK.SPLATNOST, DK.KONTROLA_DNE, DK.OZNAMENO, DK.ZAUCTOVANO, DK.DUZP, DK.ZAPLACENO, DK.PRIJETI].forEach(c => sh.getRange(2, c, n, 1).setNumberFormat('d.M.yyyy'));
  [DK.DAVKA, DK.MISTO, DK.DOD_ADRESA, DK.OVERENI].forEach(c => sh.getRange(2, c, n, 1).setNumberFormat('@'));
  sh.getRange(2, DK.CASTKA, n, 1).setNumberFormat('#,##0.00');
  sh.getRange(2, DK.ICO, n, 1).setNumberFormat('@'); sh.getRange(2, DK.VS, n, 1).setNumberFormat('@');
  sh.setColumnWidth(DK.DODAVATEL, 180); sh.setColumnWidth(DK.POPIS, 220); sh.setColumnWidth(DK.UPOZORNENI, 260);
  sh.hideColumns(DK.POKUSY, 2);
  // Barvy podle závažnosti a kontroly (pravidla platí i pro ruční úpravy v tabulce)
  const cely = sh.getRange(2, 1, n, DK_HLAVICKA.length);
  sh.setConditionalFormatRules([
    SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied('=$Z2=2').setBackground('#f8d7d4').setRanges([cely]).build(),
    SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied('=$Z2=1').setBackground('#fde9c8').setRanges([cely]).build(),
    SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied('=$Q2="Zkontrolováno"').setBackground('#dcefdc').setRanges([cely]).build(),
    SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied('=AND($A2<>"";$X2<>"Hotovo")').setFontColor('#8a8a8a').setRanges([cely]).build(),
  ]);
  return sh;
}

function pripravListPolozky_(ss) {
  let sh = ss.getSheetByName(LIST_POLOZKY);
  if (sh) return sh;
  sh = ss.insertSheet(LIST_POLOZKY);
  sh.getRange(1, 1, 1, 7).setValues([['Doklad', 'Odesílatel', 'Datum dokladu', 'Dodavatel', 'Položka', 'Množství', 'Cena vč. DPH']])
    .setFontWeight('bold').setBackground('#13253d').setFontColor('#ffffff');
  sh.setFrozenRows(1);
  sh.getRange(2, 3, sh.getMaxRows() - 1, 1).setNumberFormat('d.M.yyyy');
  sh.getRange(2, 7, sh.getMaxRows() - 1, 1).setNumberFormat('#,##0.00');
  sh.setColumnWidth(5, 300);
  return sh;
}

function pripravListOznameni_(ss) {
  let sh = ss.getSheetByName(LIST_OZNAMENI);
  if (sh) return sh;
  sh = ss.insertSheet(LIST_OZNAMENI);
  sh.getRange(1, 1, 1, 6).setValues([['Odesláno', 'Odesílatel', 'E-mail', 'Doklady', 'Počet', 'Částka vč. DPH']])
    .setFontWeight('bold').setBackground('#13253d').setFontColor('#ffffff');
  sh.setFrozenRows(1);
  sh.getRange(2, 1, sh.getMaxRows() - 1, 1).setNumberFormat('d.M.yyyy H:mm');
  sh.getRange(2, 6, sh.getMaxRows() - 1, 1).setNumberFormat('#,##0.00');
  return sh;
}

// ============================================================================
// POMOCNÉ
// ============================================================================
function idZOdkazu_(url) {
  const m = /\/d\/([A-Za-z0-9_-]{10,})/.exec(String(url || '')) || /[?&]id=([A-Za-z0-9_-]{10,})/.exec(String(url || ''));
  return m ? m[1] : '';
}

/** „2026-12-09“ (nebo „9.12.2026“) → Date v poledne (bez posunu časového pásma). */
function datumZTextu_(t) {
  t = String(t || '').trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(t);
  if (m) return platneDatum_(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})/.exec(t);
  if (m) return platneDatum_(+m[3], +m[2], +m[1]);
  return null;
}

function platneDatum_(r, m, d) {
  if (r < 2000 || r > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const x = new Date(r, m - 1, d, 12);
  return x.getMonth() === m - 1 ? x : null;
}

// ============================================================================
// VRÁCENÍ DOKLADU ODESÍLATELI A DUPLICITY
// ============================================================================
function radekDokladu_(dk, doklad) {
  if (dk.getLastRow() < 2) throw new Error('Doklad nenalezen.');
  const i = dk.getRange(2, DK.DOKLAD, dk.getLastRow() - 1, 1).getValues().findIndex(r => String(r[0]) === String(doklad));
  if (i < 0) throw new Error('Doklad nenalezen.');
  return i + 2;
}

/**
 * Komu patří vrácený doklad: jen člověk, který ho poslal (sloupec Posílá), nikdy ostatní z organizace.
 * Když odesílatel e-mail nemá nebo není známý, použije se jen společná adresa organizace (nepatří žádnému z lidí).
 */
function odesilatelDokladu_(ss, r) {
  const kdo = String(r[DK.KDO - 1]).trim();
  const jmeno = String(r[DK.POSILA - 1] || '').replace(/\s+/g, ' ').trim();
  const v = { jmeno, email: '', odkaz: '', vSeznamu: false };
  const sh = ss.getSheetByName(LIST_ODESILATELE);
  if (!sh || sh.getLastRow() < 2) return v;
  const org = sh.getRange(2, 1, sh.getLastRow() - 1, OD.OSOBY).getValues().find(x => String(x[OD.JMENO - 1]).trim() === kdo);
  if (!org) return v;
  const osoby = nactiOsobyZTextu_(org[OD.OSOBY - 1]);
  const osoba = jmeno ? osoby.find(o => o.jmeno.toLowerCase() === jmeno.toLowerCase()) : null;
  const lidi = osoby.map(o => o.email.toLowerCase()).filter(Boolean);
  const spolecne = String(org[OD.EMAIL - 1] || '').split(/[\s,;]+/)
    .filter(x => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x) && lidi.indexOf(x.toLowerCase()) < 0);
  v.vSeznamu = !!osoba;
  v.email = (osoba && osoba.email) || spolecne.join(', ');
  if (org[OD.AKTIVNI - 1] === true && osoba) v.odkaz = odkazOsoby_(osoba);   // vypnuté organizaci by odkaz nefungoval
  if (!osoba && typeof JMENO_BOSS !== 'undefined' && jmeno === JMENO_BOSS) {   // poslal Kolja z LUX BIG BOSS
    v.email = PropertiesService.getScriptProperties().getProperty('KLIENT_EMAIL') || v.email;
    v.odkaz = odkazRozcestniku_();
  }
  return v;
}

/** Účetní vrátí nečitelný / nesmyslný doklad odesílateli: e-mail s důvodem a dokladem v příloze. */
function vratitDoklad_(p) {
  const duvod = String(p.duvod || '').trim().slice(0, 500);
  if (!duvod) throw new Error('Napište důvod vrácení.');
  const ss = SpreadsheetApp.openById(prop_('SPREADSHEET_ID'));
  const dk = pripravListDoklady_(ss);
  const radek = radekDokladu_(dk, p.doklad);
  const r = dk.getRange(radek, 1, 1, DK_HLAVICKA.length).getValues()[0];
  nesmiBytUzavreny_(r);
  const kdo = String(r[DK.KDO - 1]);
  const od = odesilatelDokladu_(ss, r);
  const email = od.email;
  if (!email && od.vSeznamu) throw new Error('Odesílatel ' + od.jmeno + ' nemá vyplněný e-mail. Doplní ho Kolja v LUX BIG BOSS → Zakázky a lidé (poslat odkaz), potom doklad vraťte.');
  const tz = Session.getScriptTimeZone();
  const esc = t => String(t == null ? '' : t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const prilohy = [];
  try {
    const f = DriveApp.getFileById(idZOdkazu_(r[DK.SOUBOR - 1]) || idZOdkazu_(r[DK.ORIGINAL - 1]));
    if (f.getSize() < 20 * 1024 * 1024) prilohy.push(f.getBlob());
  } catch (e) { /* bez přílohy */ }
  const kdy = r[DK.PRIJATO - 1] instanceof Date ? Utilities.formatDate(r[DK.PRIJATO - 1], tz, 'd. M. yyyy H:mm') : '';
  const html = '<div style="font-family:Arial,sans-serif;color:#13253d"><p>Ahoj,</p>' +
    '<p><b>vracím Ti doklad ' + esc(r[DK.DOKLAD - 1]) + '</b>' + (kdy ? ' (odeslaný ' + kdy + ')' : '') + ' ke kontrole.</p>' +
    '<p style="background:#fde9c8;padding:10px;border-radius:6px"><b>Důvod:</b> ' + esc(duvod) + '</p>' +
    (r[DK.DODAVATEL - 1] || typeof r[DK.CASTKA - 1] === 'number' ? '<p>' + esc(r[DK.DODAVATEL - 1]) + (typeof r[DK.CASTKA - 1] === 'number' ? ' · ' + r[DK.CASTKA - 1] + ' Kč' : '') + '</p>' : '') +
    '<p>' + (prilohy.length ? 'Doklad je v příloze. ' : '') + 'Prosím pošli ho znovu (čitelně) přes aplikaci LUX Doklady, nebo napiš na <a href="mailto:info@luxkoupelny.com">info@luxkoupelny.com</a>.</p>' +
    (od.odkaz ? '<p style="margin:22px 0"><a href="' + esc(od.odkaz) + '" style="background:#ba9344;color:#fff;text-decoration:none;padding:14px 22px;border-radius:10px;font-weight:bold;display:inline-block">📷 Otevřít aplikaci LUX Doklady</a></p>' : '') +
    '<p>Díky<br>' + esc(podpis_('PODPIS_DOKLADY', 'Dalibor')) + '</p>' +
    '<p style="color:#666;font-size:12px;margin-top:28px">Zpráva je odeslána automaticky z aplikace LUX Doklady.</p></div>';
  if (email) MailApp.sendEmail({ to: email, subject: 'Vrácený doklad ' + r[DK.DOKLAD - 1] + ' – ' + duvod.slice(0, 60), htmlBody: html,
    name: 'LUX Koupelny', attachments: prilohy });
  const ted = new Date();
  r[DK.KONTROLA - 1] = 'Vráceno'; r[DK.KONTROLA_DNE - 1] = ted; r[DK.ZAVAZNOST - 1] = 2;
  r[DK.POZN_UCETNI - 1] = ('Vráceno ' + Utilities.formatDate(ted, tz, 'd. M.') + (email ? '' : ' (e-mail neposlán, odesílatel není známý)') + ': ' + duvod + (r[DK.POZN_UCETNI - 1] ? ' | ' + r[DK.POZN_UCETNI - 1] : '')).slice(0, 500);
  dk.getRange(radek, 1, 1, DK_HLAVICKA.length).setValues([r]);
  pripravListOznameni_(ss).appendRow([ted, kdo, email || '(neposláno)', 'VRÁCENO ' + r[DK.DOKLAD - 1] + ': ' + duvod.slice(0, 200), 1,
    typeof r[DK.CASTKA - 1] === 'number' ? r[DK.CASTKA - 1] : '']);
  mesiceZastarale_();
  naplanujSrovnani_();
}

/** Účetní: doklad není duplicita → zpět mezi doklady (soubory zpět do složky podle stavu); u „Možná duplicita“ jen zruší upozornění. */
function neniDuplicita_(p) {
  const ss = SpreadsheetApp.openById(prop_('SPREADSHEET_ID'));
  const dk = pripravListDoklady_(ss);
  const radek = radekDokladu_(dk, p.doklad);
  const r = dk.getRange(radek, 1, 1, DK_HLAVICKA.length).getValues()[0];
  if (r[DK.STAV - 1] !== 'Duplicita' && r[DK.STAV - 1] !== 'Hotovo') return;
  r[DK.STAV - 1] = 'Hotovo';
  r[DK.NENI_DUP - 1] = new Date();
  const zbyle = String(r[DK.UPOZORNENI - 1] || '').split('; ').filter(t => t && t.indexOf('Duplicita') !== 0 && t.indexOf('Možná duplicita') !== 0);
  r[DK.UPOZORNENI - 1] = zbyle.join('; ');
  if (!zbyle.some(t => !RE_JEN_POZNAMKA.test(t))) r[DK.ZAVAZNOST - 1] = 0;
  dk.getRange(radek, 1, 1, DK_HLAVICKA.length).setValues([r]);
  mesiceZastarale_();
  naplanujSrovnani_();
}

/** Účetní: „Možná duplicita“ je opravdu duplicita → vyřadit (soubory do složky Duplicity, mimo součty). */
function jeDuplicita_(p) {
  const ss = SpreadsheetApp.openById(prop_('SPREADSHEET_ID'));
  const dk = pripravListDoklady_(ss);
  const radek = radekDokladu_(dk, p.doklad);
  const r = dk.getRange(radek, 1, 1, DK_HLAVICKA.length).getValues()[0];
  if (r[DK.STAV - 1] !== 'Hotovo') return;
  nesmiBytUzavreny_(r);
  const m = /Možná duplicita s (D\d+)/.exec(String(r[DK.UPOZORNENI - 1] || ''));
  const puvodni = (m && m[1]) || String(p.puvodni || '');
  const texty = String(r[DK.UPOZORNENI - 1] || '').split('; ').filter(t => t && t.indexOf('Možná duplicita') !== 0);
  texty.push('Duplicita – stejný doklad už je jako ' + (puvodni || '?') + ', vyřazeno do složky Duplicity');
  r[DK.UPOZORNENI - 1] = texty.join('; ');
  r[DK.STAV - 1] = 'Duplicita';
  r[DK.NENI_DUP - 1] = '';
  dk.getRange(radek, 1, 1, DK_HLAVICKA.length).setValues([r]);
  mesiceZastarale_();
  naplanujSrovnani_();
}

/** Kód měny: Kč, KČ, Kc, prázdné → CZK; € → EUR. */
function menaKod_(m) {
  const t = String(m || '').trim().toUpperCase();
  if (!t || /^(KČ|KC|CZK|CZ|,-)/.test(t)) return 'CZK';
  if (t.indexOf('€') >= 0 || t === 'EURO') return 'EUR';
  if (t.indexOf('$') >= 0) return 'USD';
  return t.replace(/[^A-Z]/g, '').slice(0, 3) || 'CZK';
}

// ============================================================================
// ZAŘAZENÍ PODLE DATA, DÁVKY DO POHODY A ZAÚČTOVÁNÍ
// Zařazení (rok, měsíc, datum odpočtu/doručení) = pozdější z DUZP (jinak data dokladu) a data přijetí.
// Pozdě doručený doklad tak nespadne do období, za které už je podané přiznání; DUZP jde do POHODY jako Datum KH DPH.
// ============================================================================
function den_(d) { return d instanceof Date ? Utilities.formatDate(d, Session.getScriptTimeZone(), 'yyyy-MM-dd') : ''; }

function zarazeni_(r) {
  const plneni = den_(r[DK.DUZP - 1]) || den_(r[DK.DATUM - 1]), prijeti = den_(r[DK.PRIJETI - 1]) || den_(r[DK.PRIJATO - 1]);
  return plneni > prijeti ? plneni : prijeti;
}

/** Doručeno až v jiném měsíci, než je DUZP (datum dokladu). */
function pozde_(r) {
  const plneni = den_(r[DK.DUZP - 1]) || den_(r[DK.DATUM - 1]);
  return !!plneni && zarazeni_(r).slice(0, 7) > plneni.slice(0, 7);
}

/** Nerozhodnutá možná duplicita (u vyřešeného upozornění už účetní rozhodla). */
function moznaDuplicita_(r) {
  const t = String(r[DK.UPOZORNENI - 1] || '');
  return !/^Vyřešeno: /.test(t) && t.split('; ').some(x => x.indexOf('Možná duplicita') === 0);
}

/** Doklad v dávce nebo zaúčtovaný se nesmí měnit, vracet ani vyřazovat. */
function nesmiBytUzavreny_(r) {
  if (r[DK.ZAUCTOVANO - 1]) throw new Error('Doklad ' + r[DK.DOKLAD - 1] + ' je zaúčtovaný, nejde změnit.');
  if (r[DK.DAVKA - 1]) throw new Error('Doklad ' + r[DK.DOKLAD - 1] + ' je v dávce do POHODY, nejde změnit. Dávku může zrušit Vít.');
}

/** Roky, do kterých aplikace nic nepřidá (roky před 2026 vždy). */
function rokyUzavrene_() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('ROKY_UZAVRENE') || '[]').map(Number); } catch (e) { return []; }
}
function jeRokUzavreny_(rok) { return Number(rok) < 2026 || rokyUzavrene_().indexOf(Number(rok)) >= 0; }
function nastavRok_(rok, uzavrit) {
  rok = Number(rok);
  if (!(rok >= 2026 && rok <= 2100)) throw new Error('Neplatný rok.');
  if (uzavrit) {
    const ss = SpreadsheetApp.openById(prop_('SPREADSHEET_ID')), dk = pripravListDoklady_(ss);
    const v = dk.getLastRow() > 1 ? dk.getRange(2, 1, dk.getLastRow() - 1, DK_HLAVICKA.length).getValues() : [];
    if (v.some(r => r[DK.DAVKA - 1] && !r[DK.ZAUCTOVANO - 1] && zarazeni_(r).slice(0, 4) === String(rok))) throw new Error('Rok ' + rok + ' má nepotvrzenou dávku do POHODY. Nejdřív ji potvrďte nebo zrušte.');
  }
  const r = rokyUzavrene_().filter(x => x !== rok);
  if (uzavrit) r.push(rok);
  PropertiesService.getScriptProperties().setProperty('ROKY_UZAVRENE', JSON.stringify(r.sort()));
}

/** Proč doklad nejde zaúčtovat (prázdné = jde). */
function procNezauctovat_(r) {
  if (!prop_('OSTRY_PROVOZ', true)) return 'aplikace ještě není vynulovaná pro ostrý provoz';
  if (String(r[DK.STAV - 1]) !== 'Hotovo') return 'není zpracovaný';
  if (r[DK.KONTROLA - 1] !== 'Zkontrolováno') return 'není zkontrolovaný';
  if (moznaDuplicita_(r)) return 'možná duplicita';
  if (r[DK.ZAUCTOVANO - 1]) return 'už je zaúčtovaný';
  if (r[DK.DAVKA - 1]) return 'už je v dávce';
  const z = zarazeni_(r);
  if (z > den_(new Date())) return 'DUZP v budoucnu';
  if (jeRokUzavreny_(z.slice(0, 4))) return 'rok ' + z.slice(0, 4) + ' je uzavřený';
  return '';
}

function radkyDokladu_(dk, podminka) {
  if (dk.getLastRow() < 2) return [];
  return dk.getRange(2, 1, dk.getLastRow() - 1, DK_HLAVICKA.length).getValues().map((r, i) => ({ r, radek: i + 2 })).filter(x => x.r[DK.DOKLAD - 1] && podminka(x.r));
}

/** Nová dávka exportu: buď celá, nebo nic. Doklady jen jednoho roku. Vrátí označení dávky. */
function vytvorDavku_(doklady) {
  const dk = pripravListDoklady_(SpreadsheetApp.openById(prop_('SPREADSHEET_ID')));
  const chci = new Set(doklady.map(String));
  const radky = radkyDokladu_(dk, r => chci.has(String(r[DK.DOKLAD - 1])));
  if (!radky.length || radky.length !== chci.size) throw new Error('Seznam dokladů se mezitím změnil. Dejte ↻ Obnovit a zkuste to znovu.');
  const vady = radky.map(({ r }) => [r[DK.DOKLAD - 1], procNezauctovat_(r)]).filter(x => x[1]);
  if (vady.length) throw new Error('Dávka nevznikla: ' + vady.slice(0, 5).map(x => x[0] + ' (' + x[1] + ')').join(', '));
  if (new Set(radky.map(({ r }) => zarazeni_(r).slice(0, 4))).size > 1) throw new Error('Jedna dávka smí obsahovat jen doklady jednoho roku.');
  const davka = 'LUX ' + Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm:ss');
  radky.forEach(({ radek }) => dk.getRange(radek, DK.DAVKA).setNumberFormat('@').setValue(davka));
  return davka;
}

/** Import do POHODY prošel → doklady dávky jsou zaúčtované, soubory se přesunou do <rok>/ZAÚČTOVANÉ/<měsíc>. */
function potvrdDavku_(davka) {
  const dk = pripravListDoklady_(SpreadsheetApp.openById(prop_('SPREADSHEET_ID')));
  const radky = radkyDokladu_(dk, r => davka && String(r[DK.DAVKA - 1]) === String(davka) && !r[DK.ZAUCTOVANO - 1]);
  if (!radky.length) throw new Error('Dávka nenalezena. Dejte ↻ Obnovit.');
  zauctujRadky_(dk, radky);
}

function zauctujRadky_(dk, radky) {
  // Nejdřív ověřit, že do složek jde zapisovat – jinak se nezaúčtuje nic
  new Set(radky.map(({ r }) => zarazeni_(r).slice(0, 7).replace('-', '/'))).forEach(slozkaStavu_);
  const ted = new Date();
  radky.forEach(({ radek }) => dk.getRange(radek, DK.ZAUCTOVANO).setValue(ted));
  naplanujSrovnani_();
}

function zrusDavku_(davka) {
  const dk = pripravListDoklady_(SpreadsheetApp.openById(prop_('SPREADSHEET_ID')));
  radkyDokladu_(dk, r => davka && String(r[DK.DAVKA - 1]) === String(davka) && !r[DK.ZAUCTOVANO - 1])
    .forEach(({ radek }) => dk.getRange(radek, DK.DAVKA).setValue(''));
}

/** Vít zaúčtuje jednotlivý doklad mimo dávku (zapsaný v POHODĚ ručně), nebo zaúčtování zruší (ok = false). */
function nastavZauctovani_(doklady, ok) {
  const dk = pripravListDoklady_(SpreadsheetApp.openById(prop_('SPREADSHEET_ID')));
  const chci = new Set(doklady.map(String));
  const radky = radkyDokladu_(dk, r => chci.has(String(r[DK.DOKLAD - 1])));
  if (ok) {
    const vady = radky.map(({ r }) => [r[DK.DOKLAD - 1], procNezauctovat_(r)]).filter(x => x[1]);
    if (vady.length) throw new Error('Nejde zaúčtovat: ' + vady.slice(0, 5).map(x => x[0] + ' (' + x[1] + ')').join(', '));
    zauctujRadky_(dk, radky);
    return radky.length;
  }
  radky.forEach(({ r }) => { if (r[DK.ZAUCTOVANO - 1] && jeRokUzavreny_(zarazeni_(r).slice(0, 4))) throw new Error('Rok ' + zarazeni_(r).slice(0, 4) + ' je uzavřený.'); });
  radky.filter(({ r }) => r[DK.ZAUCTOVANO - 1]).forEach(({ radek }) => { dk.getRange(radek, DK.ZAUCTOVANO).setValue(''); dk.getRange(radek, DK.DAVKA).setValue(''); });
  naplanujSrovnani_();
  return radky.length;
}

// ============================================================================
// SLOŽKY NA DISKU – soubory přesouvá jen aplikace podle stavu dokladu (odkazy na soubory se nemění)
//   složka aplikace: 1 Ke kontrole, 2 Schválené, Duplicity, Vrácené (pro všechny roky)
//   Můj disk / <rok> / ZAÚČTOVANÉ… / <měsíc>
// ============================================================================
const SLOZKY_STAVU = { kontrola: '1 Ke kontrole', schvalene: '2 Schválené', duplicity: 'Duplicity', vracene: 'Vrácené' };

function podslozka_(rodic, nazev, hledat) {
  const it = rodic.getFolders();
  while (it.hasNext()) { const f = it.next(); if (!f.isTrashed() && (hledat ? hledat(f.getName()) : f.getName() === nazev)) return f; }
  return rodic.createFolder(nazev);
}

/** Složka podle klíče: 'kontrola' | 'schvalene' | 'duplicity' | 'vracene' | '2027/01' (zaúčtované). ID se pamatuje, takže přejmenování nevadí. */
function slozkaStavu_(klic) {
  const props = PropertiesService.getScriptProperties();
  const koren = korenovaSlozka_();
  let mapa = {};
  try { mapa = JSON.parse(props.getProperty('SLOZKY_ID') || '{}'); } catch (e) { mapa = {}; }
  if (mapa.koren !== koren.getId()) mapa = { koren: koren.getId() };   // zvolena jiná složka aplikace
  if (mapa[klic]) { try { const f = DriveApp.getFolderById(mapa[klic]); if (!f.isTrashed()) return f; } catch (e) { /* smazaná → založit znovu */ } }
  let f;
  if (SLOZKY_STAVU[klic]) f = podslozka_(koren, SLOZKY_STAVU[klic]);
  else {
    const m = /^(\d{4})\/(\d{2})$/.exec(klic);
    if (!m) throw new Error('Neznámá složka ' + klic);
    if (jeRokUzavreny_(m[1])) throw new Error('Rok ' + m[1] + ' je uzavřený.');
    try {
      const rok = podslozka_(DriveApp.getRootFolder(), m[1]);
      const zauct = podslozka_(rok, 'ZAÚČTOVANÉ', n => /^ZAÚČTOVANÉ/i.test(n.normalize('NFC')));   // i „ZAÚČTOVANÉ - pouze pro čtení“
      f = podslozka_(zauct, m[2]);
    } catch (e) { throw new Error('Do složky ' + m[1] + ' / ZAÚČTOVANÉ na Disku nejde zapisovat (' + String(e.message || e).slice(0, 100) + '). Nic nebylo zaúčtováno.'); }
  }
  mapa[klic] = f.getId();
  props.setProperty('SLOZKY_ID', JSON.stringify(mapa));
  return f;
}

function mistoDokladu_(r) {
  if (r[DK.STAV - 1] === 'Duplicita') return 'duplicity';
  if (r[DK.KONTROLA - 1] === 'Vráceno') return 'vracene';
  if (r[DK.ZAUCTOVANO - 1]) return zarazeni_(r).slice(0, 7).replace('-', '/');
  return r[DK.KONTROLA - 1] === 'Zkontrolováno' ? 'schvalene' : 'kontrola';
}

/** Přesune soubory, které neleží tam, kam podle stavu patří. Co se nestihne nebo nepovede, zkusí příště (nejvýš 5×). */
function srovnejSlozky_(ss, limitMs) {
  if (!prop_('OSTRY_PROVOZ', true)) return false;   // před vynulováním se zkušební doklady nikam nepřesouvají
  const cache = CacheService.getScriptCache();
  if (cache.get('srovnani_bezi')) return false;
  cache.put('srovnani_bezi', '1', 330);
  const zacatek = Date.now();
  let zbyva = false;
  try {
    const dk = pripravListDoklady_(ss);
    const chyby = [];
    const kPresunu = radkyDokladu_(dk, r => {
      const st = String(r[DK.STAV - 1]);
      return (st === 'Hotovo' || st === 'Duplicita') && String(r[DK.MISTO - 1]) !== mistoDokladu_(r);   // rozpracované nechat být
    });
    for (const { r, radek } of kPresunu) {
      const cil = mistoDokladu_(r), m = /^chyba (\d+) (.*)$/.exec(String(r[DK.MISTO - 1]));
      const pokus = m && m[2] === cil ? Number(m[1]) : 0;
      if (pokus >= 5) { chyby.push(r[DK.DOKLAD - 1]); continue; }
      if (Date.now() - zacatek > limitMs) { zbyva = true; break; }
      let vysledek = cil;
      try {
        const slozka = slozkaStavu_(cil), idS = idZOdkazu_(r[DK.SOUBOR - 1]), idO = idZOdkazu_(r[DK.ORIGINAL - 1]);
        if (idS) DriveApp.getFileById(idS).moveTo(slozka);
        if (idO && idO !== idS) DriveApp.getFileById(idO).moveTo(podslozka_(slozka, 'originály'));
      } catch (e) { vysledek = 'chyba ' + (pokus + 1) + ' ' + cil; }
      // Stav se mohl mezitím změnit: zapsat jen umístění, a jen když řádek pořád patří tomuto dokladu
      if (String(dk.getRange(radek, DK.DOKLAD).getValue()) === String(r[DK.DOKLAD - 1])) dk.getRange(radek, DK.MISTO).setValue(vysledek);
    }
    PropertiesService.getScriptProperties().setProperty('SLOZKY_STAV', chyby.length ? 'Soubor se nepodařilo přesunout: ' + chyby.slice(0, 10).join(', ') : '');
  } finally { cache.remove('srovnani_bezi'); }
  return zbyva;
}

/** Spouští časovač krátce po změně stavu dokladu. */
function srovnatSlozky() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'srovnatSlozky').forEach(t => ScriptApp.deleteTrigger(t));
  if (srovnejSlozky_(SpreadsheetApp.openById(prop_('SPREADSHEET_ID')), 4 * 60 * 1000)) naplanujSrovnani_();
}
function naplanujSrovnani_() {
  try {
    if (ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'srovnatSlozky')) return;
    ScriptApp.newTrigger('srovnatSlozky').timeBased().after(10 * 1000).create();
  } catch (e) { /* přesune pravidelný běh každých 15 minut */ }
}

/** Účetní: vyřazené duplicity trvale smaže z evidence (listy) i z Disku. Jiné doklady nesmaže. */
function smazatDuplicity_(doklady) { return smazatDoklady_(doklady, r => r[DK.STAV - 1] === 'Duplicita'); }

/** Vrácený doklad zpět do evidence (zruší „Vráceno“). */
function obnovitVraceny_(p) {
  const ss = SpreadsheetApp.openById(prop_('SPREADSHEET_ID'));
  const dk = pripravListDoklady_(ss);
  if (dk.getLastRow() < 2) throw new Error('Doklad nenalezen.');
  const i = dk.getRange(2, DK.DOKLAD, dk.getLastRow() - 1, 1).getValues().findIndex(r => String(r[0]) === String(p.doklad));
  if (i < 0) throw new Error('Doklad nenalezen.');
  if (dk.getRange(i + 2, DK.KONTROLA).getValue() !== 'Vráceno') return;
  dk.getRange(i + 2, DK.KONTROLA).setValue('');
  dk.getRange(i + 2, DK.KONTROLA_DNE).setValue('');
  mesiceZastarale_();
  naplanujSrovnani_();
}

/**
 * Stopa po trvale smazaných dokladech (list Oznámení → LUX Účetní, záložka Odeslané e-maily): číslo, kdo a kdy ho poslal, důvod.
 * Zapisuje se PŘED smazáním: když se záznam nepovede, nic se nesmaže.
 */
function zapisSmazani_(ss, radky) {
  if (!radky.length) return;
  const tz = Session.getScriptTimeZone();
  const ted = new Date();
  const log = pripravListOznameni_(ss);
  const zaznamy = radky.map(r => {
    const duplicita = String(r[DK.UPOZORNENI - 1] || '').split('; ').find(t => t.indexOf('Duplicita') === 0);
    const vraceno = /^Vráceno [^:]*: ([^|]*)/.exec(String(r[DK.POZN_UCETNI - 1] || ''));
    const duvod = r[DK.STAV - 1] === 'Duplicita' ? String(duplicita || 'Duplicita').replace(/, vyřazeno do složky Duplicity$/, '')
      : 'vráceno: ' + (vraceno ? vraceno[1].trim() : 'důvod neuveden');
    const prijato = r[DK.PRIJATO - 1] instanceof Date ? Utilities.formatDate(r[DK.PRIJATO - 1], tz, 'd.M.yyyy H:mm') : '';
    return [ted, String(r[DK.KDO - 1]), '(trvale smazáno)',
      ['SMAZÁNO ' + r[DK.DOKLAD - 1], r[DK.POSILA - 1] ? 'poslal(a) ' + r[DK.POSILA - 1] : '', prijato ? 'přijato ' + prijato : '',
        String(r[DK.DODAVATEL - 1] || ''), duvod].filter(Boolean).join(' · ').slice(0, 500),
      1, typeof r[DK.CASTKA - 1] === 'number' ? r[DK.CASTKA - 1] : ''];
  });
  const od = log.getLastRow() + 1;
  const chybi = od + zaznamy.length - 1 - log.getMaxRows();
  if (chybi > 0) log.insertRowsAfter(log.getMaxRows(), chybi);
  log.getRange(od, 1, zaznamy.length, 6).setValues(zaznamy);
}

/** Smaže doklady z evidence i z Disku (jen ty, které splňují podmínku – duplicita, vrácený). */
function smazatDoklady_(doklady, podminka) {
  const ss = SpreadsheetApp.openById(prop_('SPREADSHEET_ID'));
  const dk = pripravListDoklady_(ss);
  if (dk.getLastRow() < 2) return 0;
  const hledane = new Set((doklady || []).map(String));
  const data = dk.getRange(2, 1, dk.getLastRow() - 1, DK_HLAVICKA.length).getValues();
  const smazat = [];
  data.forEach((r, i) => { if (hledane.has(String(r[DK.DOKLAD - 1])) && podminka(r)) smazat.push({ i, r }); });
  zapisSmazani_(ss, smazat.map(x => x.r));
  const auth = { method: 'delete', muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() } };
  smazat.forEach(({ r }) => {
    [r[DK.SOUBOR - 1], r[DK.ORIGINAL - 1]].map(idZOdkazu_).filter((id, k, a) => id && a.indexOf(id) === k)
      .forEach(id => UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files/' + id + '?supportsAllDrives=true', auth));
  });
  const cisla = new Set(smazat.map(x => String(x.r[DK.DOKLAD - 1])));
  smazat.map(x => x.i + 2).sort((a, b) => b - a).forEach(radek => dk.deleteRow(radek));
  [[LIST_PRIJEM, PR.DOKLAD], [LIST_POLOZKY, 1]].forEach(([nazev, sloupec]) => {
    const sh = ss.getSheetByName(nazev);
    if (!sh || sh.getLastRow() < 2) return;
    sh.getRange(2, sloupec, sh.getLastRow() - 1, 1).getValues()
      .map((v, i) => cisla.has(String(v[0])) ? i + 2 : 0).filter(Boolean).sort((a, b) => b - a)
      .forEach(radek => sh.deleteRow(radek));
  });
  return smazat.length;
}

/** Jednorázové opravy starších záznamů (spustí se samy při prvním otevření přehledu po aktualizaci). */
function migrace_(ss) {
  const props = PropertiesService.getScriptProperties();
  const verze = Number(props.getProperty('MIGRACE') || 0);
  if (verze >= 10) return;
  const dk = pripravListDoklady_(ss);
  if (verze < 1 && dk.getLastRow() > 1) {
    const rozsah = dk.getRange(2, 1, dk.getLastRow() - 1, DK_HLAVICKA.length);
    const data = rozsah.getValues();
    let zmena = false;
    data.forEach(r => {
      if (!r[DK.DOKLAD - 1]) return;
      // „Cizí měna (Kč)“ – AI vrátila Kč místo CZK
      const texty = String(r[DK.UPOZORNENI - 1] || '').split('; ').filter(Boolean);
      const ciste = texty.filter(t => { const m = /^Cizí měna \((.*)\)$/.exec(t); return !(m && menaKod_(m[1]) === 'CZK'); });
      const mena = r[DK.MENA - 1] === '' ? '' : menaKod_(r[DK.MENA - 1]);
      if (ciste.length !== texty.length || mena !== r[DK.MENA - 1]) {
        r[DK.UPOZORNENI - 1] = ciste.join('; ');
        r[DK.MENA - 1] = mena;
        if (!ciste.some(t => !RE_JEN_POZNAMKA.test(t)) && Number(r[DK.ZAVAZNOST - 1]) === 1) r[DK.ZAVAZNOST - 1] = 0;
        zmena = true;
      }
    });
    if (zmena) { rozsah.setValues(data); prepocitejMesice_(ss); }
  }
  props.setProperty('MIGRACE', '1');
  if (verze < 2) {
    kontrolaDuplicit_(ss);   // zpětná kontrola duplicit (i dokladů zpracovaných před novou kontrolou)
    props.setProperty('MIGRACE', '2');
  }
  // 3: nový druh „Platba kartou“ – dosavadní hotovostní doklady s úhradou Kartou se přeřadí
  if (dk.getLastRow() > 1) {
    const rozsah = dk.getRange(2, DK.DRUH, dk.getLastRow() - 1, DK.UHRADA - DK.DRUH + 1);
    const hodnoty = rozsah.getValues();
    let n = 0;
    hodnoty.forEach(r => { if (r[0] === DRUHY.hotovost && r[DK.UHRADA - DK.DRUH] === UHRADY.kartou) { r[0] = DRUHY.karta; n++; } });
    if (n) { rozsah.setValues(hodnoty); prepocitejMesice_(ss); }
  }
  props.setProperty('MIGRACE', '3');
  if (verze < 4 && dk.getLastRow() > 1) {
    // Upozornění na datum u dokladů, kterým účetní datum ručně opravila (dřív se nepřepočítalo)
    const rozsah = dk.getRange(2, 1, dk.getLastRow() - 1, DK_HLAVICKA.length);
    const data = rozsah.getValues();
    let zmena = false;
    data.forEach(r => {
      const pred = String(r[DK.UPOZORNENI - 1] || '');
      if (!/(^|; )(Datum v budoucnu|Doklad starší než rok)(;|$)/.test(pred)) return;
      prepocitejUpozorneni_(r, { datum: '' });
      if (String(r[DK.UPOZORNENI - 1]) !== pred) zmena = true;
    });
    if (zmena) rozsah.setValues(data);
  }
  props.setProperty('MIGRACE', '4');
  // 5: nová pravidla kontroly DPH a součtu položek – plané poplachy u už zpracovaných dokladů zmizí (zaúčtované se nemění)
  if (verze < 5 && dk.getLastRow() > 1) {
    const data = dk.getRange(2, 1, dk.getLastRow() - 1, DK_HLAVICKA.length).getValues();
    let zmena = false;
    data.forEach((r, i) => {
      if (!r[DK.DOKLAD - 1] || String(r[DK.STAV - 1]) !== 'Hotovo' || r[DK.ZAUCTOVANO - 1]) return;
      const sloupce = [DK.UPOZORNENI, DK.ZAVAZNOST, DK.DPH21, DK.DPH12];
      const pred = sloupce.map(c => r[c - 1]);
      prekontrolujDphRadku_(r);
      // Už schválenému dokladu bez upozornění na DPH se nové nepřidává
      if (r[DK.KONTROLA - 1] === 'Zkontrolováno' && !String(pred[0]).split('; ').some(t => RE_UPOZORNENI_DPH.test(t))) r[DK.UPOZORNENI - 1] = pred[0];
      if (!/^Vyřešeno: /.test(String(r[DK.UPOZORNENI - 1] || ''))) {
        r[DK.UPOZORNENI - 1] = String(r[DK.UPOZORNENI - 1] || '').split('; ').filter(t => {
          const m = /^Součet položek \((-?[\d.]+)\)/.exec(t);
          return t && !(m && typeof r[DK.CASTKA - 1] === 'number' && polozkySedi_(Number(m[1]), r[DK.CASTKA - 1], soucetZakladu_([DK.ZAKLAD21, DK.ZAKLAD12, DK.ZAKLAD0].map(c => r[c - 1]))));
        }).join('; ');
        // Závažnost se přepočítá jen u dokladů, kterým se upozornění změnilo (vrácené zůstávají červené)
        if (String(r[DK.UPOZORNENI - 1]) !== String(pred[0]) && r[DK.KONTROLA - 1] !== 'Vráceno') prepocitejUpozorneni_(r, {});
      }
      if (sloupce.some((c, k) => r[c - 1] !== pred[k])) zmena = true;
      sloupce.forEach((c, k) => { if (r[c - 1] !== pred[k]) dk.getRange(i + 2, c).setValue(r[c - 1]); });
    });
    if (zmena) mesiceZastarale_();
  }
  props.setProperty('MIGRACE', '5');
  // 6: příjemky odpadu s obrácenými rolemi – prohodit dodavatele a odběratele (zaúčtované se nemění)
  if (verze < 6 && dk.getLastRow() > 1) {
    const data = dk.getRange(2, 1, dk.getLastRow() - 1, DK_HLAVICKA.length).getValues();
    let zmena = false;
    data.forEach((r, i) => {
      if (String(r[DK.STAV - 1]) !== 'Hotovo' || r[DK.ZAUCTOVANO - 1]) return;
      const pred = String(r[DK.UPOZORNENI - 1] || '');
      if (!/jiné IČO odběratele/.test(pred)) return;
      const v = { popis: r[DK.POPIS - 1], dodavatel: r[DK.DODAVATEL - 1], ico: r[DK.ICO - 1], dodavatel_dic: r[DK.DIC - 1],
        odberatel: r[DK.ODBERATEL - 1], odberatel_ico: r[DK.ODB_ICO - 1] };
      if (!prohodRoleOdpadu_(v, organizaceOdesilatele_(ss, r[DK.KDO - 1]))) return;
      r[DK.DODAVATEL - 1] = v.dodavatel; r[DK.ICO - 1] = v.ico; r[DK.DIC - 1] = v.dodavatel_dic;
      r[DK.ODBERATEL - 1] = v.odberatel; r[DK.ODB_ICO - 1] = v.odberatel_ico;
      if (!/^Vyřešeno: /.test(pred)) {
        r[DK.UPOZORNENI - 1] = pred.split('; ').filter(t => t && !/^(Doklad je vystavený na jiné IČO|(Název|Adresa) odběratele|Chybí (IČO|název|adresa) odběratele)/.test(t)).join('; ');
        if (r[DK.KONTROLA - 1] !== 'Vráceno') prepocitejUpozorneni_(r, {});
      }
      [DK.DODAVATEL, DK.ICO, DK.DIC, DK.ODBERATEL, DK.ODB_ICO, DK.UPOZORNENI, DK.ZAVAZNOST].forEach(c => dk.getRange(i + 2, c).setValue(r[c - 1]));
      zmena = true;
    });
    if (zmena) mesiceZastarale_();
  }
  props.setProperty('MIGRACE', '6');
  // 9: DPH na 3 haléře, zaokrouhlení do 1 Kč jen jako poznámka, slevy u položek – znovu zkontrolovat nezaúčtované doklady
  if (verze < 9 && dk.getLastRow() > 1) {
    const data = dk.getRange(2, 1, dk.getLastRow() - 1, DK_HLAVICKA.length).getValues();
    let zmena = false;
    data.forEach((r, i) => {
      const pred = String(r[DK.UPOZORNENI - 1] || '');
      if (String(r[DK.STAV - 1]) !== 'Hotovo' || r[DK.ZAUCTOVANO - 1] || /^Vyřešeno: /.test(pred)) return;
      const vystrahy = t => t.split('; ').filter(x => RE_UPOZORNENI_DPH.test(x) && !RE_JEN_POZNAMKA.test(x)).length;
      const sloupce = [DK.UPOZORNENI, DK.ZAVAZNOST, DK.DPH21, DK.DPH12], stare = sloupce.map(c => r[c - 1]);
      prekontrolujDphRadku_(r);   // doplní i chybějící DPH
      if (r[DK.KONTROLA - 1] === 'Zkontrolováno' && vystrahy(String(r[DK.UPOZORNENI - 1])) > vystrahy(pred)) r[DK.UPOZORNENI - 1] = pred;   // schváleným se nová výstraha nepřidává
      if (String(r[DK.UPOZORNENI - 1]) !== pred && r[DK.KONTROLA - 1] !== 'Vráceno') prepocitejUpozorneni_(r, {});
      sloupce.forEach((c, k) => { if (r[c - 1] !== stare[k]) { dk.getRange(i + 2, c).setValue(r[c - 1]); zmena = true; } });
    });
    if (zmena) mesiceZastarale_();
  }
  props.setProperty('MIGRACE', '9');
  // 10: neplátci DPH – u nezaúčtovaných dokladů bez vyčíslené DPH podle registru ARES
  const cache = CacheService.getScriptCache();
  if (cache.get('neplatci_pozdeji')) return;
  if (dk.getLastRow() > 1) {
    const data = dk.getRange(2, 1, dk.getLastRow() - 1, DK_HLAVICKA.length).getValues();
    const kandidati = data.map((r, i) => ({ r, i })).filter(({ r }) => String(r[DK.STAV - 1]) === 'Hotovo' && !r[DK.ZAUCTOVANO - 1] && !r[DK.PDP - 1] && !r[DK.NEPLATCE - 1] &&
      icoPlatne_(icoZTextu_(r[DK.ICO - 1])) &&
      !/Sazba DPH .* – ověřit/.test(String(r[DK.UPOZORNENI - 1])) &&
      !maDph_([{ sazba: 21, zaklad: r[DK.ZAKLAD21 - 1], dan: r[DK.DPH21 - 1] }, { sazba: 12, zaklad: r[DK.ZAKLAD12 - 1], dan: r[DK.DPH12 - 1] }, { sazba: 0, zaklad: r[DK.ZAKLAD0 - 1] }], r[DK.CASTKA - 1]));
    const stavy = stavyDphAres_(kandidati.map(({ r }) => r[DK.ICO - 1]));
    let zmena = false, bezOdpovedi = false;
    kandidati.forEach(({ r, i }) => {
      const stav = stavy[icoZTextu_(r[DK.ICO - 1])];
      if (!stav) bezOdpovedi = true;
      if (stav !== 'neplatce') return;
      const pred = r.slice();
      r[DK.NEPLATCE - 1] = 'ARES';
      srovnejNeplatce_(r);
      prekontrolujDphRadku_(r);
      if (String(r[DK.UPOZORNENI - 1]) !== String(pred[DK.UPOZORNENI - 1]) && r[DK.KONTROLA - 1] !== 'Vráceno') prepocitejUpozorneni_(r, {});
      [DK.NEPLATCE, DK.PDP, DK.ZAKLAD21, DK.DPH21, DK.ZAKLAD12, DK.DPH12, DK.ZAKLAD0, DK.UPOZORNENI, DK.ZAVAZNOST]
        .forEach(c => { if (r[c - 1] !== pred[c - 1]) dk.getRange(i + 2, c).setValue(r[c - 1]); });
      zmena = true;
    });
    if (zmena) mesiceZastarale_();
    if (bezOdpovedi) { cache.put('neplatci_pozdeji', '1', 3600); return; }   // ARES neodpověděl, zkusí se za hodinu
  }
  props.setProperty('MIGRACE', '10');
}
