# SyncMind Minimalism & Tactile Craft Design Specification

> **Role:** HCI, Color Theory & Tactile Interaction Specification for SyncMind (`IssuePanelView`, `ProjectPageView`, `UiPrimitives`, `BlastRadiusSvg`, `styles.css`).
> **Design Philosophy:** **Calm Intellectualism & Tactile Precision** — inspired by Linear, Stripe, Raycast, and Notion, while remaining 100% native to Atlassian Design System (`--ds-*`) tokens across Light and Dark modes (zero neon, zero purple AI-slop, zero heavy box clutter).

---

## Part 1 — Autopsy of Current UI (`media_1797709741632_9855fdfe.png`)

Inspecting the live Jira Issue Panel screenshot alongside `styles.css` and `IssuePanelView.tsx` reveals **8 concrete visual and cognitive defects** that directly explain why the interface feels sharp, chaotic, flat, and exhausting:

| # | Defect Observed in Screenshot & Code | Psychological / HCI Failure | How This Redesign Eliminates It |
|---|---|---|---|
| **1** | **5× Redundant Amber/Orange Alarm Clutter in One ~700px Viewport:** (1) Top `SPEC CHANGED` pill, (2) Orange `100%` ring + orange progress bar even though 100% of requirements are verified, (3) Center hero nested amber-bordered box (`Requirements or linked specs changed...`), (4) Full-width amber-bordered `3 active alerts · 3 spec drift alerts` bar directly below it, (5) Bottom-right `SPEC CHANGED (100%)` pill in the receipt header. | **Alarm Fatigue & Signal Dilution.** Repeating the exact same drift state 5 times in bright orange/amber induces anxiety rather than calm clarity, and colors a `100%` completion score orange (contradicting mental models of progress). | Consolidate into **one calm tonal status line** inside the hero + **one quiet collapsible alert pill-bar** (soft desaturated amber wash, no heavy 4px orange stripe). Remove the duplicate nested orange box and duplicate receipt-header verdict pill. Color the verification progress bar strictly by verification health (`100%` = calm sage green; partial = muted brand/slate; failed = soft terracotta). |
| **2** | **Nested Sharp-Box ("Card-in-Card-in-Card") Syndrome:** Outer `1px solid #dfe1e6` hero box → two sharp vertical `1px solid` column dividers → an inner `1px solid #e2b203` `4px`-radius box → flat `4px`-radius buttons inside `8px`-radius cards. | **Visual Sharpness & Edge Noise.** Hard 1px gridlines and tiny `4px` corners fragment attention into dozens of sharp rectangles instead of serene, cohesive surfaces. | Replace harsh solid borders with **tonal surface layering** (sunken canvas `#F7F8FA` / `#14171A` + elevated `#FFFFFF` / `#1D2125` cards with soft multi-stop ambient shadow and `6%–10%` hairline ring). Increase radii to `8px` (controls), `12px` (cards/tracks), `14px` (hero). Ban nested bordered boxes inside cards. |
| **3** | **2 Competing Bright-Blue Primary CTAs Simultaneously Visible:** `Run Shadow Audit` (top-right `#0c66e4`) and `Post Receipt to Jira Comment` (bottom-left `#0c66e4`) compete in the exact same viewport, plus bright blue active tab underline. | **Hick's Law & Broken Focal Hierarchy.** When two solid primary buttons shout at equal luminance, the user hesitates and loses their mental entry point. | Enforce the **Rule of One Primary CTA per Viewport**: `Run Shadow Audit` (Issue Panel) and `Connect IDE / Agent` (Control Plane) are the *sole* solid brand buttons above the fold. Demote `Post Receipt to Jira Comment` to a crisp tactile secondary surface button with subtle brand-tinted hover. |
| **4** | **Dead, Flat, Non-Clicky Controls & Blurry Hover Scale:** Buttons use flat `1px solid` borders, `4px` corners, zero specular highlight, and `.sm-btn:hover` scales `scale(1.02)` (causing subpixel text blur and floatiness instead of crisp physical actuation). | **Lack of Tactile Affordance.** Elements feel like inert HTML form boxes rather than precision-machined instruments. | Implement a **4-Layer Tactile Shadow Stack** (top specular inset bevel, bottom edge shade, sharp contact shadow, diffused ambient shadow), remove blurry hover `scale(1.02)` in favor of crisp `translateY(-1px)` lift, and add physical `:active` press depression (`translateY(1px) scale(0.985)` + crushed/inverted inset shadow) paired with spring physics. |
| **5** | **Crowded 3-Column Hero Strip with Duplicate Progress Indicators & Boilerplate Waste:** Cell 1 shows *both* a `100%` circular ring *and* a horizontal progress bar next to an awkwardly 3-line wrapped heading (`Acceptance / Criteria / Verification`). Cell 2 repeats Cell 1 & Alert Bar counts. Cell 3 wastes 33% of prime hero width on `Unlocked — any IDE agent or teammate can claim this ticket.` | **Miller's Law & Poor Signal-to-Noise Ratio.** Three cramped cells inside a ~732px Jira panel force awkward wrapping and duplicate information. | Replace the 3-column grid with a **Single Unified Editorial Status Card** (2 calm horizontal rows): Row 1 = plain-English status summary (`clarity-status-banner`) + compact right-aligned Lock Pill (`clarity-lock-heading`, expanding only when locked); Row 2 = single sleek horizontal progress bar (`ac-progress-bar`) + crisp `tabular-nums` `100%` readout + quiet summary caption. Remove the redundant `<CoverageRing>` from the hero. |
| **6** | **Inverted Task Flow (Composer Card Interrupting Verification):** `Add to Shared Ticket Memory` sits in a full bordered card *above* the `Shadow Audit Receipt & Verification Checklist`, pushing the user's primary reading content (the actual AC verification table) below the fold. | **Broken Flow of Mind (Progressive Disclosure Failure).** Users open a ticket to *understand* status and *verify* ACs first, and *author* memory notes second. Putting an authoring card first blocks reading flow. | Re-sequence the `Checklist & Actions` tab into a natural **Orient → Inspect → Act** flow: (1) Polarity Conflicts (only if active), (2) **Verification Checklist** immediately visible first, (3) **Quiet Inline Memory Strip** (`inline-composer`) cleanly below as a sleek tonal single-row toolbar whose 3 buttons remain immediately visible and unfold forms with spring motion on demand. |
| **7** | **Harsh Full-Width Underline Tabs:** `.sm-tabs` stretches a `2px solid` divider line across the whole panel, visually slicing the page in half. | **Fragmented Navigation Feel.** Underline tabs feel passive and web-1.0 rather than crisp, tactile mode switches. | Upgrade `.sm-tabs` into a **Tactile Recessed Segmented Control** (`border-radius: 10px`, subtle sunken track) with a **sliding elevated pill indicator** animated via Framer Motion `layoutId` spring physics (`stiffness: 520, damping: 32, mass: 0.7`). |
| **8** | **Heavy Visual Chrome & Weak Editorial Craft:** Uppercase `700`-weight sharp pills (`3px` radius), cramped `14px` paddings, raw punctuation clutter, and zero quiet keyboard/craft affordances. | **Absence of Intellectual Calm.** The UI feels like a noisy ticket form instead of a thoughtful, precision engineering instrument. | Adopt editorial typography (`-0.02em` headings, `tabular-nums` on all counters, crisp monospace keys for `KAN-1`/`AC-1`/symbols, soft `6px` / pill badges at `600` weight, physical `<kbd>` keycap hints, generous `20px–24px` whitespace, and spring-animated copy/check micro-feedback). |

---

## Part 2 — Researched Design Principles & Exact Engineering Rules

