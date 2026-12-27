# Development Guide

Comprehensive guide for setting up, running, and developing the Japan Immigration Statistics Dashboard locally.

## Table of Contents

- [Prerequisites](#prerequisites)
- [Installation](#installation)
- [Running the Project](#running-the-project)
- [Build and Deployment](#build-and-deployment)
- [Project Structure](#project-structure)
- [Key Technologies](#key-technologies)
- [Common Tasks](#common-tasks)
- [Troubleshooting](#troubleshooting)

## Prerequisites

### Required

- **Node.js** — the version is pinned in `.nvmrc` (Node 26); every workflow reads it from there via `node-version-file`, so CI and the deploy always match. Run `nvm use` to adopt it locally
  - Download from [nodejs.org](https://nodejs.org/)
  - Verify: `node --version`

- **npm** — 9.0.0 or higher (included with Node.js)
  - Verify: `npm --version`

- **Git** — For version control
  - Download from [git-scm.com](https://git-scm.com/)

### Optional

- **VS Code** — Recommended editor
  - Extensions: Oxc (runs Oxlint), Prettier
- **Docker** — For containerized development (optional)

## Installation

### 1. Clone the Repository

```bash
git clone https://github.com/RetroHazard/JP_Immigration_Dashboard.git
cd JP_Immigration_Dashboard
```

### 2. Install Dependencies

```bash
npm install
```

This installs all dependencies from `package-lock.json` (locked versions for consistency).

### 3. Verify Installation

```bash
npm run lint        # Check that Oxlint works
npm run typecheck   # Check that TypeScript resolves
npm test            # Verify tests run
npm run build       # Ensure production build succeeds
```

These are the same four commands `verify.yaml` runs in CI, in the same order.

## Running the Project

### Development Server

```bash
npm run dev
```

- **URL:** `http://localhost:3000`
- **Features:**
  - Hot module reloading (HMR) — Code changes appear instantly
  - Turbopack compiler for faster builds
  - Automatic CHANGELOG syncing
  - Build info generation

The server runs on port 3000. Press `Ctrl+C` to stop.

### Production Build & Server

```bash
npm run start
```

- Builds the project for production (`build/` directory)
- Starts a local server to serve the built files
- URL: `http://localhost:3000` (after build completes)
- Useful for testing production-like behavior locally

### Building Without Serving

```bash
npm run build
```

- Creates an optimized production build in `build/`
- Does NOT start a server
- Output includes build size information

## Build and Deployment

### Build Process

`npm run build` runs, in order:

1. **Build Info Generation** — `react-build-info` injects version and timestamp
2. **CHANGELOG Syncing** — `scripts/sync-changelog.js` copies `CHANGELOG.md` into `public/`
3. **Data Transform** — `scripts/transform-data.mts` walks the dataset manifest (`scripts/datasets.mjs`) and turns each raw e-Stat payload (or a generated fixture, if it's absent) into the compact file the client fetches: `public/datastore/processingData.json` → `public/data/dashboard.json`, and `public/datastore/residentsData.json` → `public/data/residents.json`
4. **Next.js Build** — Compiles React + TypeScript to a static export (`output: 'export'` in `next.config.ts`)
5. **Strip Raw Data** — `scripts/strip-raw-data.mjs` removes `datastore/` from the exported output so the verbose raw payload never ships to visitors
6. **Output Location** — All files go to the `build/` directory

`npm run dev` runs the data transform once (via the `predev` script) and then starts `next dev --turbopack` with build-info generation and CHANGELOG syncing, same as build.

### Working with real e-Stat data locally

Both transforms fall back to a deterministic fixture when their raw payload is absent, so
nothing below is required to run the dashboard — it is only needed to see real figures.

Each fixture spans the same period as the table it stands in for — processing from 2020-11, residents from
2012-12 — so anything keyed to a date, the policy event markers included, appears locally and in CI exactly
where it appears in production.

1. Register for an application ID at [e-Stat](https://www.e-stat.go.jp/) and export it:

   ```bash
   export ESTAT_APP_ID=<your application id>
   ```

2. Fetch every table in the manifest:

   ```bash
   node scripts/fetch-estat-data.mjs --all
   ```

   Or just one, by its manifest id:

   ```bash
   node scripts/fetch-estat-data.mjs --dataset residents --force
   ```

   Without `--force`, a payload that is already on disk is validated and kept rather than
   re-downloaded — the same behaviour the deploy relies on when the cache has already
   supplied it. For a table that is not in the manifest, pass `--stats-data-id` and
   `--out` together.

Use the script rather than fetching by hand. `getStatsData` **caps a response at 100,000
rows** and reports the continuation offset as `RESULT_INF.NEXT_KEY`; the Foreign Residents
table is roughly twice that. A short read arrives as HTTP 200 with valid JSON and complete
metadata, so nothing about it looks wrong — it is simply missing rows. The script pages
until `NEXT_KEY` is gone, merges, and asserts the merged row count against `TOTAL_NUMBER`
before writing.

CI runs this exact script — `node scripts/fetch-estat-data.mjs --all` is the deploy's
fetch step verbatim — so local and CI fetches cannot drift.

`scripts/transform-data.mts` re-checks completeness before transforming either payload
(`src/utils/estatPayload.ts`). If a file is short it fails immediately and names the
shortfall, rather than letting it surface downstream as a reconciliation failure against a
hierarchy that is actually correct. Delete either file to go back to the fixture.

### Deployment

The project uses **GitHub Pages** for hosting, driven by `.github/workflows/deploy.yaml`:

1. **On push to `main`** — a path filter restricts this to commits that actually reach the built site (`src/`, `public/`, `scripts/`, the build config, and `CHANGELOG.md`, which is synced into `public/`). Documentation-only commits do not redeploy.
2. **On new data** — the Data Watcher calls the deploy workflow directly when e-Stat publishes new figures.
3. **Manually** — via `workflow_dispatch` on the Deploy workflow.

A push to `main` runs the checks first: `deploy.yaml` calls `verify.yaml` (lint, typecheck, test) before publishing, so nothing reaches production unverified. Two of `verify.yaml`'s steps are inputs rather than fixtures of it — the fixture build (`skip-build`) and the lockfile check (`skip-lockfile-check`) — and the deploy turns both off: it builds against real data itself, and lockfile dev flags do not affect the built output.

All three inputs are phrased as `skip-*`, defaulting to false and read with `!`. The `inputs` context is null on a `pull_request`, and GitHub casts both null and false to 0 in a comparison — so a `run-*` flag would read as "off" on exactly the runs that need it on.

The watcher's deploy passes `skip-verify: true`. On a data-only publish the code is the
commit that already passed lint, typecheck and test on its way into `main`, and none of
the three read data — re-running them would verify nothing. The build itself still runs,
which is what catches a payload that fails its completeness or reconciliation checks.

### Workflow layout

| File | Trigger | Purpose |
| --- | --- | --- |
| `verify.yaml` | `pull_request`, `workflow_call` | The quality gate: lockfile check, lint, typecheck, test, optional build. Reports as `verify` on a pull request |
| `deploy.yaml` | push to `main` (path-filtered), dispatch, `workflow_call` | Verifies (unless `skip-verify: true`), then builds against real data and publishes to Pages |
| `watcher.yaml` | daily cron, dispatch | Probes e-Stat for new data; calls `deploy.yaml` when it changes |

`.github/actions/setup` (Node + install + build info) is the one composite action.
Fetching is a plain `node scripts/fetch-estat-data.mjs` step — the script writes its own
step outputs, so wrapping it in an action added a file without adding behaviour.

`verify.yaml` runs on pull requests only. A `push` trigger would duplicate every run for
branches with an open PR; pushes to `main` are covered by `deploy.yaml`'s verify job.

### Data Updates

Data is automatically updated via the **Data Watcher Workflow**. The logic lives in
`scripts/estat-watch.mjs`, not in the YAML — the workflow only restores the cache, runs
the script, and acts on its outputs.

- **Schedule:** Daily at 10:05 AM JST, year-round (not just around the expected release window)
- **Probe, don't download:** each run asks e-Stat for a single row per table (`limit=1&metaGetFlg=N`), which returns `TABLE_INF.SURVEY_DATE` in a couple of kilobytes. On a normal day that is the entire run. The full payloads — hundreds of thousands of rows — are downloaded only once something has actually moved.
- **Trigger:** a `SURVEY_DATE` that differs from the one recorded in `public/datastore/.estat-baseline.json`, restored from the cache.
- **Action:** deploys only when a change is detected. A table with no baseline yet (first run, evicted cache, or one just added to the manifest) is recorded without deploying — never seen is not the same as moved. The daily run also refreshes the cache's last-accessed time, which is what keeps it from being evicted.
- **All or nothing:** when any table moves, every table is re-downloaded and the baseline rewritten. One cache entry covers the whole `public/datastore/` directory — including the baseline — so a deploy can never pair a fresh copy of one table with a stale copy of another, and the record of what was published can never be restored without the data it describes.
- **Cache:** the watcher owns the `estat-data-*` cache and saves under a key derived from the payloads' content hash; `deploy.yaml` only reads it, resolving the newest entry through the `estat-data-` restore-key prefix. A separate `prune` job deletes superseded entries — separate because it needs `actions: write`, which has no business in the job that processes a third-party response. It confirms the entry it is keeping actually exists before deleting anything, since `actions/cache/save` warns rather than fails on a duplicate key.
- **Failure modes:** a missing or null `SURVEY_DATE` fails the run rather than being read as "no change" — a silent stall is the one outcome a change detector must never produce, so a schema change on e-Stat's side surfaces as a red run *with a run summary that says so*. An unreadable baseline (a corrupted cache entry) only warns and re-baselines, since failing there would leave the bad entry in place and wedge every later run.

See `.github/workflows/watcher.yaml` and `scripts/estat-watch.mjs` for details. The
change-detection rule itself is `decide()`, pinned by `scripts/__tests__/estat-watch.test.mjs`.

## Project Structure

```
JP_Immigration_Dashboard/
├── src/
│   ├── App.tsx                        # Data-loading gate: spinner/error/DashboardShell
│   ├── index.css                      # Tailwind v4 entry + Civic Glass @theme tokens
│   ├── test-utils.tsx                 # renderWithProviders(); bare RTL render throws without LocaleProvider
│   │
│   ├── app/
│   │   ├── layout.tsx                 # Root layout: fonts, metadata, GoogleAnalytics
│   │   ├── favicon.ico
│   │   ├── robots.txt
│   │   └── [[...slug]]/
│   │       ├── page.tsx               # generateStaticParams + renders ClientWrapper
│   │       └── client.tsx             # Client providers: nuqs, theme, locale, tooltip, error boundary
│   │
│   ├── components/
│   │   ├── DashboardShell.tsx         # The single responsive shell (header, tabs, filters, estimator)
│   │   ├── ActiveChart.tsx            # Memoized switch over the active chart registry entry
│   │   ├── FilterPanel.tsx            # Bureau/type filter controls + compare + airport toggle
│   │   ├── ResidentFilterPanel.tsx    # Region/nationality/status-group filter controls, cascading
│   │   ├── StatsSummary.tsx           # Summary stat cards (Application Processing)
│   │   ├── ResidentsStatsSummary.tsx  # Summary stat cards (Resident Population), incl. % of total population
│   │   ├── EstimationCard.tsx         # Processing Time Estimator (sidebar/sheet)
│   │   ├── EstimationFormula.tsx      # The estimator's five-step KaTeX breakdown
│   │   ├── ChartDataTable.tsx         # Collapsible per-chart data table + CSV export
│   │   ├── ChangelogModal.tsx         # CHANGELOG.md viewer (shadcn Dialog, collapsible months)
│   │   │
│   │   ├── charts/
│   │   │   ├── IntakeProcessingBarChart.tsx      # Bklit ComposedChart (stacked bars + two lines, dual axis)
│   │   │   ├── CategorySubmissionsLineChart.tsx  # Bklit LineChart
│   │   │   ├── OutcomesSankeyChart.tsx           # Bklit Sankey + Gauge
│   │   │   ├── BureauDistributionRingChart.tsx   # Bklit PieChart (donut)
│   │   │   ├── CategoryMixTreemap.tsx            # Custom zoomable treemap
│   │   │   ├── CategoryMixSunburst.tsx           # Alternate sunburst view (same data hierarchy)
│   │   │   ├── ProcessingEfficiencyLollipop.tsx  # Custom ranked lollipop (CSS grid rows)
│   │   │   ├── ProcessingEfficiencyQuadrantChart.tsx  # Alternate quadrant scatter view (same data)
│   │   │   ├── EfficiencyHoverCard.tsx           # Shared hover card for the efficiency views
│   │   │   ├── GeographicDistributionChart.tsx   # Bklit choropleth (visx + topojson)
│   │   │   ├── PopulationGrowthChart.tsx         # Bklit ComposedChart; residents per half-year, group/region toggle
│   │   │   ├── NationalityTrendChart.tsx         # Bklit LineChart; largest nationalities over time
│   │   │   ├── ResidentFlowsSankeyChart.tsx      # Bklit Sankey, 3-tier: region → country → status group
│   │   │   ├── ResidenceStatusSunburst.tsx       # Bklit SunburstChart; live status-mix view
│   │   │   ├── ResidenceStatusMixChart.tsx       # Alternate treemap view (same hierarchy, unregistered)
│   │   │   ├── OriginChoroplethChart.tsx         # Bklit choropleth; resident count by country, log scale
│   │   │   ├── NationalityMoversChart.tsx        # Diverging bar; biggest gains/losses between range endpoints
│   │   │   ├── sunburstHint.ts                   # Pointer-aware hint text for the two sunburst views
│   │   │   └── __tests__/                        # Chart tests (markers, tap behaviour, efficiency rows, outcome colors)
│   │   │
│   │   ├── common/
│   │   │   ├── ChartComponents.tsx    # Chart registry: key, icon, filters, ranges, data table per chart
│   │   │   ├── ErrorBoundary.tsx
│   │   │   ├── FilterInput.tsx
│   │   │   ├── FormulaTooltip.tsx     # KaTeX formula popover for the estimator
│   │   │   ├── IconTooltip.tsx        # Wrapper over the shadcn/Radix Tooltip
│   │   │   ├── LanguageSwitcher.tsx   # Locale picker; renders nothing while LOCALE_SWITCHER_ENABLED is false
│   │   │   ├── LoadingSpinner.tsx
│   │   │   ├── PeriodSelector.tsx     # Range picker (Application Processing + "range"-mode resident charts)
│   │   │   ├── PolicyEventList.tsx   # Policy-event markers hook + the collapsible list of sourced events
│   │   │   ├── SnapshotPeriodSelector.tsx  # Single half-year picker for "snapshot"-mode resident charts
│   │   │   ├── SeriesLegend.tsx
│   │   │   └── StatCard.tsx
│   │   │
│   │   ├── ui/                        # shadcn/Radix primitives (vendored)
│   │   │   └── badge, button, card, collapsible, dialog, label, popover,
│   │   │       select, separator, sheet, skeleton, tabs, toggle(-group),
│   │   │       tooltip
│   │   │
│   │   ├── bklit/                     # Vendored Bklit UI chart library (visx-based)
│   │   │   ├── charts/                # Line/Bar/Pie/Sankey/Sunburst/Choropleth/Radar/Gauge primitives
│   │   │   └── components/
│   │   │
│   │   └── __tests__/
│   │       ├── ChangelogModal.test.tsx
│   │       ├── EstimationFormula.test.ts
│   │       ├── LanguageSwitcher.test.tsx
│   │       ├── LanguageSwitcherGate.test.tsx
│   │       ├── components.smoke.test.tsx
│   │       └── residents.smoke.test.tsx
│   │
│   ├── hooks/
│   │   ├── useImmigrationData.ts      # Fetches + unpacks public/data/dashboard.json
│   │   ├── useResidentsData.ts        # Fetches + unpacks public/data/residents.json
│   │   ├── useCoarsePointer.ts        # Touch detection; hover handlers are not attached on a coarse pointer
│   │   └── useTapPin.ts               # Per-chart half of tap-to-pin; which datapoint holds the pin
│   │
│   ├── utils/
│   │   ├── dashboardData.ts           # Pack/unpack format shared with scripts/transform-data.mts
│   │   ├── dataTransform.ts           # e-Stat payload → ImmigrationData[] flattening
│   │   ├── estatPayload.ts            # Guards against a truncated e-Stat response (100k-row cap)
│   │   ├── correctBureauAggregates.ts # Subtracts branch offices out of aggregate bureaus
│   │   ├── loadLocalData.ts           # Runtime fetch of public/data/dashboard.json
│   │   ├── loadResidentsData.ts       # Runtime fetch of public/data/residents.json
│   │   ├── selectors.ts               # BureauScope-aware data selection/filtering
│   │   ├── excludeAirportData.ts      # Airport toggle: drops branch rows AND subtracts them from the nationwide aggregate
│   │   ├── calculateEstimates.ts      # Queue-position / processing-time estimation model
│   │   ├── categoryMixTree.ts         # Shared hierarchy for the Category Mix charts
│   │   ├── processingEfficiency.ts    # Per-bureau received/processed/completion; shared by the efficiency views and their table
│   │   ├── chartTables.ts             # Per-chart data table models (row axis varies by chart)
│   │   ├── chartTableCsv.ts           # TableModel → CSV; English-pinned, RFC 4180 quoting
│   │   ├── bureauColors.ts            # Per-theme bureau color helpers
│   │   ├── getBureauData.ts           # Bureau option lookups
│   │   ├── urlApplicationDetails.ts   # Estimator permalink <-> URL params
│   │   ├── renderChangelog.tsx        # Minimal inline-markdown renderer; months render as collapsibles
│   │   ├── logger.ts                  # Dev-only console logger
│   │   ├── residentsData.ts           # Pack/unpack format for residents.json
│   │   ├── loadResidentsData.ts       # Runtime fetch of public/data/residents.json
│   │   ├── residentsTransform.ts      # e-Stat payload → ResidentRecord[] flattening + verifyResidentTotals
│   │   ├── residentsSelectors.ts      # useSelectedResidents; residents-cube analogue of selectors.ts
│   │   ├── residentsGrowth.ts         # Growth-chart series builders (status-group/region), indexSeries()
│   │   ├── residentsFlows.ts          # Sankey flow builder: region → country → status, top-N + "other"
│   │   ├── residenceStatusTree.ts     # Shared hierarchy for the Residence Status views (sunburst + treemap)
│   │   ├── residentPeriod.ts          # Half-yearly period formatting/ordering
│   │   ├── residentUrlParams.ts       # URL params for region/nationality/group, incl. legacy status-code mapping
│   │   └── __tests__/                 # Unit tests (*.test.ts)
│   │
│   ├── constants/
│   │   ├── applicationOptions.ts
│   │   ├── bureauOptions.ts
│   │   ├── japanPrefectures.ts
│   │   ├── statusCodes.ts
│   │   ├── nationalities.ts           # Nationality/region identity table (ISO 3166-1, M49 continent codes)
│   │   ├── residenceStatuses.ts       # Residence-status identity table + corrected parent hierarchy
│   │   ├── japanPopulation.ts         # Japan's total population by year (denominator for % of total)
│   │   └── policyEvents.ts            # Dated policy changes per dataset, each with its government source
│   │
│   ├── contexts/
│   │   └── ThemeContext.tsx           # Thin adapter over next-themes
│   │
│   ├── i18n/                          # See src/i18n/README.md
│   │   ├── locales/
│   │   │   ├── en.ts                  # Source of truth; DictionaryKey derives from it
│   │   │   ├── de.ts                  # Complete German catalogue
│   │   │   ├── es.ts                  # Complete Spanish catalogue
│   │   │   ├── fr.ts                  # Complete French catalogue
│   │   │   ├── it.ts                  # Complete Italian catalogue
│   │   │   ├── ja.ts                  # Complete Japanese catalogue
│   │   │   ├── ko.ts                  # Complete Korean catalogue
│   │   │   ├── pt.ts                  # Complete European Portuguese catalogue
│   │   │   ├── tl.ts                  # Complete Tagalog catalogue
│   │   │   ├── vi.ts                  # Complete Vietnamese catalogue
│   │   │   ├── zh-cn.ts               # Complete Simplified Chinese catalogue
│   │   │   ├── zh-tw.ts               # Complete Traditional Chinese catalogue
│   │   │   ├── _template.ts           # Generated starting point (npm run i18n:template)
│   │   │   └── index.ts               # Registry — one entry per language, with its status
│   │   ├── LocaleContext.tsx          # Provider + useLocale()
│   │   ├── translate.ts               # Lookup, interpolation, plural selection
│   │   ├── formatters.ts              # Locale-bound number / percent / date
│   │   ├── useDomainLabels.ts         # Joins code-only constants to catalogue text
│   │   ├── T.tsx                      # Strings that wrap a link or emphasis
│   │   ├── types.ts
│   │   └── config.ts                  # LOCALE_SWITCHER_ENABLED, storage keys
│   │
│   └── lib/
│       ├── utils.ts                   # cn() class-merge helper (shadcn convention)
│       ├── motion.ts                  # Anime.js scope helper + reduced-motion gate
│       └── tooltip-pin.ts             # One pinned tooltip per page; outside-tap / scroll / Escape dismissal
│
├── public/
│   ├── data/dashboard.json            # Build-time-transformed processing data the client fetches
│   ├── data/residents.json            # Build-time-transformed residents data the client fetches
│   ├── datastore/processingData.json  # Raw e-Stat 0003449073 (build input; stripped from export output)
│   ├── datastore/residentsData.json   # Raw e-Stat 0004019020 (build input; stripped from export output)
│   ├── datastore/.estat-baseline.json # SURVEY_DATE the watcher last published, per dataset
│   ├── static/japan.topo.json         # TopoJSON for the regional map
│   ├── static/world.topo.json         # TopoJSON for the world origins map
│   ├── CHANGELOG.md                   # Synced from the repo root at build time
│   └── favicon.ico, manifest.webmanifest, og.png, ...
│
├── .github/
│   ├── workflows/
│   │   ├── verify.yaml            # The gate: lint, typecheck, test, optional build (PRs + called)
│   │   ├── deploy.yaml            # Verify + build + deploy to Pages (push to main, dispatch, called)
│   │   └── watcher.yaml           # Scheduled e-Stat probe; calls deploy.yaml on change
│   ├── actions/
│   │   └── setup/                 # Composite: Node from .nvmrc, npm ci, build info
│   ├── ISSUE_TEMPLATE/            # Issue templates
│   ├── PULL_REQUEST_TEMPLATE/     # Opt-in PR templates (translation, dependencies), via ?template=
│   └── pull_request_template.md   # Default PR description
│
├── scripts/
│   ├── datasets.mjs               # The dataset manifest — single source of truth for the pipeline
│   ├── transform-data.mts         # Build-time e-Stat → public/data transform, per manifest entry
│   ├── fetch-estat-data.mjs       # Paged e-Stat download + merge, and the cheap SURVEY_DATE probe
│   ├── estat-watch.mjs            # The watcher's change-detection logic (see __tests__/)
│   ├── generate-fixture.mjs       # Deterministic processing fixture for local/CI builds
│   ├── generateResidentsFixture.mts # Deterministic residents fixture (imports the real code lists)
│   ├── generate-locale-template.mts # Emits the locale template from src/i18n
│   ├── localeTemplate.ts          # The transform behind it, importable so tests can assert it is current
│   ├── strip-raw-data.mjs         # Removes datastore/ from the exported build output
│   ├── sync-changelog.js          # Copies CHANGELOG.md into public/
│   ├── vendor-bklit.mjs           # Pulls Bklit UI registry items into the repo
│   ├── vendor-world-topology.mjs  # One-shot vendoring of world-atlas into public/static
│   ├── simplify-japan-topology.mjs # One-shot Visvalingam–Whyatt pass over public/static/japan.topo.json
│   └── og-template.html
│
├── package.json                   # Dependencies and scripts
├── tsconfig.json                  # TypeScript config
├── next.config.ts                 # Next.js config (static export)
├── .oxlintrc.json                 # Oxlint config
├── vitest.config.ts               # Vitest config
├── .prettierrc                    # Prettier config
└── README.md                      # Project overview
```

Note: Tailwind v4 is configured via `@theme`/`:root` tokens directly in `src/index.css` — there is no `tailwind.config.ts`.

Tests aren't listed above beyond the folders that hold them: they live in a `__tests__/` directory beside the code
they cover, in `src/` and in `scripts/` alike, so the tree names the folder rather than its contents.

## Key Technologies

### Frontend Framework

- **Next.js 16** (`16.4.3`) — React framework, built as a static export (`output: 'export'`)
- **React 19** (`^19.3.1`) — Component library
- **TypeScript 7.1** (`^7.1.2`) — Strict-mode, type-safe JavaScript

### Styling

- **Tailwind CSS v4** (`^4.3.3`) — Utility-first CSS, configured via `@theme`/`:root` tokens directly in `src/index.css` (no `tailwind.config.ts`)
- **@tailwindcss/forms** — Form component styling
- **tw-animate-css** — Animation utility classes
- **class-variance-authority**, **tailwind-merge**, **clsx** — Variant and class-merging helpers (shadcn/ui convention)

### Data Visualization

- **Bklit UI** (vendored, MIT) — `src/components/bklit/` — the chart primitive library (Line/Bar/Pie/Sankey/Sunburst/Choropleth/Radar/Gauge), built on visx
- **@visx/*** (curve, event, geo, gradient, grid, group, pattern, responsive, sankey, scale, shape, zoom) — visx primitives Bklit UI is built on
- **d3-array**, **d3-geo**, **d3-sankey**, **d3-scale**, **d3-shape**, **topojson-client** — scales, geography, and Sankey layout helpers
- **KaTeX** (`^0.19.1`) + **react-katex** — Mathematical notation rendering for the estimator's formulas

### UI Utilities

- **radix-ui** (`^1.8.1`) — Unstyled accessible primitives underlying the shadcn/ui components (Collapsible, Dialog, Popover, Select, Sheet, Tabs, Toggle, Tooltip, ...)
- **@base-ui/react** (`^1.9.0`) — A second primitive library, carried by the vendored Bklit kit rather than chosen here. Its only importer is `bklit/charts/legend/legend-progress.tsx`, which no chart composes, so nothing from it reaches the bundle. Radix is the choice for app UI
- **lucide-react** — Icon library
- **next-themes** — Dark/light mode, adapted by `src/contexts/ThemeContext.tsx`
- **nuqs** — Type-safe URL query state (active chart, filters, time range, compare)
- **animejs** (Anime.js v4) — Motion/animation layer (`src/lib/motion.ts`)
- **@number-flow/react** — Animated number counters (StatCard)

### Development

- **Vitest 5** (`^5.0.5`) — Unit testing framework (jsdom environment)
- **@testing-library/react** — Component testing utilities
- **Oxlint** (`1.99.0`) — Linting, configured in `.oxlintrc.json`. The rules mirror `eslint-config-next/core-web-vitals`, plus import sorting, unused-import removal and the hardcoded-text guard. It parses TypeScript itself, so it does not depend on the `typescript` version; typescript-eslint does not support TypeScript 7
- **Prettier 3** (`^3.9.10`) — Code formatting, with `prettier-plugin-tailwindcss`

### Build & Deployment

- **GitHub Actions** — CI/CD automation (`verify.yaml`, `deploy.yaml`, `watcher.yaml`)
- **GitHub Pages** — Static site hosting
- **react-build-info** — Build metadata injection (version + build date)
- **tsx** — Runs the TypeScript build-time data transform script

## Common Tasks

### Adding a New Feature

1. **Create a branch:**
   ```bash
   git checkout -b feature/feature-name
   ```

2. **Create the chart component** (named export). Application Processing charts take `ImmigrationChartData` props; Resident Population charts take `ResidentChartData` instead (both from `src/components/common/ChartComponents.tsx`):
   ```typescript
   // src/components/charts/NewChart.tsx
   import type { ImmigrationChartData } from '../common/ChartComponents';

   export const NewChart: React.FC<ImmigrationChartData> = ({ data, filters, range }) => {
     return <div>Chart here</div>;
   };
   ```

3. **Register it in the chart registry** — charts aren't imported into a page directly; they're added to `PROCESSING_CHARTS` or `RESIDENT_CHARTS`, which drive the tabs, card header, and period selector. `label`/`description` aren't set here — they resolve through `useChartRegistry()` from the `charts.<key>.label`/`.description` catalogue keys, added per locale (see [Localization](#i18n)):
   ```typescript
   // src/components/common/ChartComponents.tsx
   import { NewChart } from '../charts/NewChart';

   export const PROCESSING_CHARTS: ProcessingChartDefinition[] = [
     // ...existing entries
     {
       key: 'new-chart',
       dataset: 'processing',
       icon: SomeLucideIcon,
       component: NewChart,
       filters: { bureau: true, appType: true },
       table: 'intakeByMonth',
       compare: false,
       ranges: ['6', '12', '24', '36', 'all'],
       defaultRange: '12',
     },
   ];
   ```
   `table` names the data table that stands in as this chart's text alternative — the
   field is required, so a new chart can't ship without someone deciding what its table
   shows. Reuse an existing `ProcessingTableId` where the shape fits; a genuinely new
   shape means a new builder in `src/utils/chartTables.ts`, a new member of the
   `ProcessingTableId` union, and possibly new column labels in all twelve catalogues
   (see [Localization](#i18n)).

   A resident chart follows the same shape but with `dataset: 'residents'`, a `component: React.ComponentType<ResidentChartData>`, `filters: { region, nationality, group }` instead of `{ bureau, appType }`, and a `timeControl` of `'range'` (sums over the picked window, like processing charts) or `'snapshot'` (draws one half-yearly period via `SnapshotPeriodSelector` instead of a window — use this when summing across periods wouldn't make sense, e.g. a cross-tabulation). It carries no `table` — the residents dataset has no data table at all — and goes in `RESIDENT_CHARTS` instead.

4. **Test in dev server:**
   ```bash
   npm run dev
   # Visit http://localhost:3000 and verify
   ```

5. **Run linting, typecheck, and tests:**
   ```bash
   npm run lint
   npm run typecheck
   npm test
   ```

6. **Commit and push:**
   ```bash
   git add .
   git commit -m "feat: add new chart feature"
   git push origin feature/feature-name
   ```

### Updating Data Processing

Data processing is split between a build-time transform and runtime selection. The two datasets follow the same five steps through parallel modules — they share no dimension, so they share no code path either:

| | Application Processing | Resident Population |
|---|---|---|
| 1. **Build-time transform** | `dataTransform.ts` flattens, `correctBureauAggregates.ts` deaggregates the regional bureaus | `residentsTransform.ts` prunes rollups, nested 「うち」 rows and zeros, then `verifyResidentTotals` reconciles the result against e-Stat's own totals |
| 2. **Fetch data** | `useImmigrationData` → `loadLocalData.ts` → `public/data/dashboard.json` | `useResidentsData` → `loadResidentsData.ts` → `public/data/residents.json` |
| 3. **Select/filter** | `selectors.ts` (`selectData`, `useSelectedData`) — bureau scope and type | `residentsSelectors.ts` (`selectResidents`, `useSelectedResidents`) — nationality, status, region, group, period window |
| 4. **Calculate metrics** | `calculateEstimates.ts` (queue estimation), plus per-chart aggregation | per-chart aggregation; `residenceStatusTree.ts` for the status hierarchy |
| 5. **Pass to charts** | `ImmigrationChartData` props | `ResidentChartData` props |

Both transforms run from `scripts/transform-data.mts`, and both files are fetched eagerly at boot in `src/App.tsx` so switching datasets is instant.

To modify calculations:
1. Edit the relevant module from the table above, or the chart component itself
2. Change the matching table builder in `src/utils/chartTables.ts` in the same edit — the
   builders read the same selectors and helpers the charts do (`selectData`,
   `buildCategoryMixTree`, `computeBureauVolumes`), which is what keeps a chart and the
   table under it in agreement. Change one without the other and they disagree silently
3. Add unit tests in `src/utils/__tests__/`
4. Test with `npm test`
5. Verify in dev server with `npm run dev`

### Adding a dataset

The pipeline is driven by the manifest at `scripts/datasets.mjs`. Registering a table
there is what wires it into the fetch script, the watcher, the cache and the build —
**nothing in `.github/` needs to change**, no matter how many datasets there are.

1. **Register it.** Add an entry to `DATASETS`:

   ```js
   { id: 'arrivals', statsDataId: '00034xxxxx',
     raw: 'public/datastore/arrivalsData.json', out: 'public/data/arrivals.json',
     label: 'Entries and Departures' },
   ```

   `raw` must stay under `public/datastore/` — that directory is the unit of caching, and
   `strip-raw-data.mjs` removes it from the export so the verbose payload never ships.

2. **Teach the build what to do with it.** Add a matching entry to `HANDLERS` in
   `scripts/transform-data.mts`, keyed by the same `id`. This is the part a manifest
   cannot express, because flattening an e-Stat cube is specific to that cube:

   | Key | What it does | Required |
   | --- | --- | --- |
   | `writeFixture(outPath)` | Emits a deterministic stand-in so a build works without `ESTAT_APP_ID`. Tag it `TABLE_INF.note: 'FIXTURE …'` so a stale one still identifies itself | yes |
   | `transform(raw)` | Flattens the payload into records | yes |
   | `verify(raw, records)` | Cross-check against the raw payload; return a message to fail the build, or `null` | no |
   | `pack(records, meta)` | Packs to the compact index-table form the client unpacks | yes |
   | `describe(file, records)` | The build log's one-line count summary | yes |

   Registering a dataset without a handler fails the build with exactly this list, rather
   than silently skipping it.

3. **Add the client half** — a loader, selectors and charts, following the table above.
   A new packed file needs a `meta.kind` discriminator (see `residentsData.ts`) so it can
   never be unpacked by the wrong reader.

4. **Fetch and check it:**

   ```bash
   node scripts/fetch-estat-data.mjs --dataset arrivals --force
   npm run build && npm test
   ```

The first watcher run after the manifest changes records the new table's `SURVEY_DATE`
without deploying — never seen is not the same as moved — and publishes on the next
change. The daily probe picks it up with no further work.

### Updating Styles

Styles use Tailwind CSS classes:

```typescript
// Good — use Tailwind classes
<div className="flex items-center justify-between p-4 bg-white dark:bg-gray-900">
  <h1 className="text-2xl font-bold">Title</h1>
</div>

// Avoid — inline styles
<div style={{ display: 'flex', padding: '1rem' }}>
  Content
</div>
```

### Fixing Lint Errors

```bash
# See all errors
npm run lint

# Auto-fix auto-fixable errors
npm run lint -- --fix
```

### Running Tests

```bash
# Run all tests once
npm test

# Run in watch mode (re-runs on file changes)
npm test -- --watch

# Run specific test file
npm test -- src/utils/__tests__/calculateEstimates.test.ts
```

### Managing Dependencies

#### Dependency Pinning Strategy

Some critical dependencies (the Next.js ecosystem, Oxlint) are **pinned to exact versions** to ensure:
- **Stability** — Consistent behavior across all environments
- **Reproducibility** — Same versions in CI/CD and local development
- **Security** — Controlled updates for security-critical packages

Pinned packages:
- `next` — Core framework stability
- `@next/third-parties` — Next.js ecosystem
- `oxlint` — Code quality enforcement. Its JS plugin support, which three of the rules rely on, is alpha; `scripts/__tests__/oxlint-config.test.mjs` checks that they still fire. `eslint` stays in the lockfile only as a peer dependency of the two `eslint-plugin-*` packages, and nothing runs it
- `@types/node` — Matches the Node major in `.nvmrc`. Dependabot is told to ignore its major versions, so it keeps the types current within that line; moving to a new Node major means changing `.nvmrc` and `@types/node` together, by hand

`react`, `react-dom`, and `typescript` currently use `^` ranges rather than exact pins. Unpinned packages allow patch and minor updates for utilities and non-critical dependencies.

#### Automated Updates

Dependabot (`.github/dependabot.yml`) checks npm packages and GitHub Actions on the first of each month. Each run opens at most two pull requests per ecosystem: one for all minor and patch bumps, one for all majors. Pinned packages are bumped like any other, so a `next` patch rides in the minor/patch PR.

Security updates are enabled in the repository settings and open as soon as an advisory is published, whatever the schedule; they are grouped along the same minor/patch vs major line. An npm PR from either needs its lockfile re-shaken before `verify.yaml` will pass (see [Lockfile dev flags](#lockfile-dev-flags)).

#### Security Audits

There is no automated `npm audit` gate in CI today — `verify.yaml` runs lint, typecheck, test, and (on PRs) a fixture build; `deploy.yaml` verifies, builds and deploys. Run audits locally (and before merging dependency changes):

```bash
# Run security audit locally
npm audit

# Run audit with a moderate severity threshold
npm audit --audit-level=moderate

# Fix vulnerabilities automatically
npm audit fix

# Interactive fix (choose which vulnerabilities to address)
npm audit fix --force
```

#### Lockfile dev flags

`package-lock.json` is kept "shaken": `lockfile-shaker` re-flags 64 entries as dev-only that npm would otherwise count as production — the `@img/sharp-*` and other cross-platform binaries, and the `@types/*` packages. None of them is a runtime dependency of a static export: there is no server doing image optimization, and types do not exist at runtime. The practical effect is that `npm audit --omit=dev` reports 3 production advisories instead of 4 (`sharp` drops off).

This is re-applied by the `postinstall` hook, because **npm recomputes the flags from scratch on every `npm install` and reverts all 64**. The hook is what keeps the committed lockfile accurate — do not remove it, and do not "correct" the flags by regenerating the lockfile with `--ignore-scripts`.

`npm ci` does not rewrite the lockfile, so the hook deliberately skips that path (`npm_command != 'ci'`) and CI never needs to re-shake. That is why the deploy workflow installs with `npm ci` alone.

Because the hook only fires on `npm install`, anything that bypasses lifecycle scripts silently reverts all 64 flags — `npm install --ignore-scripts`, or **Dependabot**, which regenerates lockfiles with its own resolver. `verify.yaml` therefore re-runs the shaker on pull requests and fails if it produces a diff:

```
::error file=package-lock.json::package-lock.json is not in its shaken state.
Run 'npm install' locally and commit the resulting package-lock.json.
```

If you see that on a Dependabot PR, run `npm install` on the branch and commit the lockfile. The shaker is idempotent and runs in ~0.3s against the already-installed `node_modules`, so the check costs nothing and needs no second install. The deploy path passes `skip-lockfile-check: true` — the dev flags do not affect the built output, so drift should block a pull request, not a publish.

#### Dependency install scripts

The npm that ships with Node 26 skips dependencies' install scripts unless `allowScripts` in `package.json` approves them, and warns about any it has no entry for. The project's own `postinstall` (the lockfile shaker above) is not affected. One dependency has an install script on Linux, and it is denied deliberately, because it does nothing the build needs:

- `esbuild` — `install.js` validates the platform binary, which already arrives as an optional dependency

When an install warns about a new package, read its script before deciding, then record the decision with `npm install-scripts approve <pkg>` or `npm install-scripts deny <pkg>`. Older npm versions ignore the field.

#### Updating Dependencies

```bash
# Check for outdated packages
npm outdated

# View dependency tree
npm ls

# Update to latest versions (respects pinning strategy)
npm update

# Update a specific package
npm install package-name@latest

# For pinned packages, explicitly update (may require careful testing)
npm install next@latest
```

**Before updating critical dependencies:**
1. Test thoroughly locally (`npm run dev` + manual testing)
2. Run the full test suite (`npm test`)
3. Run security audit (`npm audit`)
4. Commit with clear message explaining why the update was needed

## Troubleshooting

### Port 3000 Already in Use

```bash
# On macOS/Linux, find and kill the process
lsof -ti:3000 | xargs kill -9

# Or use a different port
npm run dev -- -p 3001
```

### Stale Cache Issues

```bash
# Clear the build output/cache — next.config.ts sets distDir: 'build',
# so this project uses build/ instead of the default .next/
rm -rf build

# Clear node_modules and reinstall
rm -rf node_modules package-lock.json
npm install

# Full clean rebuild
npm run build
```

### TypeScript Errors

```bash
# Check for type errors
npx tsc --noEmit

# May indicate issues not caught by Oxlint
```

### Lint Errors

```bash
# View all issues
npm run lint

# Try auto-fixing
npm run lint -- --fix

# If issues persist, manually review the files listed
```

### Build Fails

```bash
# Check for errors in detail
npm run build 2>&1 | head -50

# May indicate type errors or missing dependencies
```

### Data Not Updating

1. Check that `public/data/dashboard.json` exists
2. Verify the file contains valid JSON: `npm test`
3. Check the browser console for fetch errors
4. Ensure the CHANGELOG has been synced: `npm run build`

### Hot Module Reloading (HMR) Not Working

```bash
# Restart the dev server
# Press Ctrl+C to stop
npm run dev
```

### Git Issues

```bash
# Check current branch and status
git status

# If stuck in a bad state, stash changes and start over
git stash
git checkout main
git pull origin main
git checkout -b feature/new-branch
```

### Security Audit Failures

```bash
# View vulnerabilities in detail
npm audit

# See which packages have vulnerabilities
npm audit --json | jq '.vulnerabilities'

# Fix auto-fixable vulnerabilities
npm audit fix

# If npm audit fix doesn't resolve all issues, manually update the affected package
npm install vulnerable-package@latest

# After fixing, verify the audit passes
npm audit --audit-level=moderate
```

**Note:** CI does not currently run `npm audit` automatically. Run it locally before pushing dependency changes.

### Dependency Conflicts

```bash
# If package installations conflict with pinned versions
npm ci  # Uses exact versions from package-lock.json

# Clear and reinstall if CI doesn't work
rm -rf node_modules package-lock.json
npm install

# Check for dependency resolution issues
npm ls

# Force resolution of peer dependency conflicts
npm install --force
```

## Additional Resources

- **Next.js Docs:** https://nextjs.org/docs
- **React Docs:** https://react.dev
- **TypeScript Docs:** https://www.typescriptlang.org/docs
- **Tailwind CSS Docs:** https://tailwindcss.com/docs
- **visx Docs:** https://airbnb.io/visx/ (the primitives Bklit UI's vendored charts are built on)
- **KaTeX Docs:** https://katex.org/docs/ (estimator formula rendering)
- **nuqs Docs:** https://nuqs.dev/ (URL state for filters, chart tab, and the estimator)
- **Anime.js Docs:** https://animejs.com/documentation/ (app-level motion layer)
- **GitHub Actions:** https://docs.github.com/en/actions

Need more help? Open an [issue](https://github.com/RetroHazard/JP_Immigration_Dashboard/issues) or start a [discussion](https://github.com/RetroHazard/JP_Immigration_Dashboard/discussions).
