# LUX Doklady – příjem dokladů pro LUX Koupelny

Statické aplikace (GitHub Pages), adresa https://luxkoupelny.github.io/:

- `index.html` – **LUX Doklady**: odesílatel fotí doklady, nahrávají se přímo na Google Disk.
- `sprava.html` – **LUX ADMIN**: správa organizací, odesílatelů a nastavení.
- `ucetni.html` – **LUX Účetní**: kontrola a zpracování dokladů, platby, export do POHODY.
- `lux.html` (+ `lux-*.html`) – **LUX BIG BOSS**: Kolja posílá doklady, platí a spravuje zakázky a lidi.
- `platby.html`, `zakazky.html` – staré adresy, jen přesměrují na LUX BIG BOSS.

Serverová část (`server/`) běží jako Google Apps Script vázaný na tabulku na účtu LUX Koupelny.
Repozitář neobsahuje žádná data ani hesla; přístup je řízen osobními odkazy, které vydává server.