### 2.1 Tactile "Clicky" Micro-Interaction System (Linear / Raycast / Stripe Physics)

Physical satisfaction in web interfaces comes from simulating how light and gravity act on a machined keycap:
1. **Top Specular Bevel (`inset 0 1px 0`)**: Catches overhead light on the top edge of the button — replaces harsh borders with physical crispness.
2. **Bottom Edge Shade (`inset 0 -1px 0`)**: Gives micro-thickness to the keycap edge.
3. **Contact + Ambient Shadow Pair**: A tight `1px–2px` contact shadow grounds the button; a soft `4px–10px` ambient shadow conveys elevation.
4. **Crisp Hover Lift (`translateY(-1px)`) — NEVER `scale(1.02)`**: Scaling text containers up on hover causes subpixel font blurring and feels rubbery. Lifting `-1px` while slightly expanding ambient shadow feels sharp and intentional.
5. **Physical Click Depression (`:active`)**: Translating down `1px` + subtle `scale(0.985)` while *inverting* the inset shadow (`inset 0 1px 2px rgba(...)`) and collapsing the outer shadow creates an unmistakable tactile "click".

#### Exact CSS Shadow & Tactile Tokens (`styles.css`)

```css
/* Light Mode Tactile Physics */
:root {
  --sm-ease-tactile: cubic-bezier(0.2, 0.8, 0.2, 1);
  --sm-ease-spring: linear(
    0, 0.009, 0.035 2.1%, 0.141 4.4%, 0.723 12.9%, 0.938 16.7%, 1.017, 1.077,
    1.121, 1.149 24.3%, 1.159, 1.163, 1.161, 1.154 29.9%, 1.129 32.8%,
    1.051 39.6%, 1.017 43.1%, 0.991, 0.977 51%, 0.974 53.8%, 0.975 57.1%,
    0.997 69.8%, 1.003 76.9%, 1.004 83.8%, 1
  );

  /* Surface Elevation (Soft Halo Ring + Diffused Ambient, NO harsh 1px solid border) */
  --sm-ring-subtle: rgba(9, 30, 66, 0.07);
  --sm-ring-strong: rgba(9, 30, 66, 0.13);
  --sm-shadow-card:
    0 0 0 1px var(--sm-ring-subtle),
    0 1px 2px rgba(9, 30, 66, 0.04),
    0 4px 12px rgba(9, 30, 66, 0.03);
  --sm-shadow-card-hover:
    0 0 0 1px var(--sm-ring-strong),
    0 2px 6px rgba(9, 30, 66, 0.06),
    0 10px 24px rgba(9, 30, 66, 0.06);

  /* Tactile Secondary Button Stack */
  --sm-btn-bg: linear-gradient(180deg, #ffffff 0%, #f8f9fb 100%);
  --sm-btn-bg-hover: linear-gradient(180deg, #ffffff 0%, #f3f5f8 100%);
  --sm-btn-bg-active: linear-gradient(180deg, #eef0f4 0%, #f4f6f9 100%);
  --sm-shadow-btn:
    inset 0 1px 0 rgba(255, 255, 255, 0.95),
    inset 0 -1px 0 rgba(9, 30, 66, 0.06),
    0 0 0 1px rgba(9, 30, 66, 0.10),
    0 1px 2px rgba(9, 30, 66, 0.06);
  --sm-shadow-btn-hover:
    inset 0 1px 0 rgba(255, 255, 255, 1),
    inset 0 -1px 0 rgba(9, 30, 66, 0.08),
    0 0 0 1px rgba(9, 30, 66, 0.16),
    0 3px 8px rgba(9, 30, 66, 0.08);
  --sm-shadow-btn-active:
    inset 0 1px 2px rgba(9, 30, 66, 0.14),
    0 0 0 1px rgba(9, 30, 66, 0.14);

  /* Tactile Primary Brand Button Stack */
  --sm-shadow-btn-primary:
    inset 0 1px 0 rgba(255, 255, 255, 0.24),
    inset 0 -1px 0 rgba(9, 30, 66, 0.22),
    0 1px 2px rgba(12, 102, 228, 0.28),
    0 4px 10px rgba(12, 102, 228, 0.18);
  --sm-shadow-btn-primary-hover:
    inset 0 1px 0 rgba(255, 255, 255, 0.30),
    inset 0 -1px 0 rgba(9, 30, 66, 0.24),
    0 2px 4px rgba(12, 102, 228, 0.32),
    0 6px 14px rgba(12, 102, 228, 0.22);
  --sm-shadow-btn-primary-active:
    inset 0 2px 3px rgba(9, 30, 66, 0.28),
    0 1px 1px rgba(12, 102, 228, 0.15);

  /* Segmented Control Sliding Pill Shadow */
  --sm-shadow-seg-pill:
    inset 0 1px 0 rgba(255, 255, 255, 0.9),
    0 0 0 1px rgba(9, 30, 66, 0.07),
    0 1px 3px rgba(9, 30, 66, 0.08);
}

/* Dark Mode Tactile Physics */
[data-color-mode='dark'] {
  --sm-ring-subtle: rgba(166, 197, 226, 0.10);
  --sm-ring-strong: rgba(166, 197, 226, 0.20);
  --sm-shadow-card:
    inset 0 1px 0 rgba(255, 255, 255, 0.04),
    0 0 0 1px var(--sm-ring-subtle),
    0 2px 6px rgba(0, 0, 0, 0.28),
    0 8px 20px rgba(0, 0, 0, 0.20);
  --sm-shadow-card-hover:
    inset 0 1px 0 rgba(255, 255, 255, 0.07),
    0 0 0 1px var(--sm-ring-strong),
    0 4px 12px rgba(0, 0, 0, 0.36),
    0 12px 28px rgba(0, 0, 0, 0.26);

  --sm-btn-bg: linear-gradient(180deg, #272d33 0%, #22272b 100%);
  --sm-btn-bg-hover: linear-gradient(180deg, #2d343b 0%, #272d33 100%);
  --sm-btn-bg-active: linear-gradient(180deg, #1d2125 0%, #22272b 100%);
  --sm-shadow-btn:
    inset 0 1px 0 rgba(255, 255, 255, 0.08),
    inset 0 -1px 0 rgba(0, 0, 0, 0.35),
    0 0 0 1px rgba(166, 197, 226, 0.14),
    0 1px 2px rgba(0, 0, 0, 0.35);
  --sm-shadow-btn-hover:
    inset 0 1px 0 rgba(255, 255, 255, 0.12),
    inset 0 -1px 0 rgba(0, 0, 0, 0.4),
    0 0 0 1px rgba(166, 197, 226, 0.24),
    0 3px 10px rgba(0, 0, 0, 0.42);
  --sm-shadow-btn-active:
    inset 0 1px 3px rgba(0, 0, 0, 0.55),
    0 0 0 1px rgba(166, 197, 226, 0.14);

  --sm-shadow-btn-primary:
    inset 0 1px 0 rgba(255, 255, 255, 0.28),
    inset 0 -1px 0 rgba(0, 0, 0, 0.25),
    0 1px 3px rgba(0, 0, 0, 0.42);
  --sm-shadow-btn-primary-hover:
    inset 0 1px 0 rgba(255, 255, 255, 0.36),
    0 3px 10px rgba(87, 157, 255, 0.24);
  --sm-shadow-btn-primary-active:
    inset 0 2px 3px rgba(0, 0, 0, 0.35);

  --sm-shadow-seg-pill:
    inset 0 1px 0 rgba(255, 255, 255, 0.08),
    0 0 0 1px rgba(166, 197, 226, 0.16),
    0 2px 6px rgba(0, 0, 0, 0.35);
}
```

#### Exact Interaction State Rules

