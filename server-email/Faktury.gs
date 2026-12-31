// VERZE 2026-12-31 11:45 · LUX Koupelny · Faktury.gs   (SAMOSTATNÝ projekt Apps Script „LUX Faktury z e-mailu“, nevkládat do projektu tabulky)
const VERZE_FAKTURY = '2026-12-31 11:45';
/**
 * LUX Koupelny – Faktury.gs
 * ----------------------------------------------------------------------------
 * Faktury došlé na faktury@luxkoupelny.cz (přeposílané do Gmailu luxkoupelny@gmail.com) uloží na Disk
 * do složky „1 Ke kontrole“. Odtud si je převezme aplikace stejně jako doklady vložené ručně.
 * Projekt je oddělený od serveru aplikace schválně: přístup k poště tak nemá veřejná webová aplikace.
 *
 *   zapnoutFaktury – spustit JEDNOU z editoru: povolí přístup, založí časovač a hned načte došlé faktury
 *   nacistFaktury  – spouští se samo každých 15 minut
 *   vypnoutFaktury – zruší časovač
 *
 * E-maily se nemažou ani neoznačují jako přečtené, jen dostanou štítek „LUX načteno“ nebo „LUX bez přílohy“.
 */
const UCET_LUX = 'luxkoupelny@gmail.com';
const ADRESA_FAKTUR = 'faktury@luxkoupelny.cz';            // kam píšou dodavatelé
const ADRESA_PREPOSLANI = 'luxkoupelny+faktury@gmail.com';   // kam schránka přeposílá
const SLOZKA_APLIKACE = '1LWz1HGfvYR2is3jlhChEvomszftF6XUi';   // „Aplikace LUX Koupelny“
const SLOZKA_KONTROLA = '1 Ke kontrole';
const DNU_ZPET = 14;
const MIN_OBRAZEK = 60 * 1024;   // menší obrázky jsou loga a podpisy

function zapnoutFaktury() {
  const ucet = Session.getEffectiveUser().getEmail();
  if (ucet.toLowerCase() !== UCET_LUX) throw new Error('Projekt patří pod účet ' + UCET_LUX + ', teď běží pod účtem ' + ucet + '. Nic se nezaplo.');
  slozkaKontrola_();
  vypnoutFaktury();
  ScriptApp.newTrigger('nacistFaktury').timeBased().everyMinutes(15).create();
  const v = nacistFaktury();
  Logger.log('ZAPNUTO. Účet ' + ucet + ', kontrola pošty každých 15 minut. Teď uloženo souborů: ' + (v ? v.souboru : 0) + ', e-mailů bez použitelné přílohy: ' + (v ? v.bezPrilohy : 0) + '.');
}

function vypnoutFaktury() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'nacistFaktury').forEach(t => ScriptApp.deleteTrigger(t));
}

