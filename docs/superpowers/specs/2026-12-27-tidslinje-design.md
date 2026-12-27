# Tidslinje

Sidan **Tidslinje** visar det som ska göras i bolaget, när, och vad som är klart. Passerade datum som inte är avbockade varnas det för.

## Val
- **Uppgifterna sparas i Supabase** (valt av ägaren). Då går de att bocka av i mobilen utan Drive. Alternativet, att skriva i fliken Bolagskalender, kräver rätt att ändra i ägarens kalkylark och en ny anslutning ungefär varje timme.
- Tre spår: Fakturering, Skatteverket och Bolag & bokslut.

## Vad som visas
- **Egna uppgifter** (`company_tasks`): läggs till, ändras, tas bort och bockas av. Datum är valfritt; utan datum hamnar de sist. En ny uppgift kan upprepas varje månad i tolv månader.
- **Fakturering** räknas fram: ofakturerad tid per kund och månad (senast månadens sista dag), utkast, obetalda och utfärdade fakturor, och de kommande månaderna. De bockas inte av för hand utan följer fakturorna.
- **Räkenskapsåret** räknas fram när det är inställt: slutdatum, årsstämma (inom sex månader) och årsredovisning (inom sju månader). De två sista bockas av; en rad med `auto_key` betyder klar.
- Deklarations- och momsdatum räknas inte fram, eftersom de beror på Skatteverkets regler för bolaget. De skrivs in som egna uppgifter.

## Övergång från Bolagskalender
- Knappen **Hämta från Bolagskalender** visar flikens rader och sparar de valda. Arket ändras inte.
- Så länge det inte finns några egna uppgifter (eller 07 inte är körd) läser Översikt fliken som förut. Därefter visar Att göra uppgifterna från tidslinjen, och Kommande datum försvinner.