```css
.sm-btn {
  border: none; /* Replaced by crisp 1px ring inside --sm-shadow-btn */
  border-radius: var(--sm-radius-sm); /* 8px */
  background: var(--sm-btn-bg);
  box-shadow: var(--sm-shadow-btn);
  transition:
    transform 120ms var(--sm-ease-tactile),
    box-shadow 140ms ease,
    background 140ms ease,
    color 140ms ease;
}

.sm-btn:hover:not(:disabled) {
  background: var(--sm-btn-bg-hover);
  box-shadow: var(--sm-shadow-btn-hover);
  transform: translateY(-1px); /* Crisp lift — NO blurry scale(1.02) */
}

.sm-btn:active:not(:disabled) {
  background: var(--sm-btn-bg-active);
  box-shadow: var(--sm-shadow-btn-active);
  transform: translateY(1px) scale(0.985); /* Physical click depression */
  transition-duration: 50ms; /* Instant mechanical actuation */
}
```

#### Shared `motion/react` Spring Configs (Exported from `UiPrimitives.tsx`)

```ts
export const SPRING_TACTILE = {
  type: 'spring' as const,
  stiffness: 520,
  damping: 32,
  mass: 0.7
};

export const SPRING_SOFT = {
  type: 'spring' as const,
  stiffness: 360,
  damping: 30,
  mass: 0.85
};

export const SPRING_GENTLE = {
  type: 'spring' as const,
  stiffness: 260,
  damping: 28,
  mass: 0.9
};
```

- **Segmented Tab Pill (`layoutId`)**: `transition={SPRING_TACTILE}` — glides across tabs with crisp mechanical snap and zero mushy lag.
- **Copy / Check Micro-Celebration**: When `copiedKey` flips active, animate the `<Check>` icon inside `<motion.span initial={{ scale: 0.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={SPRING_TACTILE}>` and apply a brief calm sage wash (`.sm-btn-copied`).
- **Accordion / Alert / Composer Expansion**: `transition={SPRING_SOFT}` (or `0.18s ease-out` when `useReducedMotion()` is true).
- **Reduced Motion**: Keep `@media (prefers-reduced-motion: reduce)` disabling all transforms and collapsing motion durations to `0.01ms`.

---

### 2.2 Anti-Sharpness Surface & Border System

To eradicate the harsh, boxy, enterprise-grid feeling:

1. **Organic Radius Scale (Minimum `6px`, Standard `12px`)**:
   - `--sm-radius-xs: 6px` — Status pills, inline `<code>`, `<kbd>` keycaps, tiny chips.
   - `--sm-radius-sm: 8px` — All buttons (`.sm-btn`), inputs (`.sm-field`, `.sm-select`, `.sm-search-input`), segmented pill items.
   - `--sm-radius: 12px` — Cards (`.sm-card`), KPI tiles, Heatmap cards, Alert strip, Segmented control track, List items, Code blocks.
   - `--sm-radius-lg: 14px` — Primary Hero Status Card, Slide-Over Drawer inner panels, Error card.
2. **Surface Layering Over Borders (3-Level Luminance Hierarchy)**:
   - **Level 0 — Calm Sunken Canvas**: `--sm-surface: var(--ds-surface-sunken, #f6f7f9)` (Light) / `#14171a` (Dark).
   - **Level 1 — Elevated Work Surface (Cards / Hero)**: `--sm-surface-raised: var(--ds-surface-raised, #ffffff)` (Light) / `#1d2125` (Dark), defined by `--sm-shadow-card` (soft `6%` alpha halo + diffused ambient shadow) — **NOT** `border: 1px solid #dfe1e6`.
   - **Level 2 — Quiet Tonal Sub-Surfaces (Inside Cards)**: `--sm-surface-subtle: var(--ds-surface-sunken, #f7f8fa)` (Light) / `rgba(255, 255, 255, 0.03)` (Dark), with **zero hard border** (or ultra-subtle `1px solid var(--sm-hairline)` where `var(--sm-hairline)` is `rgba(9, 30, 66, 0.06)` Light / `rgba(166, 197, 226, 0.08)` Dark).
   - **Strict Anti-Nesting Rule**: Never render a solid-bordered box inside another bordered card (e.g., the old orange bordered `.sm-banner` inside `.sm-hero-strip` is permanently banned).
3. **Generous Whitespace Ratio (35–40% Negative Space)**:
   - `.sm-shell`: `padding: 24px 28px 40px` (mobile/narrow `16px 16px 28px`).
   - `.sm-zone`: `margin-bottom: 22px`.
   - `.sm-card`: `padding: 20px 22px`.
   - `.sm-table th, .sm-table td`: `padding: 12px 14px` with ultra-light hairline row dividers (`var(--sm-hairline)`).

---

### 2.3 Calm 60-30-10 Color Theory Palette (Atlassian `--ds-*` Safe)

Following the **60-30-10 rule** for long-duration developer tools:
- **60% Quiet Neutral Canvas (`--sm-surface`)**: Low-glare cool-neutral off-white (`#F6F7F9`) in Light Mode; deep graphite (`#14171A`) in Dark Mode. Eliminates stark pure-white glare and makes elevated cards float naturally.
- **30% Structural Surfaces & Editorial Ink (`--sm-surface-raised`, `--sm-text`, `--sm-muted`)**: Crisp white (`#FFFFFF`) / charcoal (`#1D2125`) containers paired with slate-navy ink (`#172B4D` / `#D0D7DE`) and two subdued metadata tiers (`#505F79` and `#6B778C` in Light; `#9FADBC` and `#738496` in Dark).
- **10% Intentional Accent & Desaturated Semantic Tints**:
  - **Primary Action Accent**: Atlassian Brand Blue (`var(--ds-background-brand-bold, #0c66e4)` Light / `#579dff` Dark) reserved strictly for **1 primary CTA per viewport**, keyboard focus rings, and active filter states.
  - **Desaturated Semantic Washes (Calm, Never Screaming)**: Replace high-chroma yellow/red/green card fills (`#fff7d6` + `#e2b203` border!) with **soft translucent washes (6–9% opacity)** and **muted borders (18–24% opacity)** while keeping text ink at WCAG AA ≥ 4.5:1 contrast via Atlassian `--ds-text-*` tokens:

| Semantic State | Soft Wash Background (`--sm-*-soft`) | Subtle Border (`--sm-*-ring`) | Ink Token (`--ds-text-*`) | Light / Dark Contrast |
|---|---|---|---|---|
| **Pass / Verified** | Light: `rgba(31, 132, 90, 0.08)` · Dark: `rgba(75, 206, 151, 0.11)` | Light: `rgba(31, 132, 90, 0.22)` · Dark: `rgba(75, 206, 151, 0.24)` | `var(--ds-text-success, #1d6a4a)` / `#7ee2b8` | ≥ 5.4:1 |
| **Drift / Spec Changed** | Light: `rgba(180, 105, 14, 0.07)` · Dark: `rgba(245, 205, 71, 0.10)` | Light: `rgba(180, 105, 14, 0.20)` · Dark: `rgba(245, 205, 71, 0.22)` | `var(--ds-text-warning, #8a4b08)` / `#f5cd47` | ≥ 5.8:1 |
| **Blocked / Dead-End** | Light: `rgba(201, 55, 44, 0.07)` · Dark: `rgba(248, 113, 104, 0.10)` | Light: `rgba(201, 55, 44, 0.20)` · Dark: `rgba(248, 113, 104, 0.24)` | `var(--ds-text-danger, #a82a20)` / `#fd9891` | ≥ 5.9:1 |
| **Brand / Selected** | Light: `rgba(12, 102, 228, 0.07)` · Dark: `rgba(87, 157, 255, 0.12)` | Light: `rgba(12, 102, 228, 0.22)` · Dark: `rgba(87, 157, 255, 0.28)` | `var(--ds-text-selected, #0c66e4)` / `#85b8ff` | ≥ 5.2:1 |
| **Confluence / Spec** | Light: `rgba(94, 77, 178, 0.07)` · Dark: `rgba(159, 143, 239, 0.11)` | Light: `rgba(94, 77, 178, 0.20)` · Dark: `rgba(159, 143, 239, 0.24)` | `var(--ds-text-discovery, #5e4db2)` / `#b8acf6` | ≥ 5.5:1 |

