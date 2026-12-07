# Momsunderlag – design

## Varför
Zbstn AB redovisar moms **en gång per år** och använder **faktureringsmetoden**. Det framgår av ägarens ansökan till Skatteverket 2026-11-24. Ägaren vill att appen räknar fram siffrorna till momsdeklarationen. Underlaget finns redan i appen: fakturorna, och fliken Kostnader i Drive. Ägaren köper ibland programvarulicenser från utlandet, och sådana köp ska redovisas med omvänd skattskyldighet.

## Mål
- En ny sida, **Moms** (`#/moms?ar=ÅÅÅÅ`), som visar momsdeklarationens rutor för ett kalenderår. Som standard visas innevarande år.
- **Ruta 05, momspliktig försäljning:** summan av fakturornas belopp exklusive moms för de fakturor som räknas enligt `countsAsRevenue(inv, år)`. Det är samma definition som Intäkter på Översikt: alla fakturor som inte är utkast och har fakturadatum under året. Krediteringar är negativa.
- **Ruta 10, utgående moms 25 %:** summan av `vat_ore` för samma fakturor. Appens fakturor har alltid 25 % moms.
- **Ruta 21, inköp av tjänster från ett annat EU-land:** summan av beloppen för kostnadsrader där Utländskt köp är `EU`.
- **Ruta 22, inköp av tjänster från ett land utanför EU:** samma sak för `Utanför EU`.
- **Ruta 30, utgående moms 25 % på köpen i ruta 21 och 22:** summan av den beräknade momsen på utländska köp.
- **Ruta 48, ingående moms att dra av:** summan av Moms på kostnadsrader som räknas, plus momsen från ruta 30.
- **Ruta 49, moms att betala eller få tillbaka:** 10 + 30 − 48. Ett positivt belopp visas som "Moms att betala", ett negativt som "Moms att få tillbaka".
- Rutor som är noll för året visas inte, med undantag för 05, 10, 48 och 49, som alltid visas.
- **En tabell per månad** med utgående moms, ingående moms och netto. Den ger överblick under året.
- **Länkar till underlaget:** varje siffra länkar till sina rader. Fakturasiffrorna länkar till `#/fakturor?fakturaar=ÅÅÅÅ` och kostnadssiffrorna till `#/kostnader?ar=ÅÅÅÅ`.
- **Om kostnadsrader med fel faller inom året** visas raden "N kostnadsrader räknas inte – se Att rätta", med en länk till `#/kostnader?visa=att-ratta`.
- **Text längst ned:** "Underlag – stäm av med din redovisningskonsult innan du lämnar momsdeklarationen."
- **Om Drive inte är anslutet eller inte inställt** visas bara ruta 05 och 10, tillsammans med rutan "Anslut Drive" från `driveState`. Ruta 21, 22, 30, 48 och 49 visas inte förrän kostnaderna har lästs.
- **Menyn:** Moms ligger efter Kostnader. På mobilen ligger den under Mer.

## Utländska köp (omvänd skattskyldighet)
- Fliken Kostnader får en valfri kolumn, **Utländskt köp**, med värdena `EU` eller `Utanför EU`. En tom cell betyder ett svenskt köp, och då beter sig raden exakt som i dag.
- Raden ska ha en momssats. För programvara är den 25.
- För en rad med Utländskt köp:
  - **Belopp:** beloppet i kolumnen är vad ägaren betalade i kronor. Det är också **beloppet exklusive moms**, eftersom kvittot inte har någon svensk moms.
  - **Svensk moms:** raden har ingen svensk moms. Appen räknar **inte** fram någon föreslagen moms på beloppet. Om Moms-cellen innehåller ett belopp som inte är noll får raden varningen "Utländskt köp ska inte ha svensk moms på kvittot." I så fall räknas den som 0.
  - **Omvänd moms:** beräknas som `divRound(belopp × momssats, 100)`. Den läggs både i ruta 30 och i ruta 48, så att nettot blir noll.
  - **Kostnadssidan:** raden bidrar med beloppet som kostnad exklusive moms och med 0 kr ingående moms. Resultatet på Översikt påverkas på samma sätt.
- Ett okänt värde i kolumnen, till exempel "USA", ger felet "Utländskt köp ska vara EU eller Utanför EU." Raden räknas då inte, och den syns under Att rätta.
- I ägarens kalkylark läggs kolumnen till med en rullista (EU, Utanför EU). Det gör Claude via Google Sheets när designen är godkänd.

## Inte mål
- Inga andra momssatser på försäljning än 25 %.
- Ingen export eller inlämning till Skatteverket.
- Inga varuköp från utlandet. Där kan andra rutor gälla, och det får redovisningskonsulten avgöra.
- Inget kort för moms på Översikt. Det kan läggas till senare.

## Anti-mål
- **Ingen siffra i ruta 48 eller 49 när kostnaderna inte har kunnat läsas.**
- **Ingen kostnadsrad som tyst faller bort.** Rader med fel räknas inte, och antalet sådana rader visas.
- **Ingen påhittad svensk moms på ett utländskt köp.**

## Tillvägagångssätt
Sidan räknar fram allt i appen, från data som redan finns: fakturorna i Supabase och kostnaderna som läses live från Drive. Den återanvänder `countsAsRevenue`, `loadExpenses`, `isCounted` och `driveState`. Ett alternativ var att exportera underlaget till ett kalkylark. Det valdes bort, eftersom appen bara läser från Drive.

## Testning
- Kärnan testas med `node --test`. Testerna täcker:
  - rutorna för ett år med fakturor, kreditering, svenska kostnader, utländska köp inom och utanför EU, och rader med fel;
  - månadstabellen.
- Sidan testas med Playwright. Testerna täcker:
  - tillstånden ansluten, inte ansluten och inte inställd;
  - att länkarna stämmer;
  - att ruta 48 och 49 saknas utan Drive.
- Endast påhittade data används.

## Lämnas till byggaren
- Layout och exakta texter, utöver dem som står här, enligt BRAND.md.
