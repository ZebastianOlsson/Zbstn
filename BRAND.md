# Grafisk profil: Zbstn

All UI i projektet följer den här profilen. Tekniska värden finns som
CSS-variabler och klasser i [`tokens.css`](css/tokens.css).

## Varumärke

- Bolag: **Zbstn AB**. Namnet = "Zebastian" utan vokaler.
- Skrivs **"Zbstn"** i löptext, **"zbstn"** (gemener) i loggan.
- Erbjudande: appar, AI-lösningar och rådgivning för mindre företag.
- Löfte: snabb leverans tack vare AI, hittar mervärde kunden inte visste om,
  personlig kontakt, fast timpris.
- Känsla: enkel, personlig, nyfiken, klassisk.
  **Inte** stor konsultbyrå, **inte** nördigt/tekniskt.
- Tagline (förslag): "Zebastian, utan krångel."

## Färger

| Token    | Namn      | HEX       | RGB         | Roll |
|----------|-----------|-----------|-------------|------|
| `green`  | Skogsgrön | `#2F5D4A` | 47 93 74    | Primär: logga, rubriker, primärknappar, mörka ytor |
| `yellow` | Solgul    | `#F2C14E` | 242 193 78  | Accent: logopunkten, markeringar, sekundärknapp, chips |
| `ink`    | Granskog  | `#1F2A24` | 31 42 36    | Brödtext |
| `linen`  | Linne     | `#DCD3C1` | 220 211 193 | Linjer, ramar, avdelare |
| `paper`  | Papper    | `#F6F1E7` | 246 241 231 | Sidbakgrund |

Hjälpfärger:

| Token         | HEX       | Roll |
|---------------|-----------|------|
| `muted`       | `#5B6660` | Sekundär text, etiketter |
| `card`        | `#FBF8F2` | Kort, paneler |
| `green-light` | `#CFE0D6` | Sekundär text på grön |
| `white`       | `#FFFFFF` | Text på grön |

### Diagramfärger

| Token                 | HEX       | Roll |
|-----------------------|-----------|------|
| `chart-billed`        | `#1E7F55` | Fakturerad tid i diagram |
| `chart-unbilled`      | `#B8821A` | Ej fakturerad tid (även utkast) i diagram |
| `chart-revenue`       | `#1E7F55` | Intäkter i diagram (samma värde som `chart-billed`) |
| `chart-costs`         | `#7B52A8` | Kostnader i diagram |

Färgerna är prövade mot kortytan `card` för färgblindhet, kontrast och skillnad
sinsemellan; skogsgrön och solgul klarade inte det som diagramfärger. De används
bara för staplar och färgnycklar, aldrig för text. Diagrammen ligger på kortytan
och har alltid teckenförklaring och en tabellvy, så att färgen aldrig ensam bär
betydelsen. Ett diagram med en enda serie använder `green`.

**Proportioner:** ca 55 % papper, 25 % grön, 12 % ink, 5–8 % gul.
Gult används sparsamt.

**Kontrast:**
- OK: vit/papper på grön, ink på gul, grön/ink på papper.
- **Aldrig** gul text på ljus bakgrund.
- **Inte** vit text på gul.

## Typsnitt (Google Fonts)

- **Rubriker + logga:** Fraunces (variabelt typsnitt med SOFT-axeln),
  vikt 400/600, reserv `Georgia, serif`.
- **Brödtext + UI:** Work Sans 400/500/600, reserv `Arial, sans-serif`.
- Länk:
  `https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght,SOFT@9..144,400..700,0..100&family=Work+Sans:wght@400;500;600&display=swap`
  (laddas via `@import` överst i `tokens.css`).

### Skala

| Nivå      | Typsnitt         | Storlek   | Radhöjd | Övrigt |
|-----------|------------------|-----------|---------|--------|
| Display   | Fraunces 600     | 64–76 px  | 1.05    | letter-spacing −0.02em |
| H1        | Fraunces 600     | 48 px     | 1.1     | |
| H2        | Fraunces 600     | 32 px     | 1.2     | |
| H3        | Work Sans 600    | 20 px     | 1.3     | |
| Brödtext  | Work Sans 400    | 17 px     | 1.6     | |
| Liten text| Work Sans 400    | 14–15 px  | 1.5     | |
| Etikett   | Work Sans 600    | 13–14 px  | –       | VERSALER, letter-spacing 0.14em, färg `muted` |