**Critical Rule for `SPEC CHANGED` / Drift States:**
- Never paint full amber rectangles (`background: #fff7d6; border: 1px solid #e2b203; border-left: 4px solid #e56910`). Instead, render on a calm raised or ultra-soft neutral/tinted surface with a **small crisp semantic status dot (7px)** and high-legibility ink. The eye immediately registers "spec changed — review calmly" without cortisol-spiking orange blocks.

---

### 2.4 Flow of Mind & Progressive Disclosure Architecture

Every screen obeys a strict **4-Stage Cognitive Funnel** grounded in **Hick's Law** (minimize simultaneous choices), **Miller's Law** (≤ 4 chunks per visual tier), **Fitts's Law** (generous ≥ 34px hit targets for primary actions), and **Progressive Disclosure** (Tier 1 glance → Tier 2 interactive inspect → Tier 3 deep dive on demand):

```
STAGE 1: ORIENT (0–2s)       -> 1 plain-English state + 1 progress/health signal
STAGE 2: FOCUS  (2–4s)       -> 1 unmistakable Primary CTA in header + 1 quiet alert disclosure (if needed)
STAGE 3: NAVIGATE (4–8s)     -> Tactile Segmented Control switching focused single-purpose workspaces
STAGE 4: STEP-BY-STEP DEPTH  -> Click-to-expand evidence refs, composer forms, node inspector, Engine Details
```

#### Blueprint A — `IssuePanelView` Flow of Mind

```
┌────────────────────────────────────────────────────────────────────────────┐
│ [Mark] SyncMind  KAN-1  (● Spec Changed)    [🛡️ Run Shadow Audit]  [↻]     │  ← TIER 0: 1 Primary CTA + ghost icon Refresh
│ OAuth2 Refresh Token Rotation & Cluster-Safe Redis Token Store             │
└────────────────────────────────────────────────────────────────────────────┘

┌────────────────────────────────────────────────────────────────────────────┐
│ ● Requirements or linked specs changed during work — review updates.       │  ← TIER 1: Unified Calm Status Card
│   3 open spec alerts · 1 dead-end saved        [● Unlocked] (or ActiveLock)│     (Single surface, NO 3-col nested boxes,
│ ────────────────────────────────────────────────────────────────────────── │      NO duplicate ring + bar!)
│ Acceptance Criteria Verification                                    100%   │
│ ████████████████████████████████████████████████████████████████████████   │  ← [data-testid="ac-progress-bar"]
│ 3 requirements · 1 dead-end saved                                          │
└────────────────────────────────────────────────────────────────────────────┘

┌────────────────────────────────────────────────────────────────────────────┐
│ ● (3)  3 active alerts · 3 spec drift alerts                  Review ⌄     │  ← TIER 1.5: Quiet Collapsible Alert Pill-Bar
└────────────────────────────────────────────────────────────────────────────┘     (Soft wash, expands cleanly with SPRING_SOFT)

┌──────────────────────────────────────────────────────────────────┐
│ [ 📋 Checklist & Actions 3 ]  Memory & Handoffs 2  Dependencies 4│  ← TIER 2: Tactile Segmented Control
└──────────────────────────────────────────────────────────────────┘     (Sliding raised white pill via layoutId)

┌────────────────────────────────────────────────────────────────────────────┐
│ 🛡️ Shadow Audit Receipt & Verification Checklist                           │  ← TIER 3A: Primary Reading Surface FIRST!
│    [💬 Post to Jira]  [📋 Copy PR Markdown]                                │     (Both are tactile secondary buttons —
│                                                                            │      NO duplicate blue CTA or 5th amber pill)
│ AC-1  Rotate refresh tokens on every use…   ● Verified   98%   tests/… ⌄   │  ← Airy hairline table; click to expand refs
│ AC-2  Cluster-safe Redis hash tags…         ● Verified   96%   src/…   ⌄   │
│ AC-3  Invalidate token family on reuse…     ● Verified   95%   tests/… ⌄   │
└────────────────────────────────────────────────────────────────────────────┘

┌────────────────────────────────────────────────────────────────────────────┐
│ Add to ticket memory   [⊘ + Dead-End]  [🔖 + Decision]  [✓ + Evidence]     │  ← TIER 3B: Quiet Inline Action Strip
│ (Smoothly unfolds form drawer below with SPRING_SOFT when clicked)         │     (Always visible in DOM; 70% less visual weight)
└────────────────────────────────────────────────────────────────────────────┘

▸ Engine Details · Vector Clock, Token Compression & Raw Kernel Payload     ← TIER 4: Collapsed quiet disclosure footer
```

**Why this fixes every single complaint in the screenshot:**
- **Amber/orange shout zones drop from 5 → 1 quiet pill + 1 subtle status dot.**
- **Competing primary blue CTAs drop from 2 → 1 (`Run Shadow Audit`).**
- **Nested bordered boxes drop from 3 levels → 0.**
- **Verification Checklist moves immediately above the fold** instead of being shoved off-screen by the composer card.
- **Every single existing `data-testid` stays visible and interactive in the exact tab E2E tests expect.**

#### Blueprint B — `ProjectPageView` (Control Plane) Flow of Mind

```
┌────────────────────────────────────────────────────────────────────────────┐
│ [Mark] SyncMind Control Plane  [KAN ▾] [Custom…]   [🔌 Connect IDE] [?] [↻]│  ← TIER 0: 1 Primary CTA + 2 ghost icon buttons
│ Shared dead-end memory, live spec guards, and verified requirement proofs  │
└────────────────────────────────────────────────────────────────────────────┘

┌────────────────────────────────────────────────────────────────────────────┐
│ ● 1 ticket in KAN needs attention due to spec updates, blockers, or reopen │  ← TIER 1A: Single calm tonal status bar
└────────────────────────────────────────────────────────────────────────────┘

┌──────────────────┐ ┌──────────────────┐ ┌──────────────────┐ ┌──────────────────┐
│ ● Tracked Tickets│ │ ● Active Locks   │ │ ● Known Dead-Ends│ │ ● AC Alerts      │  ← TIER 1B: 4 Tactile KPI Tiles
│ 12               │ │ 2                │ │ 4                │ │ 1                │     (Clean elevated cards, 7px dot
│ Space KAN        │ │ Preventing clash │ │ Blocked retries  │ │ Spec & blockers  │      instead of loud 3px top bar,
└──────────────────┘ └──────────────────┘ └──────────────────┘ └──────────────────┘      click depresses + filters smoothly)

┌───────────────────────────────────────────────────────┐
│ [ ⊞ Project Risk Heatmap 12 ]   ⎇ Linked Tickets Map  │  ← TIER 2: Tactile Segmented Control (layoutId pill)
└───────────────────────────────────────────────────────┘

┌────────────────────────────────────────────────────────────────────────────┐
│ Project Risk Heatmap · 12 tickets                                          │  ← TIER 3: Airy Filter + Card Grid
│ [ 🔍 Filter by key or summary…   [/] ]   (All 12) (Action Needed 0) …      │
│                                                                            │
│ ┌───────────────────────┐ ┌───────────────────────┐ ┌───────────────────┐  │
│ │ KAN-1   ● Spec Changed│ │ KAN-2      ● Verified │ │ KAN-3  ● Verified │  │  ← Tactile elevated cards, hover lift,
│ │ OAuth2 Refresh Token… │ │ Session middleware…   │ │ Audit export…     │  │     subtle Open ↗ arrow nudge on hover
│ │ ● Unlocked   1 DE · 0R│ │ ● Cursor   0 DE · 0R  │ │ ● Unlocked  0 · 0 │  │
│ └───────────────────────┘ └───────────────────────┘ └───────────────────┘  │
└────────────────────────────────────────────────────────────────────────────┘
```

