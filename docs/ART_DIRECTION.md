# docs/ART_DIRECTION.md — BidXI Cricket Auction Design System & Art Direction

> **Canonical Art Direction & Visual Specification**
> Established: 2026-10-14 (Phase 1 → Phase 2 transition)
> Target Experience: AAA Cricket Video-Game Presentation (inspired by WCC3, EA Sports cricket titles, modern broadcast graphics) running as an embedded Discord Activity.

---

## 1. Executive Summary & Design Vision

**BidXI — Cricket Auction** is not a SaaS dashboard or a web form with cricket emojis. It is a competitive multiplayer cricket franchise simulation operating directly inside a Discord voice channel.

### What We Are Building
- **Cinematic Stadium Atmosphere:** Volumetric floodlights, midnight stadium haze, rich green turf tones, and deep navy-charcoal surfaces.
- **Broadcast Telemetry & Typography:** High-contrast sports typography (Rajdhani display fonts, condensed numerals, razor-sharp 1px structural framing).
- **Heroic Player Presentation:** Imposing 4:5 aspect ratio player showcase cards with dynamic tier frames (Marquee Gold, Tier-1 Silver, Tier-2 Bronze) and clean broadcast stats telemetry.
- **Tactile Auction Controls:** High-visibility bid paddles, rapid increment triggers (`+₹20L`, `+₹50L`, `+₹1.00 Cr`), and high-stakes countdown pacing (Cyan → Gold → Pulsing Red urgency).
- **Discord Activity Responsiveness:** Fluid adaptive layout scaling from a compact 420px mobile/docked sidebar up to a 1440px wide-screen broadcast war room.

### What We Strictly Avoid
- Generic web cards with rounded 16px corners and washed-out gray borders.
- Plain dark mode (`#0f172a` Tailwind defaults) with random CSS gradients.
- Cluttered mobile-game skeuomorphism, spinning gold coin emojis, and cartoon avatars.
- Blurry, copyright-infringing web photos of real players with mismatched lighting.

---

## 2. Color Palette & Semantic Tokens

The color scheme is anchored in three core palettes: **Stadium Night** (depth and contrast), **Trophy Gold** (franchise wealth and prestige), and **Broadcast Accents** (electric status indicators).

```
                      BIDXI PALETTE TOKENS
┌──────────────────────────────────────────────────────────────┐
│  STADIUM VOID         STADIUM NAVY        SURFACE PANEL      │
│     #050811              #0A111F             #0F1B2E         │
│  (Base viewport)     (Stadium floor)    (Panels & sidebars)  │
├──────────────────────────────────────────────────────────────┤
│  TROPHY GOLD       GOLD HIGHLIGHT       TURF ACCENT          │
│     #D4AF37              #F3C644             #0D2B1D         │
│  (Primary brand)      (Active hover)      (Pitch / Field)    │
├──────────────────────────────────────────────────────────────┤
│  BROADCAST CYAN       HAMMER RED         HAIRLINE BORDER     │
│     #00E5FF              #EF4444          rgba(255,255,255)  │
│   (Live/Active)       (Urgency <3s)           (0.08 alpha)   │
└──────────────────────────────────────────────────────────────┘
```

### Color Specification

| Token | Hex / Value | Usage & Meaning |
|---|---|---|
| `--bg-void` | `#050811` | Deepest viewport background, darkest stadium shadow |
| `--bg-stadium` | `#0A111F` | Main app background, subtle navy gradient base |
| `--surface-panel` | `#0F1B2E` | Broadcast panels, sidebar background (88% opacity + backdrop blur) |
| `--surface-card` | `#16253D` | Interactive player cards, bidder slots, stat boxes |
| `--border-subtle` | `rgba(255, 255, 255, 0.08)` | Crisp 1px structural borders |
| `--border-gold` | `rgba(212, 175, 55, 0.35)` | Prestige borders, active highest bid card |
| `--gold-trophy` | `#D4AF37` | Primary brand accent, purse balances, Marquee tier |
| `--gold-bright` | `#F3C644` | Bid paddle buttons, primary CTA hover state |
| `--gold-shadow` | `#8C6D1F` | Deep shadow accents on gold emblems |
| `--turf-deep` | `#0B2216` | Field/squad background, pitch accent |
| `--turf-bright` | `#10B981` | In-squad checkmarks, verified ratings, positive budget |
| `--cyan-electric`| `#00E5FF` | Active timer tick, live broadcast dot, interactive focus |
| `--red-hammer` | `#EF4444` | Final countdown urgency (≤ 3s), outbid alert, unsold status |
| `--text-primary` | `#FFFFFF` | Main headlines, player names, timer digits |
| `--text-secondary`| `#CBD5E1`| Stat values, subtitle labels, franchise tags |
| `--text-muted` | `#64748B` | Footers, inactive labels, table headers |

