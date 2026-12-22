# SWTTR

SWTTR helps you pick the right layers for outdoor activities based on conditions. It blends biophysics-based insulation targets with a gear-aware wardrobe so recommendations are grounded in real clo values.

## Highlights

- **Biophysics-based recommendations** for supported winter sports using IREQ (ISO 11079)
- **Activity-based recommendations** across multiple sports and intensity profiles
- **Manual or forecast mode** for quick input or location/time-based planning
- **Fahrenheit or Celsius** in Settings, remembered per account on this device (with a separate guest choice)
- **Wardrobe management** with calibrated gear data (clo, breathability, wind/water protection), and **Report a problem** on a catalog item's details for wrong photos, specs or warmth ([triage](docs/catalog-reports.md))
- **Body-part guidance** (torso, legs, hands, head/neck) with target clo insights
- **Plan ahead** with multi-day forecasts and a packing list
- **How did it go?** asks signed-in people how an outing's layers felt, and what they actually wore, on Gear up results for now and on a trip day's saved kit once its outing has started; answers are kept for review, not learned from yet ([outing feedback](docs/outing-feedback.md))
- **Trips** start with dates and one destination; add crew, stops, daily kits and shared gear afterward ([creation and recovery](docs/trip-creation.md))
- **Edit trip** renames a saved trip and changes its dates after reviewing what moves, what's added and what's removed; Destinations reorders and removes stops and sets several days at once, each after a review of the days it changes ([editing rules](docs/trip-editing.md))
- **What to pack** lists what each person's saved outfits call for, once per item with its days, flags changes since they last looked, and keeps their own items and quantities ([packing rules](docs/trip-packing.md))
- **Crew stays** save optional lodging, assign nights and show each day's morning origin and tonight's stay ([stay planning and deployment](docs/trip-stays.md))
- **Touring equipment** adds a transceiver, probe, shovel and other touring items to each person's packing list for Backcountry days, from a template they choose from, and the organizer can add shared touring items like a first aid kit and group shelter to shared gear ([touring preparation](docs/trip-touring-prep.md))
- **Save for offline** keeps a dated, read-only brief of chosen trip days on the device: the meet, where you start and sleep, tour plans, conditions sources with dated reviews and your own kit, to open from Saved on this device with no connection ([offline brief](docs/trip-offline-brief.md))
- **Paid agent API** for machine callers, metered per request over HTTP 402 ([docs](docs/paid-agent-api-mpp.md))
- **Mobile-first UX**, also shipped as an iOS app via Capacitor

## Activities

- Alpine Skiing
- Backcountry Skiing
- XC Skiing
- Hiking / Snowshoeing
- Running
- Biking

**Biophysics support (signed in):** Alpine Skiing, Backcountry Skiing (ski touring), XC Skiing, Running, and Biking. Hiking / Snowshoeing and signed-out users get static recommendations from `src/data/layerRecommendations.json`, which covers Alpine, XC, and Hiking. The app labels those as general guidance. Where there are no static layers (signed-out Running, Biking, and Backcountry), it keeps the outing on screen with a sign-in prompt instead. Signed-in users get the same fallback, with Add gear or Try again in place of sign-in, when their wardrobe has no usable gear or the request fails. Multi-day Plan Ahead uses the static table for everyone, so it works signed out too. Its packing list matches items to a wardrobe only for signed-in users.

## How Layer Recommendations Work

The biophysics-supported activities share a common recommendation pipeline built on the IREQ method (ISO 11079). The diagrams below describe the architecture for contributors. All calculations live server-side:

- `src/lib/biophysics/` — the thermal models (IREQ, target ranges, CoWEDA buffer, ensemble prediction, scoring)
- `src/lib/recommendations/` — the shared pipeline: request parsing, `thermal-targets.ts`, gear-pool loading, and the route factory in `handler.ts`
- `src/lib/recommendations/sports/` — one module per sport with its ensemble builder, extremity rules, and response shape
- `src/app/api/v1/recommendations/<sport>/route.ts` — one-line routes that pair the factory with a sport module (the paid `/api/agent/recommendations/*` routes reuse them)

Golden tests in `src/app/api/v1/recommendations/golden.test.ts` pin every sport's full response against a snapshot of the real gear catalog; an intended output change shows up as a snapshot diff to review and update with `npx vitest run -u`.