---

### 2.5 Inducing "Intellectualism & Quiet Satisfaction" (Software Craft Details)

To give users that unmistakable sense of **precision, calm mastery, and intellectual pleasure** (the Linear / Raycast / Stripe feeling):

1. **Editorial Typography & Monospace Precision**:
   - Headings: `font-weight: 600`, tight tracking `letter-spacing: -0.02em`, crisp line-height `1.3`.
   - **Monospace Identity Tokens**: Render Jira keys (`KAN-1`), AC IDs (`AC-1`), symbol names (`redis.session`), and artifact paths in `'Atlassian Mono', ui-monospace, SFMono-Regular, Menlo, monospace` at `12px` with `font-weight: 500` and subtle tonal pill background — gives engineering precision and instant visual scannability.
   - **Strict `tabular-nums` Alignment**: Enforce `font-variant-numeric: tabular-nums` on every KPI value, coverage percentage, tab badge counter, timer, confidence score, and table column so numbers align vertically like a financial ledger or scientific instrument.
   - **Sentence-Case Calm Labels**: Replace shouting ALL-CAPS badges (`SPEC CHANGED`, `ACTION NEEDED`) with refined Title/Sentence Case pills (`Spec Changed`, `Verified`, `Action Needed`) paired with a crisp `6px` semantic dot inside the pill (`● Spec Changed`). It feels 10× calmer and more editorial.
2. **Physical Keycap `<kbd>` Affordances**:
   - Render keyboard shortcuts (`/`, `Esc`, `←`, `→`) as miniature physical keycaps (`min-width: 20px; height: 20px; border-radius: 5px; box-shadow: inset 0 -1px 0 var(--sm-ring-strong), 0 0 0 1px var(--sm-ring-subtle); font-family: monospace; font-size: 11px`). Embed a subtle `<kbd>/</kbd>` hint on the right edge of search inputs — instantly signals "this is a keyboard-respecting power tool."
3. **Micro-Completion Feedback**:
   - **Copy Buttons**: Morph smoothly from `<Copy />` to a spring-popped `<Check />` with a soft sage tint (`.sm-btn-copied`) for 1.8s.
   - **Card Hover Micro-Arrow**: On Heatmap cards, nudge the `↗` icon (`translate(2px, -2px)`) on hover so clicking feels purposeful and responsive.
   - **Zero-Jank Spring Transitions**: Every state change (tab switch, alert expand, composer toggle, drawer slide, KPI filter select) uses spring physics so the UI responds like a finely damped mechanical dial.
4. **Quiet Semantic Dots Over Heavy Stripes**:
   - Replace `border-left: 4px solid` and `height: 3px` neon-like colored strips on KPI tiles, alert bars, and heatmap cards with either a **soft `7px` status dot** or a **subtle `2.5px` inset rounded accent pill** on the left margin (`border-radius: 999px`). Eliminates harsh visual chopping.
5. **Deliberate Whitespace & Quiet Footers**:
   - Keep `Engine Details` and the Atlassian footer ultra-quiet (`--sm-subtlest`, borderless or hairline top divider, zero card shadow) so technical metadata recedes respectfully until the user chooses to inspect it.

---

## Part 3 — Exact File-by-File Engineering Blueprint

> **HARD SAFETY CONTRACT (READ BEFORE EDITING):**
> Every single existing `data-testid`, `MCP_ENDPOINT`, resolver call, permission check, and Vitest source assertion listed in **Section 3.6** MUST be preserved verbatim.

### 3.1 `static/syncmind-ui/src/styles.css`

1. **Token Upgrades (`:root` and `[data-color-mode='dark']`)**:
   - Keep all existing `--ds-*` fallback mappings, and add the tactile + calm-color tokens from **Section 2.1 & 2.3**:
     - Radius tokens: `--sm-radius-xs: 6px; --sm-radius-sm: 8px; --sm-radius: 12px; --sm-radius-lg: 14px;`
     - Surface & hairline tokens: `--sm-surface-subtle`, `--sm-surface-track`, `--sm-hairline`, `--sm-ring-subtle`, `--sm-ring-strong`
     - Soft desaturated semantic washes & rings: `--sm-pass-soft`, `--sm-pass-ring`, `--sm-drift-soft`, `--sm-drift-ring`, `--sm-blocked-soft`, `--sm-blocked-ring`, `--sm-brand-soft`, `--sm-brand-ring`, `--sm-purple-soft`, `--sm-purple-ring`
     - 4-layer tactile shadow stacks: `--sm-shadow-card`, `--sm-shadow-card-hover`, `--sm-btn-bg`, `--sm-btn-bg-hover`, `--sm-btn-bg-active`, `--sm-shadow-btn`, `--sm-shadow-btn-hover`, `--sm-shadow-btn-active`, `--sm-shadow-btn-primary`, `--sm-shadow-btn-primary-hover`, `--sm-shadow-btn-primary-active`, `--sm-shadow-seg-pill`
2. **Buttons (`.sm-btn`, `.sm-btn-primary`, `.sm-btn-secondary`, `.sm-btn-danger`, `.sm-btn-subtle`, `.sm-btn-copied`)**:
   - Upgrade to `border: none`, `border-radius: var(--sm-radius-sm)` (`8px`), `padding: 7px 13px`, `box-shadow: var(--sm-shadow-btn)`, `background: var(--sm-btn-bg)`.
   - Replace `:hover { transform: scale(1.02); }` with `:hover { transform: translateY(-1px); box-shadow: var(--sm-shadow-btn-hover); }`.
   - Upgrade `:active` to `transform: translateY(1px) scale(0.985); box-shadow: var(--sm-shadow-btn-active); transition-duration: 50ms;`.
   - `.sm-btn-primary`: solid `var(--sm-brand)` with `--sm-shadow-btn-primary` (top specular highlight + soft ambient glow), crisp hover & active depression.
   - `.sm-btn-subtle` (ghost/icon buttons like Refresh, Tour `?`): borderless transparent resting state, soft `--sm-surface-2` pill hover, tactile `:active` depression `scale(0.96)`.
   - `.sm-btn-copied`: soft sage wash `--sm-pass-soft` + `--sm-pass-ring` + `--sm-pass` ink.
3. **Calm Pills & Status Dots (`.sm-pill`, `.sm-pill-dot`)**:
   - Change `.sm-pill` from `border-radius: 3px; text-transform: uppercase; font-weight: 700;` to `border-radius: 999px; padding: 3px 9px; font-size: 11.5px; font-weight: 600; letter-spacing: 0.005em; text-transform: none;` using `--sm-*-soft` backgrounds and `box-shadow: inset 0 0 0 1px var(--sm-*-ring)`.
   - Add `.sm-pill-dot` (`width: 6px; height: 6px; border-radius: 50%; flex: 0 0 auto;`) colored by semantic state so status pills feel refined and legible at a glance.