function nacistFaktury() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return null;   // předchozí běh ještě pracuje
  const zacatek = Date.now(), v = { souboru: 0, bezPrilohy: 0 }, chyby = [];
  try {
    const props = PropertiesService.getScriptProperties();
    const slozka = slozkaKontrola_();
    const dotaz = '{deliveredto:' + ADRESA_PREPOSLANI + ' to:' + ADRESA_FAKTUR + ' cc:' + ADRESA_FAKTUR + '} newer_than:' + DNU_ZPET + 'd';
    // Přeposlané e-maily Gmail někdy zařadí do spamu; načtou se také, ale s upozorněním v poznámce
    [['', false], [' in:spam', true]].forEach(([navic, spam]) => {
      GmailApp.search(dotaz + navic, 0, 50).forEach(vlakno => {
        const zpravy = vlakno.getMessages().filter(z => !z.isDraft() && !z.isInTrash() && z.getFrom().toLowerCase().indexOf(UCET_LUX) < 0);
        const proFaktury = zpravy.filter(jeProFaktury_);
        (proFaktury.length ? proFaktury : zpravy).forEach(z => {
          if (Date.now() - zacatek > 4 * 60 * 1000) return;   // limit běhu skriptu, zbytek příště
          const klic = 'm_' + z.getId();
          const stav = JSON.parse(props.getProperty(klic) || '{}');
          if (stav.ok) return;
          try {
            const prilohy = z.getAttachments({ includeInlineImages: false, includeAttachments: true }).map(dokladZPrilohy_).filter(Boolean);
            const popis = 'E-mail od ' + z.getFrom().replace(/\s+/g, ' ').slice(0, 120) + ': ' + (z.getSubject() || 'bez předmětu').slice(0, 150) +
              (spam ? ' – POZOR, bylo ve spamu, ověřte odesílatele' : '');
            for (let i = stav.n || 0; i < prilohy.length; i++) {
              slozka.createFile(prilohy[i]).setDescription(popis);
              v.souboru++;
              props.setProperty(klic, JSON.stringify({ n: i + 1, t: Date.now() }));   // po přerušení se pokračuje další přílohou
            }
            if (!prilohy.length) v.bezPrilohy++;
            props.setProperty(klic, JSON.stringify({ ok: 1, t: Date.now() }));
            stitek_(vlakno, prilohy.length ? 'LUX načteno' : 'LUX bez přílohy');
          } catch (e) { chyby.push((z.getSubject() || 'bez předmětu') + ': ' + (e && e.message || e)); }
        });
      });
    });
    const vse = props.getProperties(), hranice = Date.now() - (DNU_ZPET + 30) * 864e5;
    Object.keys(vse).filter(k => k.indexOf('m_') === 0 && (JSON.parse(vse[k]).t || 0) < hranice).forEach(k => props.deleteProperty(k));
  } finally {
    lock.releaseLock();
  }
  if (chyby.length) throw new Error('Některé e-maily se nenačetly, zkusí se znovu: ' + chyby.join(' | ').slice(0, 800));   // Google o chybě pošle e-mail
  return v;
}

function jeProFaktury_(z) {
  const hlavicky = ['Delivered-To', 'X-Original-To', 'X-Forwarded-To', 'X-Forwarded-For'].map(h => { try { return z.getHeader(h); } catch (e) { return ''; } });
  const text = [z.getTo(), z.getCc()].concat(hlavicky).join(' ').toLowerCase();
  return text.indexOf(ADRESA_FAKTUR) >= 0 || text.indexOf(ADRESA_PREPOSLANI) >= 0;
}

/** PDF vždy, obrázek jen když je dost velký na fotku dokladu. Jiné přílohy (ISDOC, ZIP, Word) se nenačítají. */
function dokladZPrilohy_(p) {
  const nazev = String(p.getName() || ''), typ = String(p.getContentType() || '').toLowerCase();
  const pripona = (/\.([a-z0-9]+)$/i.exec(nazev) || [, ''])[1].toLowerCase();
  const OBRAZKY = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', heic: 'image/heic', heif: 'image/heif', webp: 'image/webp', tif: 'image/tiff', tiff: 'image/tiff' };
  let cil = '';
  if (pripona === 'pdf' || typ === 'application/pdf') cil = 'application/pdf';
  else if (OBRAZKY[pripona] && p.getSize() >= MIN_OBRAZEK) cil = OBRAZKY[pripona];
  if (!cil) return null;
  // Název začínající „_“ nebo končící „_upraveno.pdf“ aplikace považuje za svůj rozpracovaný soubor
  let cisty = nazev.replace(/^_+/, '').replace(/_upraveno(?=\.pdf$)/i, ' upraveno') || 'faktura';
  if (cil === 'application/pdf' && !/\.pdf$/i.test(cisty)) cisty += '.pdf';
  return p.copyBlob().setContentType(cil).setName(cisty);
}

function slozkaKontrola_() {
  const it = DriveApp.getFolderById(SLOZKA_APLIKACE).getFoldersByName(SLOZKA_KONTROLA);
  while (it.hasNext()) { const f = it.next(); if (!f.isTrashed()) return f; }
  throw new Error('Na Disku ve složce aplikace chybí složka „' + SLOZKA_KONTROLA + '“.');
}

function stitek_(vlakno, nazev) {
  try { vlakno.addLabel(GmailApp.getUserLabelByName(nazev) || GmailApp.createLabel(nazev)); } catch (e) { /* štítek je jen pro přehled */ }
}