---

## 3. Typography & Type Scale

We use a sports-broadcast typography system combining **Rajdhani** (condensed, high-impact athletic display sans-serif) for titles, timers, and bids with **Inter** for dense statistical data and tables.

### Font Stack
- **Display & Numbers:** `'Rajdhani', 'Barlow Semi Condensed', -apple-system, sans-serif`
- **Body & Data:** `'Inter', -apple-system, BlinkMacSystemFont, sans-serif`

### Type Scale

| Role | Font | Size | Weight | Tracking / Transform | Example Content |
|---|---|---|---|---|---|
| **Display 1 (Timer / Bid)** | Rajdhani | 52px | 700 | `0.04em` / Uppercase | `₹ 14.50 CR`, `08.4s` |
| **Display 2 (Big Stat)** | Rajdhani | 36px | 700 | `0.03em` / Uppercase | `94 OVR`, `148.5 KPH` |
| **Heading 1 (Player Name)** | Rajdhani | 28px | 700 | `0.05em` / Uppercase | `JASPRIT BUMRAH` |
| **Heading 2 (Panel / Room)**| Rajdhani | 20px | 600 | `0.04em` / Uppercase | `MUMBAI INDIANS WAR ROOM` |
| **Heading 3 (Card Subhead)** | Rajdhani | 16px | 600 | `0.03em` / Uppercase | `FAST BOWLER · OVERSEAS` |
| **Body (Readable Info)** | Inter | 14px | 500 | Normal | `Base Price: ₹2.00 Cr · Set 1` |
| **Data Metric / Table** | Inter | 13px | 600 | Tabular numbers | `Econ: 6.82 · SR: 15.4` |
| **Micro / Telemetry Tag** | Rajdhani | 11px | 700 | `0.10em` / Uppercase | `LIVE AUCTION · LOT #14` |

---

## 4. Layout Architecture & Viewport Responsiveness

Discord Activities run inside an iframe embedded within the Discord client. The viewport width varies dramatically based on user window configuration:

```
┌────────────────────────────────────────────────────────────────────────┐
│                        DISCORD ACTIVITY VIEWPORT                       │
│                                                                        │
│  [1] COMPACT / DOCKED (360px – 540px)                                  │
│      - Vertical 1-column stack                                         │
│      - Top: Compact broadcast ticker + countdown                       │
│      - Center: Player hero card                                        │
│      - Bottom: Fixed floating bid dock with quick-increment buttons    │
│                                                                        │
│  [2] STANDARD DESKTOP (541px – 960px)                                  │
│      - 2-column split                                                  │
│      - Left: Player presentation card + telemetry stats                │
│      - Right: Auction bidding console + live bid history ticker        │
│                                                                        │
│  [3] BROADCAST WIDE (961px – 1440px+)                                  │
│      - 3-column sports broadcast war room                              │
│      - Left (260px): Room participants, paddle indicators & chat log    │
│      - Center (Hero): High-impact player spotlight, timer & bid paddle  │
│      - Right (300px): Your Franchise squad HUD, purse balance & needs  │
└────────────────────────────────────────────────────────────────────────┘
```

---

## 5. Player Visual Strategy: The Hybrid Archetype Architecture

### The Real IPL Data vs Image Licensing Challenge
1. **The Trap:** Attempting to find 182 high-res web photos of real IPL players produces a broken experience: mismatched crops, inconsistent lighting, watermarks, trademark copyright violations, and poor resolution.
2. **The AI Face Trap:** Generating photorealistic AI faces of real cricketers (e.g. Virat Kohli or MS Dhoni) produces eerie uncanny-valley artifacts, distorted jerseys, and likeness infringement.
3. **The Solution:** A **Hybrid Archetype System**.
   - We craft **6 Master Cinematic Player Archetypes** painted in hyper-realistic 3D broadcast video game style (comparable to EA Sports FC Ultimate Team card art or NBA 2K MyTeam portraits).
   - Each archetype depicts an original, iconic cricket athletic silhouette in dramatic stadium lighting.
   - Every one of the 182 players in our verified dataset maps deterministically to one of these 6 archetypes according to their role and playing style.
   - Over this rich portrait, our client engine renders a crisp, vector-based **Broadcast Telemetry Overlay** containing the real player's factual data:
     - Real Name (`VIRAT KOHLI`)
     - Official Overall Rating (`94 OVR`)
     - National Country Badge (`IND`, `AUS`, `WI`, etc.)
     - Factual IPL Statistics (Matches, Runs, Wickets, Strike Rate, Economy)
     - Tier Frame Accent (Marquee Gold, Tier-1 Platinum, Tier-2 Bronze)

