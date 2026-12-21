# Doklady LUX – příjem dokladů pro LUX Koupelny

Statické aplikace (GitHub Pages), adresa https://luxkoupelny.github.io/:

- `index.html` – **Doklady LUX**: odesílatel fotí doklady, nahrávají se přímo na Google Disk.
- `sprava.html` – **Správa LUX**: správa organizací, odesílatelů a nastavení.
- `ucetni.html` – **Doklady účetní**: přehled dokladů pro účetní organizaci.
- `zakazky.html` – **Zakázky**: Kolja zakládá zakázky a přiřazuje k nim odesílatele (odkaz s klíčem klienta).

Serverová část (`server/`) běží jako Google Apps Script vázaný na tabulku na účtu LUX Koupelny.
Repozitář neobsahuje žádná data ani hesla; přístup je řízen osobními odkazy, které vydává server.
