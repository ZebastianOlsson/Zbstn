# Uppdrag och avtal – design

Etapp 3 av vidareutvecklingen (förslag 6). Ägaren svarade "kör etapp 3" och har tidigare sagt "kör på dina
förslag". Valen i den här designen är därför förslag som ägaren har godkänt att vi går vidare med.

## Syfte

Ett konsultbolag med en person lever på sina uppdrag. När ett uppdrag tar slut utan att nästa är klart blir det
ett glapp utan intäkter. Etapp 3 svarar på frågan: **vilka uppdrag har jag, när slutar de, och när behöver jag
börja förlänga eller leta nytt?**

## Mål

- Ett nytt avsnitt "Uppdrag" på Översikt, direkt efter "Kommande datum".
- Uppdragen skrivs in i en ny flik **Uppdrag** i kalkylarket som redan är valt under Inställningar. Appen skriver
  aldrig i arket.
- En påminnelse visas i god tid före slutdatumet, som standard 60 dagar innan.
- Timmarna som arbetats på uppdraget visas, hämtade från appens tidposter.

## Inte mål

- Inga avtal i databasen och ingen ny SQL-fil. Ingen ny sida i menyn.
- Appen läser inte avtalsfilerna. Länken öppnar avtalet i Drive.
- Inga e-postpåminnelser. Påminnelsen syns på Översikt.
- Ingen koppling mellan uppdraget och kundens timpris i appen.

## Får inte hända

- Ett uppdrag som snart slutar får inte försvinna tyst. En rad som inte går att läsa listas som fel.
- Översikt får inte vänta på Drive. Databasens del ritas först, som idag.
- Inga riktiga kundnamn, datum eller länkar i repot. Testerna använder påhittade värden.

## Begränsningar

Samma som i projektet i övrigt: ES-moduler utan byggsteg, datum som ÅÅÅÅ-MM-DD, tid i minuter som visas med
`formatHours`, beräkningar i `js/core/` med tester, svenska enligt `BRAND.md`, publikt repo med bara påhittade
värden.

## Fliken Uppdrag

Rubrikerna står på första raden och matchas som i de andra flikarna (`readTable`). Tomma rader hoppas över.
`Kund` och `Slut` krävs som rubriker. Övriga kolumner får saknas.

| Rubrik | Krävs | Innehåll |
|---|---|---|
| Kund | ja | kundens namn, som i appen |
| Uppdrag | nej | kort beskrivning |
| Start | nej | första dagen |
| Slut | ja (rubriken) | sista dagen. Tom cell betyder tills vidare. |
| Påminn dagar innan | nej | heltal 0–365. Tomt betyder 60. |
| Avtal | nej | länk som börjar med `https://`, t.ex. till avtalet i Drive. Andra värden används inte. |
| Anteckning | nej | visas i liten text |

Fel som gör att raden inte används, med texterna:

- Kund saknas: `Kund saknas.`
- Start eller Slut är ifyllt men inte ett datum: `Start är inte ett datum.` respektive `Slut är inte ett datum.`
- Start ligger efter Slut: `Start ligger efter Slut.`
- Påminn dagar innan är ogiltigt: `Påminn dagar innan ska vara ett heltal från 0 till 365.`

## Beräkning (`js/core/assignments.js`)

- `parseAssignmentsSheet(values)` ger rader
  `{ row, customer, what, start: string|null, end: string|null, remindDays, link: string|null, note }` och en
  lista med fel `{ row, message }`. Länken tolkas med samma regel som i Bolagskalender (`parseLink`).
- `assignmentOverview(rows, entries, today)` ger `{ items, endedCount }`. Varje rad som inte har slutat
  (`end === null` eller `end >= today`) blir ett objekt med:
  - `status`:
    - `upcoming` när `start > today`;
    - `ending` när `end` finns och `end ≤ today + remindDays`;
    - annars `active`.
  - `daysLeft` = dagar från `today` till `end` (0 på slutdagen), eller `null` när `end` saknas.
  - `minutes` = summan av minuter för tidposter vars kundnamn matchar `customer` och vars datum ligger från
    `start` (eller tidernas början) till och med `min(end, today)`. Kundnamn matchas efter trim, NFC och gemener.
  - `hasCustomer` = om någon tidpost alls har det kundnamnet.
