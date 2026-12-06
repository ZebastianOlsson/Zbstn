# Mobilanpassning – design (kort)

Godkänd av ägaren 2026-12-06 ("ser bra ut").

## Varför
På telefonen visar bottenmenyn bara några av de åtta valen. "Inställningar" klipps av och Logga ut hamnar utanför skärmen. Förhandsgranskningen på Import är bredare än skärmen.

## Mål
- **Under 900 px bredd:** bottenmenyn visar **Översikt, Tid, Fakturor, Kostnader** och knappen **Mer**. Mer öppnar en lista med **Import, Kunder, Inställningar och Logga ut**. Det gäller också nya menyval som läggs till senare, till exempel Moms.
- **Om den aktuella sidan finns under Mer:** knappen Mer markeras som aktiv.
- **Listan under Mer stängs** vid klick på ett val, på Esc, vid klick utanför listan och när sidan byts.
- **Mer går att använda med tangentbord och skärmläsare:** knappen har `aria-expanded` och `aria-controls`, och fokus går till första valet när listan öppnas.
- **Från 900 px och uppåt (dator):** ingen ändring, sidomenyn visar alla val som i dag.
- **Förhandsgranskningen på Import under 600 px:** varje dag visas som ett kort, med Ta med, Datum, Timmar, Anteckningar och Flaggor under varandra. Inget på sidan är bredare än skärmen vid 390 px.

## Inte mål
- Ingen ändring av datorvyn.
- Inga nya sidor.

## Tillvägagångssätt
- **Valt:** fyra fasta val plus Mer, som ägaren godkände.
- **Bortvalt:** en meny som rullar i sidled, eftersom den gömmer val.
- **Bortvalt:** att visa bara ikoner. Appen har inga ikoner, och rena ikoner blir svåra att förstå.

## Lämnas till byggaren
- Exakt utseende enligt BRAND.md, med befintliga färger och tokens.
- Var definitionen av vilka val som ligger under Mer finns i koden, till exempel en flagga i NAV.