Rubriker i grön (eller ink), brödtext i ink.

## Logotyp

Loggan har tre delar: **ordbild**, **ikon** och **lockup**. I webbappen byggs
den med HTML/CSS (klasserna finns i `tokens.css`). SVG-filer finns i
[`logo/`](logo/) för användning utanför appen.

### 1. Ordbild
- Texten "zbstn" i gemener, **aldrig versaler**.
- Fraunces 600, `font-variation-settings: 'SOFT' 100`, letter-spacing −0.02em,
  line-height 1, färg green.
- Direkt efter "n" kommer en **gul punkt**: en cirkel med diameter 0.17em och
  margin-left 0.03em, som sitter på baslinjen.

```html
<span class="zb-wordmark">zbstn<span class="zb-dot" aria-hidden="true"></span></span>
```

### 2. Ikon / symbol
- En helfylld cirkel i green. I mitten ett "z" i paper, Fraunces 600, SOFT 100.
- z:et har font-size ≈ 0.76 × cirkelns diameter och är flyttat upp 0.12em
  så att det ser centrerat ut.
- Direkt efter z:et kommer en gul punkt (diameter 0.18em, margin-left 0.02em).
- Används ensam som favicon, app-ikon och profilbild.

```html
<span class="zb-icon" aria-label="Zbstn"><span>z<span class="zb-dot" aria-hidden="true"></span></span></span>
```

### 3. Lockup (huvudlogga)
- Ikonen till vänster och ordbilden till höger, vertikalt centrerade.
- Mellanrummet är ≈ 0.3 × ikonens diameter. Ordbildens storlek är
  ≈ 0.62 × ikonens diameter; det sköts av CSS:en via `--size`.
- Används på startsidan, i dokumenthuvuden och i presentationer.

```html
<span class="zb-lockup" style="--size:64px" role="img" aria-label="Zbstn">
  <span class="zb-icon" aria-hidden="true"><span>z<span class="zb-dot"></span></span></span>
  <span class="zb-wordmark" aria-hidden="true">zbstn<span class="zb-dot"></span></span>
</span>
```

### Färgvarianter

| Bakgrund              | Ordbild                  | Ikon                                 | Klass på förälder |
|-----------------------|--------------------------|--------------------------------------|-------------------|
| Papper/vit (standard) | green + gul punkt        | green cirkel, paper-z, gul punkt     | –                 |
| Skogsgrön             | paper + gul punkt        | paper cirkel, green-z, gul punkt     | `.zb-on-green`    |
| Solgul                | green + punkt i ink      | green cirkel, paper-z, gul punkt     | `.zb-on-yellow`   |

### Regler
- **Frizon:** minst en x-höjd (höjden på "z") fritt runt loggan.
- **Minsta storlek:** ikonen 16 px, ordbilden 72 px bred.
- **Punkten** är alltid gul, utom på gul bakgrund där den är ink.
- **Gör inte:** sträck, rotera, lägg skugga eller gradient, skriv i VERSALER
  eller byt typsnitt.

### SVG-filer (`logo/`)

| Fil | Användning |
|---|---|
| `zbstn-icon.svg` | Ikon på ljus bakgrund |
| `zbstn-icon-on-green.svg` | Ikon på grön bakgrund |
| `zbstn-wordmark.svg` | Ordbild på ljus bakgrund |
| `zbstn-wordmark-light.svg` | Ordbild på grön bakgrund |
| `zbstn-lockup.svg` | Lockup på ljus bakgrund |
| `favicon.svg` | Favicon |

SVG-filerna använder Fraunces som text. De ser rätt ut när de är inbäddade i
HTML, men som `<img>` eller utanför webben används ett reservtypsnitt. För
tryck ska texten konverteras till kurvor i Figma eller Inkscape.

## Ton

Enkel, personlig, nyfiken, klassisk. Skriv som en människa, inte som en byrå.
Undvik teknisk jargong i gränssnittet.