Running/XC garment and sustained-effort policy contracts, calibration evidence, generic catalog estimates, the Run Warm/Run Cold adjustment, migration order and validation limits are documented in [Running and XC foundations](docs/running-xc-foundations.md). Cycling and the ski-touring climb share the same MET conversion and margin taper, and cycling adds riding speed to the heat balance; the evidence, assumptions and reference calculations are in [Cycling and touring-climb calibration](docs/cycling-touring-calibration.md) (#374). The running and XC selectors and the shared comfort check built on them have shipped. Of #243's work, the warm/cold preference (#251) covers running and XC so far; cycling, alpine and touring report it as not supported.

The IREQ solver is a simplified heat balance, not the standard's full program: it fixes skin temperature at 33.7°C (neutral) and 30°C (minimum) and has no skin-evaporation term. Against an ISO 11079 reference its neutral value is within 0.25 clo, and its minimum runs 0.1–0.2 clo warm for high-output sports. The exposure limit (ISO 11079 DLE) is computed from the evaluated outfit's own insulation on the same heat balance; [Exposure limits](docs/exposure-limits.md) gives its method, reference comparison and limits. The [algorithm review](docs/algorithm-review.md) records what was checked against the source papers, the assumptions that have no support yet, and the open gaps in alpine, cycling and touring.

### 1. Recommendation Pipeline

Every biophysics recommendation passes through the same pipeline, from metabolic rate lookup through final comfort classification. Multi-phase sports run the target steps once per phase: alpine computes IREQ at the 60/40 ski-and-lift cycle metabolic rate and relative air speed (the target range's exposure heuristic still follows the chairlift), and ski touring computes uphill, downhill, and transition phases. Running, XC, cycling and the touring climb convert Compendium METs by body mass and area; alpine skiing, the chairlift, the touring descent and the transition keep their earlier rates (#318's alpine cycle target was tuned with them). Cycling's heat balance uses its riding air speed, while its margins and heuristic wind terms read ambient wind, so a harder ride never gets a warmer target.

```mermaid
graph TD
    A[Activity + Exertion Level] --> B[Metabolic Rate Selection<br/>Running, XC, cycling, touring climb: shared MET-to-W/m² conversion<br/>Cycling 4.3 / 7 / 9 MET; climb 5.3 / 6.8 / 8.5 MET, an assumption<br/>Rate helper uses default mass and body area<br/>Recommendation uses user mass and body area<br/>Alpine, chairlift, descent, transition: existing rate and size heuristic]
    B --> XCP[XC only: outing pattern and exposure context<br/>Effective wind is max of ambient and exposure floor<br/>Keep existing motion correction; distinguish dry snow from wet]
    XCP --> RIDE[Cycling only: relative air speed<br/>√ riding speed² + ambient wind², capped at 18 m/s<br/>Riding 3 / 5 / 6.3 m/s by effort, an assumption<br/>Used by IREQ, the basic-clo conversion and the exposure limit only]
    RIDE --> C[IREQ Calculation]
    C --> D[Activity Target Range<br/>Running, XC, cycling, touring climb: retain heat-balance minimum<br/>Taper only added activity allowance<br/>Clothing-blind exposure heuristic widens the range only]
    D --> E[CoWEDA-inspired heuristic buffer<br/>Running, XC, cycling, touring climb: taper with cold, wind and wet exposure<br/>Taper and heuristic wind terms read ambient wind, never riding speed<br/>Alpine and touring descent: full margins]
    E --> F[Regional & Extremity Targets<br/>Whole-body and regional bands converted to basic clo<br/>ISO 11079 wind and motion correction<br/>Inferred movement capped at 0.7 m/s<br/>Hands and head keep resultant IREQ<br/>Heuristic foot band, without the CoWEDA buffer]
    F --> BOUND[Cycling: each effort's bands at most the next easier effort's<br/>faster riding raises the basic-clo conversion]
    BOUND --> PREF[Running/XC Run Warm or Run Cold:<br/>request value, else signed-in user's saved one, else neutral<br/>narrow each band by a quarter from one side<br/>Warm lowers upper limits, Cold raises minimums<br/>Weather, IREQ, buffers and protection unchanged]
    PREF --> P[Load Gear Pool:<br/>wardrobe, or catalog filtered by activity score]
    P -->|No usable garments| T[Targets-only response]
    P --> G[Ensemble Building]
    G --> GUARD[Run Warm or Run Cold: also select with standard targets<br/>keep the standard layers if the narrowed choice adds<br/>a reported shortfall for Warm, or excess for Cold<br/>Response explains only real changes<br/>Other sports: not supported]
    GUARD --> R[Running, cycling and XC: clothing requirements<br/>from regional and extremity targets<br/>owned match, generic suggestion, missing or not needed<br/>unsuitable wardrobe items are not presented as matches]
    R --> PROT[Alpine, cycling, touring descent: helmet requirement<br/>whatever the thermal demand<br/>owned match, catalog suggestion, or missing with a warning]
    PROT --> FEET[Feet, a heuristic: the sport's assumed footwear<br/>plus the lightest generic sock reaching the foot band<br/>Touring: sized on the descent<br/>Short: a warning naming the sport's usual remedy<br/>Outside the comfort score; no toe temperature]
    FEET --> XCCARRY[XC: Carry extra warmth for stops and after skiing<br/>Excluded from moving insulation and comfort]
    XCCARRY --> I[Canonical server phase assessment:<br/>actual worn regional and extremity basic clo<br/>local shortfalls and excess, moisture and clothing gaps]
    I --> DLE[Exposure limit of the worn outfit, ISO 11079 DLE:<br/>whole-body basic clo to resultant clo for the phase's wind and motion<br/>heat-storage rate S at minimal and neutral skin temperature<br/>S below 0: 144 kJ/m² heat debt ÷ abs S, more than 8 h as ISO reports<br/>S of 0 or more: not limited by whole-body cooling, no duration]
    DLE --> H[Ensemble thermal scoring and API/UI reasons<br/>consume the same phase assessment]
    H --> V[Alpine and ski touring: vent advice per selected garment and phase<br/>Only vents the catalog lists, a missing record means unknown<br/>Closed in precipitation, wind of 8 m/s or more, or a cold outfit or region<br/>Open when breathability is below target or the outfit is too warm<br/>Open-state breathability is a separate estimate: factor × Recl once<br/>Clo, targets, selection and the decision stay on the closed outfit]

    subgraph "Shared Biophysics Core — thermal-targets.ts"
        B
        RIDE
        C
        D
        E
        F
        BOUND
        PREF
    end

    subgraph "Shared Pipeline — handler.ts, gear-pool.ts"
        P
        T
    end

    subgraph "Sport-Specific — sports/*.ts"
        G
        GUARD
    end

    subgraph "Shared Feet Heuristic — footwear.ts"
        FEET
    end

    subgraph "Shared Evaluation — layer-evaluation.ts, response-builder.ts, exposure.ts"
        H
        I
        DLE
    end

    subgraph "Shared Vent Advice — ventilation.ts"
        V
    end
```

### 2. Garment Categorization and Pool Structure

Before ensemble building begins, all wardrobe garments are split into four mutually exclusive pools based on their category. Each garment belongs to exactly one pool.

```mermaid
graph TD
    W[User Wardrobe] --> DATA[Require known covered-region thermal data<br/>Carry type, standalone usage and partial coverage]
    DATA --> CAT[categorizeGarments]

    CAT --> BL[Base Layers]
    CAT --> ML[Mid Layers]
    CAT --> INS[Insulation]
    CAT --> SH[Shells]

    subgraph "Pool: Base Layers"
        BL --> BL1[base_layer]
    end

    subgraph "Pool: Mid Layers"
        ML --> ML1[mid_layer_light]
        ML --> ML2[mid_layer_heavy]
    end

    subgraph "Pool: Insulation"
        INS --> INS1[insulation_synthetic]
        INS --> INS2[insulation_down]
        INS --> INS3[outer_insulated<br/>Alpine treats these as outer layers]
    end

    subgraph "Pool: Shells"
        SH --> SH1[soft_shell]
        SH --> SH2[hard_shell]
        SH --> SH3[windbreaker]
    end

    BL1 --> SEL[Ensemble Selection]
    ML1 --> SEL
    ML2 --> SEL
    INS1 --> SEL
    INS2 --> SEL
    INS3 --> SEL
    SH1 --> SEL
    SH2 --> SEL
    SH3 --> SEL
```

### 3. Ensemble Building Flow

Running compares complete wearable moving outfits made from reviewed standalone tops, shorts or tights, optional underlayers/mids and protective outers. A thermal base is never mandatory. Shorts and short sleeves intentionally leave skin exposed; regional thermal data already includes that exposure. The running search caches shared-model regional contributions, fixes any garments spanning the upper body and legs (including arms without torso coverage), and prunes inferior regional priorities before pairing the surviving choices. Identical selection capabilities keep the first sorted ID; no candidate cap or thermal bins discard distinct outfits. It preserves actual wind/rain protection, prefers waterproof coverage in precipitation, rejects excessive warmth before filling a clothing gap, and balances whole-body/regional shortfalls and excess before using layer count and breathability as tie-breaks. Selection and final/manual evaluation use the same regional ensemble regression and calibrated targets, with the shared 0.05 clo cold tolerance. A light clothing need cannot be satisfied by overly warm full coverage; absent suitable basics remain missing requirements with generic suggestions. Requirements assess the selected combination, including outer warmth and protection, and reasons name the worn outfit. When the best available combination still misses a target, both requirements and guidance name that clothing and explain the remaining shortfall, excess warmth, or protection gap. Missing wind and rain protection are reported separately. Extra clothing for stops stays separate. Ski bibs and insulated outerwear without explicit running suitability are excluded from moving outfits. The small mismatch allowances are wardrobe heuristics, not measured physiological limits.

Cycling (#371) uses the same complete-outfit search, regional checks and requirement matching with its own inputs. Its protection policy asks for wind protection at or below 0°C or in wind over 8 m/s, and rain protection in any precipitation, for torso and legs alike; like running's, it reads ambient wind only. Riding speed enters cycling's targets instead (#374, section 1). A wind- or rain-protective garment is chosen as part of the outfit, so its warmth counts in the regional fit instead of being added on top. Ski bibs need explicit cycling suitability, but insulated outerwear and puffies stay eligible, so deep cold can use them. Cycling's targets still assume a windproof outer. The response's `ireq.outfit_checks` carries the standalone and protection checks so manual edits repeat them.

Alpine and XC compare complete base + optional mid/puffy + outer combinations for each region, accounting for outer-layer warmth before choosing a mid. They allow at most one item in each slot per covered region, including items that span multiple regions, so insulated outerwear takes the outer slot and no shell goes over it. Alpine puts a puffy only under a hard shell; XC allows one under any shell, but not under insulated outerwear. Regional budgets use the same thermal regression coefficients as ensemble scoring. Bibs cover the torso but sit under a jacket, so they fill only the legs slots. After preserving coverage and rain protection, alpine minimizes each region's combined shortfall below its minimum and excess above its neutral target, so a small overshoot never loses to a large shortfall and a large overshoot never buys a small gain. XC uses the same regional enumeration with a separate assessment: reviewed standalone coverage, actual wind/wet protection, excessive warmth before filling clothing gaps, then regional thermal fit and breathability. It permits one suitable Nordic tight or pant without an extra base or outer. XC requirements assess the selected combination, including all its warmth and protection. XC never leaves a region in underwear alone. The ski-touring climb (#372) uses the same regional enumeration with its own assessment. No base layer is mandatory, so a reviewed standalone garment can be worn alone. A hard shell or windbreaker is worn only when the climb needs wind or wet protection, or when nothing else can cover a region; otherwise it stays in the pack. Puffies and insulated outerwear always stay in the pack. The climb ranks: every region covered, no unneeded protective shell, required protection (waterproof preferred when wet), a layer that can sit next to skin, no severe excess, more than thermal underwear alone, then regional fit, breathability and fewer layers. Weather-protection scoring counts windbreakers and insulated outerwear as shells. When targets cannot be met, alpine returns the best available wearable combination. Regional warnings require both a shortfall and an available wearable alternative that could reduce it by more than 0.12 clo while preserving coverage and rain protection. The thermal comfort score and overall cold warnings still report cold conditions when regional targets are unreachable.

Every selector that chooses torso layers before the head (running, cycling, alpine, XC, the touring climb and the descent pack's upper-body layer) counts what a hood does to the head (#413). It credits a hood as the outfit check does (`hoodInsulation`: 0.45 of the hood-up value, only helmet-compatible hoods under a required helmet), then asks the accessory selector's own head choice (`hoodHeadPlanner` in `src/lib/recommendations/extremities.ts`) how far outside the head band the hat and neck piece chosen over that hood would still leave the head. That remaining shortfall or excess, in clo of the head itself, joins the regional fit term. A hood that leaves the head in band costs nothing, so a hooded top competes freely; one that pushes the head over, or two hoods where one and a hat would fit, lose to an outfit that fits as well without them; and where no hat fits, a hood that fills the head's gap counts in its favour. Protection ranks before fit, so a required shell is still worn whatever its hood, and the descent's mandatory hard shell is chosen as protection. Whether a hood worn down should count at all is #415.

```mermaid
graph TD
    START[Target Clo Range from Pipeline] --> RUNNING{Running or cycling?}
    RUNNING -->|Yes| RUNOPT[Compare complete top and leg outfit combinations<br/>Standalone coverage without mandatory thermal bases<br/>Short sleeves and shorts allowed<br/>Running: exclude unreviewed ski bibs and insulated outers<br/>Cycling: exclude unreviewed ski bibs; insulation allowed]
    RUNOPT --> RCACHE[Cache regional contributions and partial totals<br/>Fix torso/arms + leg garments; prune inferior regional choices]
    RCACHE --> RUNRANK[Actual wind/rain protection, then excess warmth<br/>Clothing coverage, thermal fit with the head's hood gap, layers, breathability]
    RUNRANK --> RUNREQ[Evaluate with shared regional regression and targets<br/>Match selected combinations or report missing basics<br/>Distinguish best available clothing from absent basics<br/>Cycling forwards its checks to manual edits]
    RUNNING -->|No| SPORT[Alpine, XC or touring climb]
    SPORT --> CACHE[Cache garment features once<br/>Reuse prefix and base/mid totals]
    CACHE --> COMB[Compare optional base, mid/puffy and outer<br/>for torso, then legs<br/>XC and the touring climb can use a standalone garment]
    COMB --> CAP[One item per slot per covered region<br/>Insulated outer replaces shell<br/>Bibs fill leg slots under a jacket]
    CAP --> RANK{Sport}
    RANK -->|Alpine| REG[Preserve coverage and rain protection<br/>Minimize combined shortfall and excess, the head's hood gap included, then layers]
    REG --> WARM[Search all compatible outfit combinations for regional maxima<br/>Keep selected coverage and rain protection]
    WARM --> WARN[Warn only when a regional shortfall<br/>can be reduced by more than 0.12 clo]
    RANK -->|XC| XREG[Actual full-region wind/wet protection<br/>Bound excess, require reviewed standalone coverage<br/>Fit regional bands and the head's hood gap, then breathable and fewer layers]
    XREG --> XREQ[Match selected combinations or report gaps<br/>Carry stop warmth separately]
    RANK -->|Touring climb| TREG[Cover every region, no unneeded protective shell, wind/wet protection<br/>A layer next to skin, no severe excess, more than underwear alone<br/>Fit regional bands and the head's hood gap, then breathable and fewer layers<br/>Puffies and insulated outers stay in the pack]
    TREG --> TPACK[Descent pack per region, only where it falls short of the descent minimum:<br/>hard shell if the climb wore none, a fleece or puffy for torso/arms<br/>whose gap counts the descent head's hood gap, over-pants for the legs]
    HOODGAP[Hood gap: hood credit as the outfit check counts it<br/>Head choice the accessory selector would make over it<br/>Remaining shortfall or excess beyond tolerance, head clo] -.-> RUNRANK
    HOODGAP -.-> REG
    HOODGAP -.-> XREG
    HOODGAP -.-> TREG
    HOODGAP -.-> TPACK
```

### 4. Sport Ensemble Variants

Sports differ in candidate generation, ranking, budget model, and layer handling.

```mermaid
graph TD
    SPORT{Sport} --> RUN[Running]
    SPORT --> BIKE[Biking]
    SPORT --> ALP[Alpine Skiing]
    SPORT --> XC[XC Skiing]
    SPORT --> TOUR[Ski Touring]

    subgraph "Running — complete outfit search"
        RUN --> R1[Standalone top and shorts or tights<br/>Optional base, mid and outer combinations]
        R1 --> R2[Fix shared garments, prune regional choices<br/>Pair survivors using cached shared-model contributions<br/>One item per layer slot and covered region]
        R2 --> R3[Same regional ensemble model and targets<br/>as final and manual evaluation]
        R3 --> R4[Protection and thermal fit before breathability<br/>Fit counts the hood's head gap<br/>Missing suitable basics remain clothing gaps]
        R4 --> R5[Reasons describe worn outfit<br/>Stop layers are separate]
    end

    subgraph "Biking — running's complete outfit search"
        BIKE --> B1[Standalone top and shorts or tights<br/>Optional base, mid or puffy and outer<br/>Insulated outerwear allowed, ski bibs excluded]
        B1 --> B2[Cycling protection policy, ambient wind only:<br/>wind at or below 0°C or over 8 m/s<br/>rain in any precipitation]
        B2 --> B3[Protective outer counted in the regional fit<br/>Hood head gap counted as in running<br/>Same regional model and targets<br/>as final and manual evaluation]
        B3 --> B4[Clothing requirements and gaps<br/>Targets assume a windproof outer and riding air speed]
    end

    subgraph "Alpine Skiing"
        ALP --> A1[Compare complete regional outfits]
        A1 --> A2[One base + at most one mid/puffy<br/>+ one outer per region]
        A2 --> A3[Insulated outerwear occupies outer slot<br/>Puffies pair only with hard shells or no outer]
        A3 --> A4[Budget all layers by regional clo<br/>Balance shortfalls against excess warmth<br/>Helmet-compatible hoods count toward the head]
        A4 --> A5[60/40 ski-and-lift cycle IREQ<br/>at time-weighted metabolism and relative wind<br/>Convert cycle target to basic clo<br/>Exposure limit for the cycle<br/>Target heuristic follows the chairlift]
        A5 --> A6[Vent advice: skiing follows the shared rules<br/>Close vents for the chairlift]
    end

    subgraph "XC Skiing — regional builder shared with alpine"
        XC --> X1[Compare complete regional outfits:<br/>torso and legs independent]
        X1 --> X2[Standalone Nordic tights/pants or layered outfits<br/>Wind/wet needs follow exposure and precipitation<br/>Unknown usage and underwear alone cannot meet coverage]
        X2 --> X3[Insulated outerwear occupies outer slot<br/>Puffies fit under any shell, not insulated outerwear]
        X3 --> X4[Actual protection, bounded excess, coverage and regional fit<br/>with the hood's head gap, then breathable and fewer layers]
        X4 --> X5[Thin functional XC accessories use local bands<br/>Carry extra warmth for stops, outside moving score]
    end

    subgraph "Ski Touring"
        TOUR --> T1a[Triple-phase IREQ:<br/>uphill / downhill / transition]
        T1a --> T2a[Climb: regional search shared with alpine and XC<br/>torso/arms and legs fitted separately<br/>standalone garments allowed, no mandatory base<br/>fit counts the climb hood's head gap]
        T2a --> T3a[Puffies and insulated outerwear excluded<br/>from the climb — pack items only<br/>Catalog: climb garments need an uphill score of 6]
        T3a --> T4a[Descent = climb clothing + pack:<br/>hard shell if the climb wore none<br/>a fleece or puffy and over-pants only where a region<br/>falls short of its descent minimum]
        T4a --> T6a[Pack layers that reach the minimum first<br/>then share of the region's gap closed, a shortfall counting double an excess,<br/>traded against weight; a light pack weighs weight more and may stop short<br/>When none reaches it: smallest remaining gap, weight only breaks ties<br/>One over-pant; the catalog's warmest is a 2.4 clo belay pant, #412<br/>Legs still short: guidance says the pack won't fully cover them]
        T6a --> T5a[Transition protocol:<br/>urgent / quick / normal<br/>names the insulation and leg layer to add]
        T5a --> T7a[Vent advice: the climb follows the shared rules<br/>Close vents at the transition, a protocol step<br/>Keep them closed for the descent]
    end
```

### 5. Shell Exclusion Rules

Shell selection varies significantly by sport. This decision tree shows when and which shells are considered.

```mermaid
graph TD
    START{Which sport?} --> RUN[Running]
    START --> BIKE[Biking]
    START --> ALP[Alpine]
    START --> XC[XC Skiing]
    START --> TOUR[Ski Touring]

    RUN --> RCHECK{Policy wind or wet protection needed?}
    RCHECK -->|Yes| RPROTECT[Compare actual protective properties and coverage<br/>Prefer waterproof coverage in precipitation<br/>Protection takes priority over thermal budget]
    RCHECK -->|No| ROPT[Outer optional within complete outfit<br/>Keep only when it improves thermal fit]
    RPROTECT --> RRANK[Rank complete outfit using shared regional model<br/>No extra shell over insulated outerwear]
    ROPT --> RRANK
    RRANK --> RGAP[Warn and report clothing gaps<br/>when available protection is insufficient]

    BIKE --> BCHECK{Cycling policy: at or below 0°C,<br/>wind over 8 m/s, or precipitation?}
    BCHECK -->|Yes| RPROTECT
    BCHECK -->|No| ROPT

    ALP --> AOUT[Compare shell or insulated outer<br/>as part of each regional outfit]
    AOUT --> AWET{Precipitation?}
    AWET -->|Yes| AWP[Prefer waterproof outer coverage]
    AWET -->|No| ABUDGET[Fit regional insulation targets]
    AWP --> ABUDGET
    ABUDGET --> ACAP[One outer per covered region<br/>No shell over insulated outerwear<br/>Bibs sit under the jacket]

    XC --> XNEED[XC exposure: max of ambient and exposure floor<br/>Ordinary motion stays in the existing insulation correction<br/>Rain/mixed/near-melting snow is wet; colder snow is dry]
    XNEED --> XREQ[Protect full torso/arms and legs using actual properties<br/>Standalone garments can supply protection]
    XREQ --> XFIT[Freezing alone never forces an extra garment<br/>Fit regional bands and standalone coverage<br/>then prefer breathable outers, evap ≥ 0.20]
    XFIT --> XCAP[One outer per covered region<br/>No shell over insulated outerwear]

    TOUR --> TNEED{Climb needs wind or wet protection?<br/>Wind: XC thresholds at the climb's 0.3 × wind<br/>Wet: rain, mixed or near-melting snow}
    TNEED -->|Yes| TPROT[Hard shells and windbreakers can be worn on the climb<br/>Protection ranks before warmth<br/>Waterproof preferred when wet]
    TNEED -->|No| TKEEP[Hard shells and windbreakers stay in the pack<br/>unless nothing else covers a region<br/>Soft shells stay climb candidates by fit]
    TPROT --> TDESC[Descent: a hard shell from the pack<br/>if the climb torso wore none]
    TKEEP --> TDESC
    TDESC --> TLEGS[Descent over-pants: insulation only over shell or insulated pants<br/>no second soft shell over soft-shell pants]
```

### 6. Extremity Selection

Every sport and phase chooses hand, head and neck warmth against its local min/max bands with one selector (`selectPhaseAccessories` in `src/lib/recommendations/extremities.ts`), under that phase's own policy. Running/XC take theirs from the sustained-activity policy: going without competes with known suitable gear, and functional XC gloves have a separate pole-grip purpose. Cycling, alpine and the ski-touring climb and descent (#370) keep gloves on whatever the thermal budget, so thin gloves up to XC's 0.33 clo liner allowance aren't judged as overheating. With no gloves available, the gloves are reported missing even when the hands need no warmth. Alpine and the touring descent wear a ski helmet and cycling a bike helmet, whatever the thermal budget; the helmet and any helmet-compatible hood count in the head budget (a worn hood at 0.45 of its hood-up value, the weight the bands were tuned with), only head warmth marked helmet-compatible is worn under it, and a helmet that alone exceeds the band sets the head's upper limit. When nothing fits, the nearest option wins, with a shortfall counting double an excess, so a much warmer item never wins just because it is the only one. Catalog temperature ratings (active for running, XC, cycling and the climb; static for alpine and the descent) check the heuristic bands in deep cold: items rated for these conditions win, the lightest rated item that reaches the band's minimum is preferred to a closer one that falls short, and the lightest rated choice sets the upper limit that scoring and manual checks use. Where no rated item reaches the band (descent and chairlift hands and head in deep cold), the warmest rated choice bounds the selection and the shortfall stays in the assessment, the warnings and the comfort verdict. The recommendation, the descent evaluation and manual edits are judged against the same reported limits (`ireq.extremity.max`, `descent_breakdown.extremity_ireq.max`). Helmets are required protection, kept apart from optional warmth: each gear recommendation reports the helmet as a requirement, either an owned match, a catalog suggestion that is never presented as owned, or missing, with a warning and a generic suggestion. A targets-only response, returned when no usable garments are available, has no helmet requirement.

The head choice is shared with the torso selectors (#413): `hoodHeadPlanner` runs the same helmet, hat and neck choice for a given hood credit, so the outfit search knows what each hood leaves for the head before the accessories are picked, and the accessories are then chosen against the band minus the worn hood's credit (section 3). The helmet itself is never traded for clothing: it is chosen from the pool first, and only decides which hoods count.

Hand and head clo, for catalog items and for the local bands, is on the part-manikin scale (#376): total insulation on a hand or head manikin minus the bare manikin's air layer, anchored to USARIEM T18-01 and T22-14. The catalog's earlier estimates ran higher by a nearly constant factor per part, so items and bands both carry it (`ACCESSORY_CLO_SCALE`: hands 0.60, head 0.45), and so do the selection tolerance and the comfort verdict's local terms. Selection stays where it was apart from rounding to 0.01 clo. See [catalog-accessory-clo.md](docs/catalog-accessory-clo.md).

```mermaid
graph TD
    EXT[Server sport and phase policy<br/>Local minimum, neutral and upper limits] --> MODE{Sustained running or XC?}
    MODE -->|Yes| SUSTAINED[Bare hands and no thermal headwear compete<br/>XC: dexterous pole-grip gloves when any exist<br/>Wind and wet glove warnings]
    MODE -->|No: cycling, alpine, touring climb and descent| PHASE[Gloves stay on: thin gloves up to 0.33 clo<br/>are within the hand limit<br/>Prefer waterproof gloves in precipitation<br/>and windproof ones in exposed phases<br/>No gloves available: reported missing]
    PHASE --> HELMET{Sport or phase requires a helmet?<br/>Alpine and touring descent: ski helmet<br/>Cycling: bike helmet}
    HELMET -->|Yes| REQUIRED[Required helmet worn whatever the budget<br/>Counts in the head budget, with a worn hood at 0.45 of its hood-up value<br/>Only helmet-compatible head warmth and hoods under it<br/>Helmet alone above the band sets the head limit]
    REQUIRED --> HREQ{Helmet of that type available?}
    HREQ -->|In the wardrobe| HOWNED[Requirement: owned match]
    HREQ -->|In the catalog| HCAT[Requirement: catalog suggestion, not owned]
    HREQ -->|None| HMISS[Requirement missing with a generic suggestion<br/>and a warning; never dropped or claimed as owned]
    HELMET -->|No: touring climb| NOHELMET[No helmet from thermal selection<br/>Every worn hood counts]
    SUSTAINED --> RATED
    REQUIRED --> RATED
    NOHELMET --> RATED[Prefer items rated for the conditions:<br/>minimum rating at most air temperature + 10°C<br/>active for running, XC, cycling and the climb<br/>static for alpine and the descent<br/>Neck pieces must be rated]
    RATED --> HAND[Hands: prefer gloves within the local band<br/>Touring descent prefers the climb pair when it fits]
    RATED --> HEAD[Head plus neck combinations share one budget<br/>with the helmet and worn hood<br/>A neck piece completes a helmet or hood, never a bare head<br/>Over a balaclava only when nothing else allowed reaches the minimum<br/>Deep cold: a head short with the helmet and hood alone gets a hat]
    HAND --> FIT{Anything within the band?}
    HEAD --> FIT
    FIT -->|No| NEAREST[Nearest option: shortfall counts double an excess<br/>Deep cold, rated and unrated gear owned:<br/>never go without; lightest rated option reaching the minimum,<br/>else the warmest rated, shortfall still reported]
    NEAREST --> LIMIT[Lightest rated choice above the band<br/>raises that part's upper limit]
    FIT -->|Yes| STATE
    LIMIT --> STATE[Report selected, not needed,<br/>missing suitable gear, or unknown data<br/>Explain thermal or functional purpose]
    STATE --> MATCH[Running/XC head requirements prefer selected head warmth<br/>Neck fallback only when no head layer is selected]
    STATE --> EDIT[Recommendation, descent evaluation and manual edits<br/>use the same reported limits, raised ones included<br/>Catalog data and worn hoods resolved on server<br/>Cold shortfalls and local excess affect comfort]
    HEAD -.->|Same choice for any hood credit| PLAN[hoodHeadPlanner: the head's remaining gap<br/>for each candidate outfit's hoods<br/>joins the torso selectors' fit]
```

#### Feet (#405, a heuristic)

Feet get a sock suggestion, not a selection: no catalog or wardrobe item covers them yet. Each sport assumes the footwear it dictates (running shoes, cycling shoes, XC, alpine or touring boots) with an estimated insulation, and `assessFootwear` in `src/lib/recommendations/footwear.ts` picks the lightest generic sock weight whose footwear-plus-sock clo reaches the foot band's minimum, at a 0.03 clo tolerance. Alpine and touring boots take sock weights up to midweight only, since a fitted shell leaves no room for a heavyweight sock. When even the warmest allowed sock falls short, the assessment is `short` and a warning names the sport's usual remedy (toe covers or overshoes, overboots, boot heaters or boot covers) without counting any insulation for it. The touring sock is sized on the descent, the colder phase. The result is `recommendation.footwear`; its message is a guidance line, or a warning when short. Feet aren't part of the comfort score, the verdict or manual edits, and nothing here is a toe temperature, a frostbite risk or an exposure time.

Clo is on USARIEM T18-01's foot part-manikin scale (total minus the bare manikin's air layer). Only the midweight sock (T18-01's sock, 0.39 clo) is measured; the other sock weights (0.20, 0.30, 0.50) and every footwear value (shoes 0.15, XC boots 0.35, touring boots 0.60, alpine boots 0.70) are estimates, with that sock and T18-01's extreme-cold bootie (1.42) as reference points rather than bounds. See [footwear-heuristic.md](docs/footwear-heuristic.md).

```mermaid
graph TD
    FIREQ[Whole-body IREQ of the phase the hands and head follow] --> FBAND[Foot band: foot multiplier × wind factor<br/>× temperature factor from 0.8 to 1<br/>Running, XC, cycling, touring climb: tapered like the hand band<br/>No CoWEDA buffer: it comes from finger errors]
    FBAND --> FWEAR[Sport's assumed footwear, estimated clo<br/>never chosen, never owned]
    FWEAR --> FSOCK{Lightest allowed sock where<br/>footwear + sock reaches the band minimum?}
    FSOCK -->|Yes| FSEL[Selected: guidance line<br/>Thinnest sock above the band: enough, no warning]
    FSOCK -->|No| FSHORT[Short: warmest allowed sock<br/>Warning names the sport's usual remedy<br/>Remedy insulation not counted]
    FSEL --> FOUT[recommendation.footwear<br/>Outside comfort score, verdict and manual edits]
    FSHORT --> FOUT
```

### 7. Thermal Targets and Comfort

The response's `recommendation.evaluation` and manual `POST /api/v1/ensembles/evaluate` share `evaluatePhase`. Touring exposes a separate `descent_evaluation`; packed layers never raise climb insulation. Pack items say which body regions they cover, so the descent's manual check puts packed pants on the legs. `decision.status`, `summary`, `reasons` and `warnings` are server-owned. The legacy `riskType` is retained for saved-outfit compatibility; it is a thermal mismatch direction, not a medical diagnosis. UI judgments must use the server summary rather than infer comfort from a score.

The same assessment reports the outfit's exposure limit (`evaluation.exposure`): ISO 11079's duration-limited exposure (DLE) from the worn whole-body clo, corrected to resultant insulation for the phase's wind, motion and assumed outer fabric. The heat-storage rate S uses `calculateIreq`'s heat balance, so an outfit at IREQ is in balance. With S < 0 the limit is the 144 kJ/m² heat debt ÷ |S| (more than 8 h is reported as such), at both the minimal (30°C skin) and neutral (33.7°C) criteria. With S ≥ 0 there is no duration: whole-body cooling doesn't limit the exposure. Responses carry each phase's `exposure_conditions`, which manual edits send back, so edited outfits get their own limit from the server. It is a whole-body heat-debt time only, not a core-temperature, frostbite or hand/foot limit, and it runs longer than ISO's own program at low output in light wind (no skin evaporation, fixed skin temperatures). See [Exposure limits](docs/exposure-limits.md).

The old fixed +0.3 clo extension no longer makes an outfit comfortable. Whole-body excess uses a 0.01 clo numerical tolerance (the reported 0.353 versus 0.18–0.31 case is warmer); local excess uses the same 0.05 clo tolerance as local deficits. Upper targets are the phase's regional/neutral bands or the explicit accessory limits every sport reports, including the thin-glove allowance, a required helmet and the lightest rated choice in deep cold. Small differences produce adjustment guidance without an injury warning. Significant mismatch messages retain conservative engineering allowances relative to the phase band; no numerical sport calibration or physiological safety threshold is introduced here. Field validation remains necessary. Missing regional catalog data or custom arm estimates produce unknown comfort; missing suitable clothing produces an incomplete outfit rather than an ideal outfit scored as worn. Existing evaporative resistance reasoning (#67) stays separate from clo.


Body-part targets are bands, like the whole-body target range. Whole-body and regional bands are converted from resultant IREQ to basic garment clo using each phase’s wind, movement and assumed outer permeability; the conversion never lowers a positive resultant requirement. Recommendations and manual edits compare actual regional garment clo with the same basic-clo phase bands. Standalone scoring retains its regional permeability conversion when no canonical phase assessment is supplied. Running targets assume only wind-resistant fabric when wind protection is required; a wet-only requirement accepts water-resistant fabrics with no known wind rating, so it cannot imply a membrane. These conservative targets stay independent of wardrobe ownership.

Running, XC, cycling and the ski-touring climb taper added cold margins while preserving the calculated whole-body heat-balance minimum; mild air alone cannot erase a positive requirement for a smaller body or an easy effort. Alpine and the touring descent keep full margins (#374). Torso, arms and legs each get the whole-body band, in every sport and phase (#375). The regional multipliers that used to ask arms and legs for up to 1.27× and 1.4× the torso's clo in running, cycling, XC and touring had no source, and USARIEM T21-03's measured cold-weather ensembles put less on the limbs than on the torso, not more (arms 0.56–0.87×, legs 0.19–0.91×). Equal shares are an assumption until regional evidence supports a bias. The multipliers stay rescaled to a 0.5 / 0.25 / 0.25 weighted mean of 1 (a SWTTR convention rather than measured body areas), so an outfit with every region at its minimum sits exactly at the whole-body minimum. Hands and head scale the whole-body IREQ of the phase they follow; alpine uses the skiing phase, since its extremity multipliers already add chairlift and wind exposure. These local targets are heuristics, so running, XC, cycling and the touring climb taper their full bands to permit zero thermal accessory requirements in suitable mild conditions. The comfort status, the body-part pills, and the comfort score all judge shortfalls against the bottom of each band, in `src/lib/biophysics/comfort.ts`. Every sport applies the same 0.05 clo tolerance above its explicit accessory upper limits during selection and manual evaluation, restated on the part-manikin scale for hands (0.03) and head (0.0225). XC allows existing thin liner gloves up to 0.33 clo (plus that tolerance) for pole grip, and cycling, alpine and touring allow the same for the gloves they keep on; this is a catalog-based engineering allowance, not a physiological threshold.

Whole-body clo here is the 0.5 / 0.25 / 0.25 mean of torso, arm and leg clo. It leaves out head, hands and feet, so it reads several times higher than a manikin's whole-body clo for the same cold-weather outfit (5.9 against 1.7 for one USARIEM T21-03 ensemble) and is comparable only with SWTTR's own targets. The API's `total_clo` and `totalClo` and the app's total clo are this number. The [algorithm review](docs/algorithm-review.md) lists this with the other assumptions that have no support yet: metabolic rates for alpine and the touring descent, the Compendium mappings and riding speeds chosen for cycling and the climb, air speed from movement, the extremity multipliers, and the margins.

```mermaid
graph TD
    BALANCE[Whole-body heat-balance minimum<br/>Cycling: at riding air speed] --> RANGE[Whole-body target range<br/>Running, XC, cycling, touring climb taper added margins only<br/>Taper reads ambient wind, never riding speed<br/>Minimum never below heat balance]
    RANGE --> SPLIT[Torso, arms and legs each get the whole-body band<br/>every sport and phase: no regional bias without evidence<br/>0.5 / 0.25 / 0.25 weighted mean equals the whole-body band]
    SPLIT --> REG[Convert whole-body and regional bands to basic clo<br/>Phase-specific wind, motion and outer permeability<br/>Shared clothing area factor<br/>Never below resultant heat balance]
    PIREQ[Whole-body IREQ of the phase the hands and head follow<br/>alpine: skiing phase] --> EXT[Hand and head targets:<br/>activity multiplier × wind factor<br/>× temperature factor from 0.8 to 1<br/>+ CoWEDA-inspired extremity buffer<br/>× part-manikin scale: hands 0.60, head 0.45<br/>Running, XC, cycling, touring climb: taper both bands and buffer<br/>Wind factor reads ambient wind<br/>Allow zero thermal coverage in mild dry exercise]

    PIREQ --> FOOT[Heuristic foot band:<br/>foot multiplier × the same wind and temperature factors<br/>no CoWEDA buffer, tapered like the hand band<br/>Sizes the sock suggestion only, not a comfort input]
    FOOT --> PREFBAND
    RANGE --> PREFBAND[Running/XC Run Warm or Run Cold:<br/>each band narrowed by a quarter from one side<br/>never below a minimum or above an upper limit<br/>XC keeps the pole-grip glove allowance]
    REG --> PREFBAND
    EXT --> PREFBAND
    PREFBAND --> DEC{Comfort decision}
    EDIT[Manual outfit edits:<br/>UUID references or explicit source-free estimates<br/>Ownership and names do not trigger checks] --> LOOKUP[Server resolves catalog regional data<br/>Public rows reused for up to 30 seconds<br/>Custom items always read for signed-in owner]
    LOOKUP --> PICKER[Picker and packed garments use the same<br/>server status, regional clo and provenance]
    LOOKUP --> KNOWN{All worn items have usable thermal data?}
    KNOWN -->|Yes: regional averages already include partial coverage| DEC
    KNOWN -->|No| UNKNOWN[Comfort unknown with missing body areas<br/>No total clo, decision or score]
    DEC -->|Whole body more than 0.05 clo below the range<br/>or local shortfall beyond 0.05 clo| COLD[Cooler than recommended]
    DEC -->|Whole body more than 0.01 clo above the range<br/>or local excess beyond 0.05 clo| HOT[Warmer than recommended]
    COLD --> MIX{Both local cold and excess warmth?}
    HOT --> MIX
    MIX -->|Yes| UNEVEN[Uneven warmth<br/>Extra torso warmth never covers bare required regions]
    DEC -->|Within numerical tolerances| OK[Likely comfortable<br/>Estimated fit, never Optimal or a confidence percentage]
    DEC --> WARN[Separate significant mismatch warnings<br/>Cold gap exceeds band width, with a 0.2 clo floor<br/>Warm excess exceeds the larger of<br/>band width and the legacy 0.3 clo allowance<br/>Engineering heuristics, not medical risk thresholds]
    KNOWN -->|Yes, with the phase's exposure conditions| EXPO[Exposure limit from worn whole-body clo<br/>basic to resultant clo, then heat-storage rate S<br/>S below 0: 144 kJ/m² ÷ abs S at minimal and neutral skin<br/>S of 0 or more: no duration, not limited by whole-body cooling<br/>Whole-body heat debt only, not core or extremity injury time]
    DEC --> MOISTURE[Existing evaporative-potential heuristic<br/>Report moisture limitation separately<br/>Never change fabric insulation]
    OK --> S1[Score 85 to 100 by distance from band midpoint]
    COLD --> S2[Score 85 × share of needed insulation<br/>at the worst-covered part, including 0.5 clo surface air]
    HOT --> S3[Existing linear excess score to half-score<br/>then a smooth positive tail for severe excess<br/>or the local cold score if lower]
    LOOKUP --> ACTUAL[Recompute worn arms and hood from current catalog items<br/>Carried clothing contributes only when worn in that phase]
    ACTUAL --> DEC
    DEC --> GAP[Missing standalone clothing or functional protection:<br/>explicit incomplete status, separate from unknown data]
    DEC --> UI[API, edited outfit status, body-area pills and explanations<br/>use this phase assessment<br/>Narrowed targets add a reason naming Run Warm or Run Cold]
    UI --> STALE[Pending or failed edit: retain outfit and labeled previous verdict<br/>Hide current score, body statuses and reasons until evaluated]

```

## Getting Started

### Prerequisites

- Node.js 22 (CI's version; Next.js 16 needs 20.9 or newer)
- npm

### Install

```bash
npm install
```

### Environment Variables

Create a `.env.local` file:

```bash
# Clerk authentication
NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=pk_...
CLERK_SECRET_KEY=sk_...
# Signing secret of the Clerk webhook endpoint that deletes an account's data
# (optional; /api/webhooks/clerk returns 503 without it). See docs/account-deletion.md.
CLERK_WEBHOOK_SIGNING_SECRET=whsec_...

# Supabase: persistent wardrobe, preferences, trips, and calibrated gear data.
# The service-role key is server-only (never prefix it with NEXT_PUBLIC_).
NEXT_PUBLIC_SUPABASE_URL=https://<project-ref>.supabase.co
SUPABASE_SERVICE_ROLE_KEY=your_service_role_or_secret_key

# Paid agent API (optional; /api/agent/* returns 503 without it).
# See docs/paid-agent-api-mpp.md.
MPP_SECRET_KEY=...

# Trip place search (optional; server-only). Without it, location search says
# it's unavailable, but stays can still be saved with an address or typed
# coordinates. See docs/trip-locations.md.
GEOAPIFY_API_KEY=...

# Anonymous page-view analytics (optional; off without them, and always off in
# the iPhone and Mac apps). Use the PostHog project token (phc_...), never a
# personal API key. Stripe Projects writes them to .env as SWTTR_ANALYTICS_API_KEY
# and SWTTR_ANALYTICS_HOST. Settings live in src/lib/analytics.ts; anything beyond
# page views needs a privacy policy update first.
NEXT_PUBLIC_POSTHOG_KEY=phc_...
NEXT_PUBLIC_POSTHOG_HOST=https://us.i.posthog.com
```

Without Supabase configured, database-backed API routes return 503. The home page then falls back to static layer recommendations from `src/data/layerRecommendations.json`, or shows a Try again prompt for activities that have none.

### Development

```bash
npm run dev
```

Open `http://localhost:3000` in your browser.

### Build

```bash
npm run build
```

### Checks

CI runs these on every pull request (production builds come from Vercel):

```bash
npm run lint        # ESLint, zero warnings allowed
npm run typecheck   # next typegen + tsc
npm run knip        # unused files, exports, and dependencies
npm test -- --run   # Vitest
```

## Testing

This project uses Vitest with React Testing Library.

```bash
# Run all tests (watch mode by default in dev)
npm test

# Run tests with UI
npm run test:ui

# Run tests with coverage
npm run test:coverage
```

Route tests use `src/test/fakeSupabase.ts`, an in-memory stand-in for the Supabase query builder. The recommendation golden tests run against `src/test/fixtures/gear-catalog.json`, a snapshot of the real gear catalog.

The alpine outfit search retains parity tests against its previous implementation; XC has standalone/protection behavioral tests. The shared search also has an isolated [performance benchmark](docs/regional-outfit-performance.md).

Trip packing reports one coverage record per trip date, with forecast availability separate from clothing guidance. It uses the static table (Alpine, XC and Hiking; Climb is an explicit hiking approximation), rather than the sport-specific biophysics endpoints. Partial daytime forecasts remain visible, past/out-of-window dates stay planned, and saved manual kits are reviewed separately until packing can derive requirements from those kits. Packing fetches forecasts only for stops needed by automatic guidance, with up to three requests in flight, and labels skipped weather requests explicitly. Missing day plans can be restored from day detail without overwriting existing plans. Trip day weather is summarized server-side by the authenticated `/api/v1/trips/[id]/days/[date]/weather` route.

Trip subpages share an in-memory snapshot through their layout, scoped to the trip and Clerk session. Saves refresh it before returning to the overview; navigation and returning to a visible tab recheck snapshots older than one minute without hiding the current page. Switching trips, accounts, or sessions drops the snapshot. Packing-only visits do not fetch an unused full-trip snapshot. Public Open-Meteo responses use Next's Data Cache with five-minute revalidation, and simultaneous requests for the same coordinates share one provider request. User and trip data are never stored in that server cache.

## Project Structure

```
src/
  app/
    api/
      agent/recommendations/  # Paid (MPP) mirrors of the v1 recommendation routes
      v1/recommendations/     # One route per sport, built from lib/recommendations
      v1/ensembles/evaluate/  # Evaluates edited layers against the targets
      v1/trips/               # Trips, stops, crew, days, kits, group gear, pack list
      wardrobe/               # Wardrobe items, catalog, custom items
      preferences/            # User preferences
      weather/, geocode/      # Open-Meteo forecast and location search
      plan-ahead/             # Multi-day forecast plan
      packing-list/           # Packing list for a plan
      media/                  # Brand logos and item images
      webhooks/clerk/         # Clerk webhooks: deletes a deleted account's data
    trips/                    # Trips pages
    wardrobe/                 # My Gear page
    faq/                      # FAQ page
    page.tsx                  # Home: pick an activity and Gear Up
  components/
    layers/                   # Recommendation view: weather header, gauges, body-part sections, layer picker
    trips/                    # Trip UI primitives
    wardrobe/                 # Wardrobe components
    ui/                       # shadcn/ui components (vendored)
    LayerDisplay.tsx          # Recommendation view
  data/
    activities.ts             # Activity definitions
    layerRecommendations.json # Static layers for signed-out users
    ski-resorts.json          # Resort catalog from OpenSkiData (ODbL); see docs/ski-resort-catalog.md
  hooks/                      # Client hooks: useGearUp, usePreferences, useWardrobe, useTrip, ...
  lib/
    api.ts                    # Route helpers: requireUser, readJson, jsonError
    biophysics/               # Thermal models: IREQ, targets, CoWEDA buffer, ensembles, scoring
    recommendations/          # Recommendation pipeline, sport modules, layer evaluation
    payments/mpp.ts           # Paid agent API (MPP)
    supabase.ts               # Server-only service-role client
    trips.ts                  # Trip data access and requireTripAccess
  test/                       # Supabase fake and test fixtures
  types/                      # API contracts shared by server and client, and domain types
  proxy.ts                    # Clerk middleware (Next 16's name for middleware.ts)
```

## Database (Supabase)

The app uses a biophysics-based garment database with calibrated thermal properties. See `supabase/migrations/` for the full schema. Key tables:

- `garments` - Clothing items with brand, model, category, and body coverage
- `garment_thermal_properties` - Rcl (thermal resistance) and Recl (evaporative resistance)
- `garment_protection` - Wind and water resistance ratings
- `garment_activity_ratings` - Activity-specific suitability scores
- `handwear` / `headwear` - Extremity items with thermal properties
- `user_wardrobe` - Links users to their owned gear
- `user_custom_items`, `user_item_mappings`, `user_preferences` - Per-user data
- `catalog_item_reports` - People's reports of catalog problems, triaged by hand ([docs](docs/catalog-reports.md))
- `trips`, `trip_stops`, `trip_members`, `trip_days`, `trip_member_day_kits`, `trip_group_gear` - Trips/crew planning

**Access model:** the browser never talks to Supabase. API routes use the service-role key (`src/lib/supabase.ts`, guarded by `server-only`) and enforce per-user access in code, for example with `requireUser()` in `src/lib/api.ts` and `requireTripAccess()` in `src/lib/trips.ts`. Migration `014_restrict_to_service_role.sql` revokes all table access from the public `anon`/`authenticated` roles, so the anon key grants nothing.

**Deleted accounts:** Clerk's `user.deleted` webhook deletes the account's data, and its trips for their whole crew, through `delete_user_data`. A new column that holds a user ID needs adding there; see `docs/account-deletion.md`.

**Applying migrations:** production's migration history doesn't match the numbered files here (some migrations were applied by hand), so don't `supabase db push` the whole folder. Apply new migrations individually, for example in the SQL editor or with the Supabase MCP `apply_migration`.

## Deployment

The app is hosted at `swttr.vercel.app`.

The outside services it depends on, their free-tier limits and what would need a paid plan are listed in [docs/third-party-services.md](docs/third-party-services.md).

Deploy your own instance with Vercel:

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https://github.com/yourusername/swttr)