4. **Unified Hero Status Card (`.sm-status-card`, replacing cramped 3-col `.sm-hero-strip`)**:
   - `.sm-status-card`: `background: var(--sm-surface-raised); border-radius: var(--sm-radius-lg); box-shadow: var(--sm-shadow-card); padding: 18px 22px; margin-bottom: 16px; display: flex; flex-direction: column; gap: 14px;`
   - `.sm-status-top`: flex row (`justify-content: space-between; align-items: flex-start; gap: 16px; flex-wrap: wrap;`) holding the borderless plain-English clarity status (`clarity-status-banner`) on the left and a compact quiet Lock Pill (`sm-lock-chip`) on the right.
   - `.sm-status-divider`: `height: 1px; background: var(--sm-hairline);`
   - `.sm-status-progress-row`: clean horizontal layout with heading (`clarity-checklist-heading`), crisp `tabular-nums` percentage (`font-size: 15px; font-weight: 600;`), sleek `6px` `.sm-progress` bar (`ac-progress-bar`), and muted single-line caption.
   - Keep `.sm-hero-strip` styles backward-compatible for `LoadingSkeletonView` (updated with soft shadow & `14px` radius).
5. **Quiet Collapsible Alert Strip (`.sm-alert-strip`)**:
   - Remove loud `border-left: 4px solid` and bright yellow `#fff7d6` fill!
   - Style `.sm-alert-strip-warn` with `background: var(--sm-drift-soft); box-shadow: inset 0 0 0 1px var(--sm-drift-ring); border: none; border-radius: var(--sm-radius);`.
   - Style `.sm-alert-strip-danger` with `background: var(--sm-blocked-soft); box-shadow: inset 0 0 0 1px var(--sm-blocked-ring); border: none; border-radius: var(--sm-radius);`.
   - `.sm-alert-strip-head`: crisp hover tint, smooth rotating chevron (`.sm-chevron-open { transform: rotate(180deg); }`).
   - `.sm-alert-strip-body`: `background: var(--sm-surface-raised); border-top: 1px solid var(--sm-hairline); padding: 14px 16px;` with borderless tonal alert items (zero nested orange boxes!).
6. **Tactile Segmented Control (`.sm-tabs`, `.sm-tab`, `.sm-tab-indicator`)**:
   - Transform `.sm-tabs` from underline bar into a recessed pill track:
     ```css
     .sm-tabs {
       display: inline-flex;
       align-items: center;
       gap: 4px;
       padding: 4px;
       background: var(--sm-surface-track);
       box-shadow: inset 0 1px 2px rgba(9, 30, 66, 0.05), inset 0 0 0 1px var(--sm-hairline);
       border-radius: var(--sm-radius);
       border-bottom: none;
       margin-bottom: 18px;
       max-width: 100%;
       flex-wrap: wrap;
     }
     ```
   - `.sm-tab`: `position: relative; z-index: 1; border-radius: var(--sm-radius-sm); padding: 7px 13px; margin-bottom: 0; font-size: 13px; color: var(--sm-muted);` with `:active { transform: scale(0.98); }`.
   - `.sm-tab-active`: `color: var(--sm-text); font-weight: 600;`.
   - `.sm-tab-indicator`: full-bleed sliding pill behind label (`position: absolute; inset: 0; z-index: -1; border-radius: var(--sm-radius-sm); background: var(--sm-surface-raised); box-shadow: var(--sm-shadow-seg-pill);`) — replaces the bottom 2px line!
   - Keep `.sm-tabs-sticky` cleanly floating with subtle backdrop blur and generous padding so it never looks like a flat bar.
7. **Quiet Inline Composer Strip (`.sm-composer-strip`)**:
   - Replaces heavy `.sm-card.sm-card-white` wrapper around `inline-composer` with a calm recessed/tonal bar: `background: var(--sm-surface-raised); border-radius: var(--sm-radius); box-shadow: var(--sm-shadow-card); padding: 14px 18px;` (or subtle tonal strip `background: var(--sm-surface-subtle); box-shadow: inset 0 0 0 1px var(--sm-hairline);`) so it visually plays a supporting role beneath the Verification Checklist.
   - Inside expanded `.sm-composer-form`: `background: var(--sm-surface-subtle); border: none; box-shadow: inset 0 0 0 1px var(--sm-hairline); border-radius: 10px; padding: 16px;`.
8. **Cards, KPI Tiles, Heatmap Cards & Tables**:
   - `.sm-card` / `.sm-card-white`: `border: none; border-radius: var(--sm-radius); box-shadow: var(--sm-shadow-card); padding: 20px 22px;`.
   - `.sm-kpi-cell-btn`: `border: none; border-radius: var(--sm-radius); box-shadow: var(--sm-shadow-card); padding: 16px 18px;`. Remove the harsh `::before { height: 3px; }` top bars! Use clean semantic dot next to `.sm-kpi-head` and crisp `26px` `tabular-nums` `.sm-kpi-value`. Hover: `transform: translateY(-2px); box-shadow: var(--sm-shadow-card-hover);` (no `scale(1.012)`). Active: `transform: translateY(1px) scale(0.985);`.
   - `.sm-heat-btn`: `border: none; border-radius: var(--sm-radius); box-shadow: var(--sm-shadow-card); padding: 16px 18px;`. Replace harsh `border-left: 4px solid` with a clean inset vertical accent pill (`::before` `3px` wide, `top: 14px; bottom: 14px; left: 0; border-radius: 0 3px 3px 0;`) or crisp semantic status dot inside the card header. Add hover micro-nudge for `.sm-open-arrow` (`transform: translate(2px, -2px)`).
   - `.sm-table`: `th` at `11px` uppercase tracked `0.05em` in `--sm-subtlest`, `td` with `padding: 12px 14px`, hairline dividers `var(--sm-hairline)`, smooth row hover tint `var(--sm-surface-subtle)`.
   - `.sm-kbd`: physical miniature keycap styling for `/`, `Esc`, `←`, `→` hints.
9. **Focus Rings & Inputs**:
   - Soft dual-ring focus (`box-shadow: 0 0 0 2px var(--sm-surface-raised), 0 0 0 4px var(--sm-brand-ring), inset 0 0 0 1px var(--sm-brand);`) on inputs/selects/search bars — crisp, modern, accessible.
10. **Drawer Mode Bar & Tour Steps**:
   - Upgrade `.sm-drawer-mode-bar` to use the exact same tactile segmented control feel (with optional `layoutId="sm-drawer-mode-pill"`).
   - Remove harsh `border` on `.sm-drawer-tour-step` and use `--sm-shadow-card` + tactile press physics.

---

### 3.2 `static/syncmind-ui/src/components/UiPrimitives.tsx`

1. **Export Spring Presets**: Export `SPRING_TACTILE`, `SPRING_SOFT`, `SPRING_GENTLE` so `IssuePanelView`, `ProjectPageView`, and `UiPrimitives` share identical mechanical feel.
2. **Export `Keycap` Primitive** (tiny `<kbd className="sm-kbd">` helper) for `/` search hint, `Esc` dismiss hint, and `←`/`→` tour hints.
3. **Export `StatusPill` Helper (Optional/Clean)**: Small component rendering `<span className={...}><span className="sm-pill-dot" aria-hidden="true" />{label}</span>` so pills across Issue Panel and Control Plane have calm, uniform visual rhythm.
4. **Upgrade `CopiedPill`**: Wrap in `<motion.span initial={{ opacity: 0, scale: 0.85 }} animate={{ opacity: 1, scale: 1 }} transition={SPRING_TACTILE}>` so copy actions deliver a crisp micro-reward.
5. **Upgrade `SlideOverDrawer`**:
   - Animate panel slide with `SPRING_SOFT` (falling back to `0.01s` when `prefersReducedMotion` is true).
   - Add a subtle `<kbd className="sm-kbd">Esc</kbd>` hint or crisp tactile close button.