### The 6 Visual Archetypes

1. **The Explosive Top-Order Batter (`archetype-batter.webp`)**
   - Athletic powerhouse batter in modern navy/gold kit, helmet off, intense focused stare, bat resting horizontally across shoulders, dramatic rim lighting.
2. **The Veteran Tactical Captain (`archetype-captain.webp`)**
   - Resolute leader, salt-and-pepper trimmed beard, calm tactical gaze, sleeves pushed up, captain's armband, stadium floodlights framing the silhouette.
3. **The Express Fast Bowler (`archetype-pacer.webp`)**
   - Intimidating express pacer at the crease, athletic sprint follow-through, leather ball gripped with high-contrast raised white seam, sweat glinting under stadium arcs.
4. **The Mystery Wrist Spinner (`archetype-spinner.webp`)**
   - Dynamic close-up of a spin bowler releasing the ball, fingers wrapped in a mystery grip, sharp hyper-focused eyes, subtle chalk/turf dust particles.
5. **The Power All-Rounder (`archetype-allrounder.webp`)**
   - Muscular athletic build, equipped with batting arm-guard and bowling wristband, high-intensity ready stance radiating power.
6. **The Wicketkeeper-Finisher (`archetype-keeper.webp`)**
   - Agile athletic wicketkeeper, keeping gloves tucked under arm, confident sharp smirk, ready for sudden stumping or death-overs assault.

---

## 6. Prioritized Asset Manifest

All generated assets are stored directly in `packages/client/public/assets/` under three subfolders: `backgrounds/`, `players/`, and `ui/`.

| Asset ID | Filename | Subdirectory | Screen / Component | Dimensions | Format | Alpha | Target Size | Priority |
|---|---|---|---|---|---|---|---|---|
| `BG-STADIUM` | `bg-stadium-night.webp` | `backgrounds/` | Loading & Home Hero Background | 1920 × 1080 | WebP | No | ≤ 180 KB | **P0** |
| `BG-AUCTION` | `bg-auction-stage.webp` | `backgrounds/` | Live Auction Arena Background | 1920 × 1080 | WebP | No | ≤ 180 KB | **P0** |
| `PLY-BATTER` | `archetype-batter.webp` | `players/` | Top-order batting stars (Kohli, Rohit, Warner, etc.) | 800 × 1000 | WebP | Yes/Dark | ≤ 95 KB | **P0** |
| `PLY-PACER` | `archetype-pacer.webp` | `players/` | Express fast bowlers (Bumrah, Starc, Shami, etc.) | 800 × 1000 | WebP | Yes/Dark | ≤ 95 KB | **P0** |
| `PLY-SPINNER` | `archetype-spinner.webp` | `players/` | Spin bowlers (Rashid, Chahal, Narine, Kuldeep) | 800 × 1000 | WebP | Yes/Dark | ≤ 95 KB | **P0** |
| `PLY-ALLROUND` | `archetype-allrounder.webp` | `players/` | All-rounders (Hardik, Russell, Jadeja, Maxwell) | 800 × 1000 | WebP | Yes/Dark | ≤ 95 KB | **P0** |
| `PLY-CAPTAIN` | `archetype-captain.webp` | `players/` | Veteran captains / anchors (Dhoni, Williamson, etc.)| 800 × 1000 | WebP | Yes/Dark | ≤ 95 KB | **P1** |
| `PLY-KEEPER` | `archetype-keeper.webp` | `players/` | Wicketkeeper-finishers (Pant, Klaasen, Samson) | 800 × 1000 | WebP | Yes/Dark | ≤ 95 KB | **P1** |
| `UI-STAGE-PED` | `auction-pedestal.webp` | `ui/` | 3D Spotlight Stage under player card | 800 × 300 | WebP | Yes | ≤ 50 KB | **P2** |
| `UI-HAMMER-ICON`| `gavel-gold.svg` | `ui/` | Auctioneer hammer vector badge | 64 × 64 | SVG | Yes | ≤ 5 KB | **P2** |

---

## 7. Ready-to-Generate Prompts for Image Tools

These prompts are engineered specifically for Midjourney v6, Flux.1, or Recraft v3. They specify cinematic lighting, correct aspect ratios, sports broadcast styling, negative space for UI overlays, and negative prompts to eliminate unwanted clutter.