- Raden har slutat när `end < today`. Sådana rader räknas i `endedCount` och visas inte.
- Ordning: `ending` först, efter `end`; sedan `active`, efter `end` med tills vidare sist; sist `upcoming`, efter
  `start`. Lika värden behåller arkets ordning.
- Hjälpfunktionerna `parseLink` och `daysBetween` i `companyCalendar.js` exporteras och återanvänds.

## Visning

Ett avsnitt "Uppdrag" på Översikt, direkt efter "Kommande datum". Ett uppdrag per rad:

```
UPPDRAG
Kund AB · Utveckling                         slutar 2027-01-31, om 51 dagar      Avtal
  Dags att förlänga eller hitta nästa uppdrag.
  120 h sedan 2026-09-01
Exempel AB · Rådgivning                      tills vidare
  40 h
Nytt Bolag AB                                börjar 2027-02-01
2 avslutade uppdrag visas inte.
```

- Rubrikraden är `Kund · Uppdrag`, eller bara kunden när Uppdrag är tomt.
- Datumtexten:
  - `ending` och `active` med slutdatum: `slutar ÅÅÅÅ-MM-DD, ${daysText(daysLeft)}`, med `daysText` från
    Bolagskalender ("idag", "imorgon", "om N dagar");
  - utan slutdatum: `tills vidare`;
  - `upcoming`: `börjar ÅÅÅÅ-MM-DD`.
- `ending` markeras med samma varningsfärg som datum inom 14 dagar i Kommande datum, och får raden
  `Dags att förlänga eller hitta nästa uppdrag.`
- Timraden:
  - med `start`: `${formatHours(minutes)} sedan ${start}`;
  - utan `start`: `${formatHours(minutes)}`;
  - när ingen tidpost har kundnamnet: `Ingen tid i appen på ${customer}.`;
  - för `upcoming` visas ingen timrad.
- Länken `Avtal` visas bara för `https://`-adresser och öppnas i ny flik (`rel="noopener"`).
- Anteckningen visas i liten text.
- Inga uppdrag som inte har slutat: `Inga pågående uppdrag. Skriv in dina uppdrag i fliken Uppdrag.`
- `N avslutade uppdrag visas inte.` när `endedCount > 0` (`1 avslutat uppdrag visas inte.` för 1).
- Fel på rader: `Rad N i fliken Uppdrag: …`.

### Lägen

Bara kalkylarket och Google behövs, som för Bolagskalender. Avsnittet läses parallellt med kostnaderna och
väntar inte på dem.

- Inte inställt eller inte anslutet: inget avsnitt, eftersom kostnadsrutan redan säger vad som saknas. Efter en
  lyckad anslutning där läses uppdragen också.
- Fliken saknas: `Skapa fliken Uppdrag i kalkylarket med rubrikerna Kund och Slut.`
- Saknade rubriker och andra fel: som i `driveState`.

## Data (`js/companyData.js`)

`ASSIGNMENTS_TAB = 'Uppdrag'` och `loadAssignments(api, google)` med samma lägen som `loadCalendar`.

## Dokumentation

- `docs/google-drive.md`: ett avsnitt "Fliken Uppdrag" med rubrikerna och ett exempel med påhittade värden.
- README: en mening om avsnittet.

## Utrullning utanför repot

Efter driftsättningen skapar vi fliken Uppdrag i ägarens kalkylark med rubrikerna och samma stil som de andra
flikarna. Ägaren skriver själv in sina uppdrag och länkar till avtalen.

## Tillvägagångssätt som valdes bort

- **Uppdrag i databasen, kopplade till kund och projekt:** exakt koppling till tiden, men kräver SQL och en andra
  plats för data. Ägaren vill ha det i Drive. Kundnamnet räcker för att hämta timmarna.
- **Påminnelsen som rader i Bolagskalender:** då måste ägaren skriva in den två gånger. Den räknas fram från
  Slut i stället.