6. **Upgrade `ToastCard`**:
   - Soft elevated surface (`var(--sm-surface-raised)`) with crisp semantic icon & soft wash border (`--sm-*-ring`) instead of full saturated yellow/red toast blocks, entering with `SPRING_TACTILE`.
7. **Upgrade `LoadingSkeletonView`**:
   - Match the new unified calm status card layout for `variant="panel"` (single rounded hero card + segmented track skeleton + table skeleton) so loading → loaded has zero layout shift.
8. **Keep `CoverageRing` exported** (do not break imports if anything references it), softened with `strokeWidth={4}` and muted track if ever used elsewhere, even though `IssuePanelView` hero now uses the sleek single horizontal progress bar.

---

### 3.3 `static/syncmind-ui/src/components/IssuePanelView.tsx`

1. **Header (Tier 0 — Single Focal Point)**:
   - Left: `<SyncMindMark size={20} />`, `<h2 className="sm-title">SyncMind</h2>`, monospace key badge `<span className="sm-key-badge">{issueKey}</span>`, **one** calm status pill (`● Spec Changed` / `● Verified` / `● Action Needed`), optional `Read-Only` pill. Subtitle below in `--sm-muted`.
   - Right: **Sole Primary CTA** (`Run Shadow Audit` with `.sm-btn.sm-btn-primary`) + **Quiet Ghost Icon/Compact Refresh** (`className="sm-btn sm-btn-subtle"` with subtle icon spin on refresh) so Refresh doesn't visually fight the primary CTA.
2. **Unified Calm Status Card (Tier 1 — Replaces Cramped 3-Col `.sm-hero-strip`)**:
   - Single elevated `.sm-status-card` container (zero nested bordered boxes!):
   - **Top Row (`.sm-status-top`)**:
     - Left: `<div data-testid="clarity-status-banner" className="sm-status-headline-wrap">` with a quiet semantic icon/dot + strong plain-English `clarityBanner.headline` + muted `clarityBanner.detail` (NO amber bordered box wrapper!).
     - Right: Compact Lock Status Pill (`sm-lock-chip`) containing `<span data-testid="clarity-lock-heading">` with status dot (`live`/`warn`/`idle`) + concise text (`Unlocked` when idle, or `{client} / {model} · {remaining}` when locked) + compact `Release Lock` button only when `state?.lease && canEdit`.
   - **Hairline Divider** (`.sm-status-divider`).
   - **Bottom Row (`.sm-status-progress-row`)**:
     - Header line: `<span className="sm-section-title" data-testid="clarity-checklist-heading">Acceptance Criteria Verification</span>` on left; crisp `tabular-nums` percentage (`{receipt?.coverage_score ?? 0}%`) on right.
     - Single sleek progress bar: `<progress data-testid="ac-progress-bar" className={...} max={100} value={receipt?.coverage_score ?? 0} ... />` where `progressClass` reflects **actual verification coverage** (100% and no failed ACs → `sm-progress-pass` sage green; failed/blocked → `sm-progress-blocked`; partial → `sm-progress-brand`), eliminating the confusing orange `100%` bar!
     - Quiet caption: `{state?.acceptance_criteria.length ?? 0} requirements · {deadEnds.length} dead-end(s) saved`.
3. **Calm Collapsible Alert Disclosure (Tier 1.5)**:
   - Keep `data-testid="issue-alert-strip"` and `data-testid="issue-alert-strip-toggle"`.
   - Render with soft translucent wash (`--sm-drift-soft` / `--sm-blocked-soft`), crisp count badge, plain summary, and smooth `SPRING_SOFT` accordion expansion. Inside the expanded body, render spec alerts and sibling conflicts as clean tonal rows without nested solid-bordered orange banners.
4. **Tactile Segmented Control (Tier 2)**:
   - Keep `role="tablist"` and all three tab `data-testid`s (`issue-tab-actions`, `issue-tab-memory`, `issue-tab-dependencies`).
   - Animate the sliding pill indicator (`layoutId="sm-issue-tab-indicator"`) with `transition={SPRING_TACTILE}` as a full raised pill behind the active tab label.