---

### Prompt 1: Stadium Night Hero Background (P0)
- **Target File:** `packages/client/public/assets/backgrounds/bg-stadium-night.webp`
- **Tool:** Midjourney v6 / Flux.1
- **Copy-Paste Prompt:**
```text
A massive, cinematic cricket stadium at night, breathtaking wide-angle view from behind the boundary line looking toward the central pitch. Powerful towering floodlights beaming bright volumetric light rays cutting through a light atmospheric midnight haze and subtle fog. Deep navy blue and charcoal night sky. Lush, pristine green grass turf with realistic pitch crease markings in the middle distance. Empty stadium seating tiers bathed in soft stadium glow and ambient cyan-gold LED ribbon boards. Clean, uncluttered central area with ample negative space in the lower half for UI cards. Highly detailed, photorealistic, 8k resolution, shot on Arri Alexa, cinematic sports broadcast aesthetic, Unreal Engine 5 render style --ar 16:9 --style raw --v 6.0
```
- **Negative Prompt:**
```text
text, watermark, logo, cartoon, lowres, blurry, oversaturated neon, crowds of people close to camera, players in frame, daytime, sunny, cluttered UI elements
```

---

### Prompt 2: Live Auction Stage Arena Background (P0)
- **Target File:** `packages/client/public/assets/backgrounds/bg-auction-stage.webp`
- **Tool:** Midjourney v6 / Flux.1
- **Copy-Paste Prompt:**
```text
Ultra-modern high-tech cricket franchise auction arena stage interior. Sleek dark obsidian and matte metallic podium floors with subtle hexagonal texture. In the background, colossal curved dark-tinted glass windows overlooking a floodlit cricket stadium at night. Architectural accent lighting in warm trophy gold and discreet electric cyan lines. A central elevated circular broadcast presentation zone illuminated by clean overhead spotlights. Dramatic contrast, volumetric atmospheric depth, broadcast studio war room ambiance, premium luxury sports event aesthetic, clean composition with spacious central and side negative spaces for interactive UI panels. 8k, photorealistic architectural photography --ar 16:9 --style raw --v 6.0
```
- **Negative Prompt:**
```text
people, crowd, cartoon, messy cables, bright tacky colors, cheap furniture, text, typography, blur, oversaturated pink/purple
```

---

### Prompt 3: Archetype — Explosive Top-Order Batter (P0)
- **Target File:** `packages/client/public/assets/players/archetype-batter.webp`
- **Tool:** Midjourney v6 / Flux.1
- **Copy-Paste Prompt:**
```text
Heroic 3D sports game portrait of an athletic, intense elite male cricket batsman in his late 20s. Waist-up shot, facing slightly to the side with an intense, focused gaze straight at the camera. Helmet taken off, dark tousled hair with sweat glinting under floodlights. Wearing a sleek, dark navy and gold modern athletic cricket franchise jersey. Holding a premium wooden cricket bat resting horizontally behind his shoulders with black bat grip. Dramatic cinematic rim lighting from stadium floodlights in electric cyan and warm gold highlights. Dark atmospheric stadium bokeh background with subtle floating dust motes. EA Sports FC card art style, photorealistic, hyper-detailed skin texture and jersey fabric, 8k --ar 4:5 --style raw --v 6.0
```
- **Negative Prompt:**
```text
deformed hands, extra fingers, cartoon, 3d plastic render, deformed bat, text, watermark, bad anatomy, flat lighting, sunny daylight, generic face
```

---

### Prompt 4: Archetype — Express Fast Bowler (P0)
- **Target File:** `packages/client/public/assets/players/archetype-pacer.webp`
- **Tool:** Midjourney v6 / Flux.1
- **Copy-Paste Prompt:**
```text
Intense athletic sports portrait of an imposing, tall fast bowler in mid-intensity. Waist-up pose, aggressive focused expression, athletic muscular build. Holding a pristine red and white leather cricket ball firmly with fingers over the pronounced white seam, wrist taped in white athletic bandage. Wearing a premium dark charcoal and electric cyan cricket kit with unbuttoned collar. Dramatic low-angle camera, powerful stadium floodlight backlighting creating sharp rim light along shoulders and arms. Deep navy atmospheric stadium background with subtle misty fog. Premium video game card art, photorealistic, 8k resolution, Unreal Engine 5 character render style --ar 4:5 --style raw --v 6.0
```
- **Negative Prompt:**
```text
extra limbs, deformed fingers, cartoon, text, logo, oversaturated, blurry ball, plastic skin, smiling, flat background
```

