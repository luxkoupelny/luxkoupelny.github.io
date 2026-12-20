/* LUX Koupelny – kontrola čísla účtu (Doklady účetní i stránka K zaplacení). Samostatný soubor:
 * nová adresa se vždy stáhne ze sítě, nehrozí starší verze z paměti telefonu. */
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