5. **Re-ordered `Checklist & Actions` Tab (Tier 3 — Orient → Inspect → Act)**:
   - **First** (if `activeConflicts.length > 0`): Polarity Conflict Resolution card (`data-testid="polarity-conflict-card"`) styled calmly with soft tonal diff panes.
   - **Second (Primary Reading Surface)**: **Shadow Audit Receipt & Verification Checklist**:
     - Demote `Post Receipt to Jira Comment` (`data-testid="post-jira-comment-btn"`) from `sm-btn-primary` to `sm-btn sm-btn-compact` (tactile secondary button) so there is ONLY **1** bright-blue CTA per viewport!
     - Remove the redundant `verdictPillClass` badge from the receipt header (verdict is already clearly shown in the header — eliminates orange shout #5!).
     - Style `Copy PR Receipt Markdown` with `.sm-btn-copied` + spring-popped `<Check>` when copied.
     - Clean AC table: monospace `AC-1` IDs, calm pill with dot for `Verified` / `Failed` / `Pending`, `tabular-nums` confidence percentage, click-to-expand evidence refs with smooth reveal.
   - **Third (Quiet Inline Composer Strip)**: `data-testid="inline-composer"` rendered directly beneath the checklist in a sleek, low-noise `.sm-composer-strip` bar (`Add to ticket memory` + `+ Dead-End`, `+ Decision`, `+ Evidence` buttons — keeping ALL `data-testid`s and `disabled={!canEdit || busy}` visible right away on the default tab!). Clicking any button smoothly unfolds the form tray with `SPRING_SOFT`, including a crisp `<kbd className="sm-kbd">Esc</kbd>` cancel hint.
6. **`Memory & Handoffs` Tab**:
   - Clean timeline cards with soft surface elevation and quiet arrows.
   - Guardrails card: refine filter chips with tactile press physics, add subtle `<kbd className="sm-kbd">/</kbd>` inside `.sm-search-input-wrap` (hidden while typing), and use soft tonal list rows (subtle left accent pill instead of heavy colored card fills).
7. **`Dependencies & Reopen` Tab & `Engine Details` Footer**:
   - Keep `BlastRadiusSvg` + `Reopen Root-Cause Review` cleanly spaced with generous `20px` gap.
   - Keep `<details className="sm-details" data-testid="engine-details">` collapsed by default as a quiet, borderless-feel disclosure footer.

---

### 3.4 `static/syncmind-ui/src/components/ProjectPageView.tsx`

1. **Header (Tier 0)**:
   - Keep `Connect IDE / Agent` (`data-testid="connect-ide-btn"`) as the **sole primary CTA** (`.sm-btn.sm-btn-primary`).
   - Keep Tour (`data-testid="open-tour-btn"`) and Refresh as crisp ghost icon buttons (`.sm-btn.sm-btn-subtle`) with tactile active depression.
   - Refine space switcher dropdown and `Custom...` toggle to match `8px` tactile radii and soft focus rings.
2. **At-a-Glance Health Strip (Tier 1)**:
   - **Welcome Strip (`data-testid="welcome-strip"`)**: Calm subtle surface with soft brand dot instead of heavy `border-left: 3px solid`.
   - **Clarity Status Banner (`data-testid="clarity-status-banner"`)**: Soft tonal wash (`--sm-drift-soft` / `--sm-pass-soft` / `--sm-brand-soft`) with crisp hairline ring — never screaming bright yellow.
   - **4 Tactile KPI Tiles (`.sm-kpi-ribbon`)**:
     - Remove loud 3px colored top strips; place a subtle `7px` semantic dot beside each label (`Tracked Tickets`, `Who Is Working Now`, `Known Dead-Ends to Avoid`, `Acceptance Criteria Alerts`).
     - Crisp `26px` `tabular-nums` metric value, generous `16px 18px` padding, tactile hover lift (`-2px`) + `:active` click depression (`1px`, `scale(0.985)`).
     - Active filtered tile highlights cleanly with soft brand wash (`--sm-brand-soft`) and crisp ring (`inset 0 0 0 1.5px var(--sm-brand)`).
3. **Tactile Segmented Workspace Switcher (Tier 2)**:
   - Upgrade `Project Risk Heatmap` / `Linked Tickets Map` tabs to the recessed segmented control with `layoutId="sm-cp-tab-indicator"` using `transition={SPRING_TACTILE}`.
4. **Heatmap Workspace (Tier 3)**:
   - Add `<kbd className="sm-kbd">/</kbd>` badge inside the search input wrapper (fades out when query is non-empty).
   - Upgrade Heatmap cards (`data-testid={`heatmap-card-${iss.issue_key}`}` — MUST remain `<button>`!) with soft elevation, monospace issue key, calm sentence-case status pill with dot, subtle inset left accent pill (no harsh `4px` hard border), and hover `↗` arrow nudge (`.sm-open-arrow`).
5. **Slide-Over Onboarding & Tour Drawer**:
   - Upgrade `.sm-drawer-mode-bar` to use a sliding `layoutId="sm-drawer-mode-pill"` spring pill (`SPRING_TACTILE`).
   - Upgrade IDE connection cards, CLI/JSON copy buttons (with `.sm-btn-copied` spring checkmark feedback), and 4-step tour controls (including crisp `<kbd className="sm-kbd">←</kbd>` / `<kbd className="sm-kbd">→</kbd>` keycap hints).
   - Preserve `MCP_ENDPOINT = 'https://mcp.atlassian.com/forge/e92f7179-53ac-43b6-b9e4-09f1a379474c'` and `<details ... data-testid="engine-details">` verbatim.

---

### 3.5 `static/syncmind-ui/src/components/BlastRadiusSvg.tsx`

1. **Softer Graph Geometry (Anti-Sharpness)**:
   - Increase SVG node corner radius from `rx={6}` to `rx={10}` and collision halo from `rx={9}` to `rx={13}`.
   - Soften the left semantic indicator bar inside each SVG node: inset `x={-NODE_W / 2 + 5} y={-NODE_H / 2 + 9} width={3} height={NODE_H - 18} rx={1.5}` (a refined floating accent pill instead of a flush edge stripe).
   - Soften background dot grid opacity (`opacity="0.45"`) and SVG wrapper container (`.sm-svg-wrap` with `border-radius: 12px`, tonal canvas background, soft hairline ring).
2. **Tactile Graph Controls**:
   - Upgrade `.sm-graph-filter-group` and `.sm-graph-zoom-group` to `border-radius: 8px` with tactile active depression and soft hairline dividers.
3. **Calm Node Inspector**:
   - Upgrade `.sm-node-inspector` with `border-radius: 10px`, soft `--sm-shadow-card`, monospace node ID, and crisp tactile `Open Ticket ↗` button.
   - Use muted legend dots (`border-radius: 50%`, `7px`) instead of sharp `2px`-radius squares.

---

### 3.6 Non-Negotiable Preservation & Verification Contract

`@ui-artisan` MUST preserve **100%** of the following contracts (verified by `tests/prd-ux-onboarding.test.ts` and `tests/e2e/syncmind-ux-onboarding.e2e.mjs`):

1. **Canonical Endpoint**:
   - `MCP_ENDPOINT = 'https://mcp.atlassian.com/forge/e92f7179-53ac-43b6-b9e4-09f1a379474c'` in `ProjectPageView.tsx`.
2. **All `IssuePanelView.tsx` `data-testid`s & Source Assertions**:
   - `issue-error-card`, `clarity-checklist-heading`, `ac-progress-bar` (visible above the fold), `clarity-status-banner`, `clarity-lock-heading`, `issue-alert-strip`, `issue-alert-strip-toggle`, `issue-tab-actions`, `issue-tab-memory`, `issue-tab-dependencies`, `inline-composer`, `composer-btn-dead-end`, `composer-btn-decision`, `composer-btn-evidence`, `redaction-preview-badge`, `composer-form-dead-end`, `composer-form-decision`, `composer-form-evidence`, `polarity-conflict-card`, `conflict-resolve-keep-new`, `conflict-resolve-keep-existing`, `conflict-resolve-invalidate`, `post-jira-comment-btn`, `handoff-timeline-strip`, `clarity-dead-ends-heading`, `close-autopsy-preview-btn`, `preview-autopsy-btn`, `engine-details` (must be `<details ...>` WITHOUT `open`, containing `Vector Clock:`, `TOON`, `Jaccard`), `release-lock-confirm`, `composer-discard-confirm`.
   - Exact source strings: `disabled={!canEdit || busy}`, no `Drift Clock (` before `data-testid="engine-details"`.
   - Note: `inline-composer` and its 3 buttons MUST remain rendered & visible on the default `actions` tab without requiring an extra click to reveal the bar itself.
3. **All `ProjectPageView.tsx` `data-testid`s & Source Assertions**:
   - `connect-ide-btn`, `open-tour-btn`, `welcome-strip`, `welcome-start-tour-btn`, `welcome-dismiss-btn`, `clarity-status-banner`, `clarity-lock-heading`, `clarity-dead-ends-heading`, `clarity-checklist-heading`, ``heatmap-card-${iss.issue_key}`` (rendered as `<button>`), `onboarding-panel`, `drawer-mode-connect`, `drawer-mode-tour`, `ide-connect-cursor`, `ide-connect-claude`, `ide-connect-agy`, `ide-connect-vscode`, `admin-mcp-shortcut`, `copy-rules-cursorrules`, `copy-rules-claudemd`, `clipboard-fallback-box`, `engine-details` (collapsed `<details>` containing `Vector Clock:`, `TOON`, `Jaccard`), `tour-connect-ide-cta`, `reset-demo-btn`, `confirm-discard-space`, `confirm-reset-demo`.
   - Exact source strings: `setShowOnboarding((prev) => !prev)`, `{showOnboarding && (`, `href={ideSpecs.cursor.deepLinkUrl}`, `activeIdeSpec.configJson`, `handleIdeConnect('claude')`, `handleIdeConnect('agy')`, `href={ideSpecs.vscode.deepLinkUrl}`, `admin.atlassian.com`, `syncmind-mcp-server`, no `Clock ({` before `data-testid="engine-details"`.
4. **All `UiPrimitives.tsx` `data-testid`s**:
   - `toast-stack`, `toast-${toast.tone}`, `back-to-top-btn`, plus forwarded `testId` on `DismissibleBanner`, `InlineConfirmBar`, and `SlideOverDrawer` (`${testId}-backdrop`).
5. **Browser Visual & Tactile Verification Checklist (Light + Dark Mode)**:
   - Confirm in a ~732px Jira Issue Panel viewport AND ~1280px Control Plane viewport:
     - Only **1** solid primary blue CTA visible per viewport.
     - Zero nested bordered boxes; zero sharp `4px` buttons; zero duplicate orange/amber alert walls.
     - Verification Checklist is immediately visible above the fold on Issue Panel.
     - Segmented control pill glides smoothly with spring physics on tab click.
     - Buttons exhibit crisp `-1px` hover lift (no text blur) and physical `1px` `:active` click depression.
     - Both Light (`[data-color-mode='light']` / default) and Dark (`[data-color-mode='dark']`) modes maintain ≥ 4.5:1 text contrast and clean surface layering.