---

### Prompt 5: Archetype — Mystery Wrist Spinner (P0)
- **Target File:** `packages/client/public/assets/players/archetype-spinner.webp`
- **Tool:** Midjourney v6 / Flux.1
- **Copy-Paste Prompt:**
```text
Cinematic close-up portrait of a clever, focused spin bowler preparing to deliver the ball. Waist-up composition, piercing intelligent eyes looking right into the lens. Hand raised near chest level showcasing a dramatic grip on a cricket ball with fingers wrapped around the seam, subtle chalk dust particles drifting from fingers. Wearing a tailored navy blue sports jersey with subtle gold geometric patterns. Dark night stadium background with soft out-of-focus floodlight bokeh circles. Crisp rim lighting, hyper-realistic facial details and intense sports concentration, EA Sports style hero card render, 8k --ar 4:5 --style raw --v 6.0
```
- **Negative Prompt:**
```text
distorted fingers, bad hands, cartoon, low quality, daytime, plain white background, text, watermark
```

---

### Prompt 6: Archetype — Power All-Rounder (P0)
- **Target File:** `packages/client/public/assets/players/archetype-allrounder.webp`
- **Tool:** Midjourney v6 / Flux.1
- **Copy-Paste Prompt:**
```text
Dynamic hero portrait of a muscular, powerhouse all-rounder cricket athlete. Powerful athletic posture, arms crossed or ready stance, wearing batting forearm guard on one arm and athletic compression sleeve on the other. Energetic, confident, fierce game-ready expression. Modern dark emerald green and gold sports team jersey. Floodlit night stadium ambiance behind him with dynamic volumetric light beams cutting through mist. High-definition sports broadcast graphics look, sharp contrast, hyper-detailed textures, 8k resolution --ar 4:5 --style raw --v 6.0
```
- **Negative Prompt:**
```text
cartoon, 2d illustration, deformed arms, extra fingers, blurry, text, oversaturated neon, flat lighting
```

---

### Prompt 7: Archetype — Veteran Captain / Anchor (P1)
- **Target File:** `packages/client/public/assets/players/archetype-captain.webp`
- **Tool:** Midjourney v6 / Flux.1
- **Copy-Paste Prompt:**
```text
Distinguished, seasoned cricket captain and master strategist in his mid-30s. Waist-up portrait, calm resolute expression, neatly trimmed salt-and-pepper beard, piercing focused eyes radiating leadership. Wearing a prestigious dark royal blue cricket jersey with gold collar trim and subtle captain's armband. Arms folded confidently. Dramatic cinematic studio lighting combined with warm stadium floodlight rim lighting. Dark luxury sports broadcast background with subtle gold particles. Ultra-detailed, photorealistic, 8k --ar 4:5 --style raw --v 6.0
```
- **Negative Prompt:**
```text
young boy, cartoon, oversaturated, generic face, text, logo, watermark, deformed hands, bright daylight
```

---

### Prompt 8: Archetype — Dynamic Wicketkeeper-Finisher (P1)
- **Target File:** `packages/client/public/assets/players/archetype-keeper.webp`
- **Tool:** Midjourney v6 / Flux.1
- **Copy-Paste Prompt:**
```text
High-energy sports portrait of a modern, fearless wicketkeeper-batsman. Waist-up shot, confident athletic grin, holding professional wicketkeeping padded gloves under one arm, cricket helmet resting nearby. Wearing a high-tech athletic navy and electric cyan franchise kit. Dramatic floodlight backlighting highlighting dust motes and athletic silhouette. Dark stadium night atmosphere with rich depth of field. AAA cricket game character presentation, 8k resolution --ar 4:5 --style raw --v 6.0
```
- **Negative Prompt:**
```text
cartoon, deformed gloves, extra fingers, bad anatomy, text, watermark, washed out colors, plain wall background
```

---

## 8. Next Steps & Workflow Rule

> [!IMPORTANT]
> **Implementation Pause Active:** As agreed, we do **not** write frontend code expecting these image assets until they are generated and placed in `packages/client/public/assets/...`.
>
> **Asset Drop Locations:**
> - `packages/client/public/assets/backgrounds/` (`bg-stadium-night.webp`, `bg-auction-stage.webp`)
> - `packages/client/public/assets/players/` (`archetype-batter.webp`, `archetype-pacer.webp`, `archetype-spinner.webp`, `archetype-allrounder.webp`, etc.)
> - `packages/client/public/assets/ui/`
>
> Once you have generated and dropped the P0 assets, we will build the modular CSS system, typography integration, and responsive screen layouts.
