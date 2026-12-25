# Sao → TypeScript + Vue 3: port plan

**Scope:** Rewrite the web client, not trytond. Baseline: [Tryton default at `9a1584eb97468065c37b9be1b73cf4a9654de697`](https://foss.heptapod.net/tryton/tryton/-/tree/9a1584eb97468065c37b9be1b73cf4a9654de697/sao), sao package version 8.3.0. Pin the matching trytond and modules at the same revision. The plan is not a parity claim.

## Source map

Physical lines (including blanks/comments): **23 JavaScript modules, 30,728 lines**. Internal references below are major runtime dependencies, not import order; the original uses one global `Sao` object and has runtime cycles. Paths are relative to `sao/`. “BS” denotes Bootstrap CSS or plugins.

| Module | LOC | Main symbols and responsibilities | Main client dependencies; third parties | TS/Vue destination |
|---|---:|---|---|---|
| `src/sao.js` | 1,374 | Core date/time/decimal helpers, config, logging, i18n, login shell, URL dispatch, menu/favorites/global search | Session/RPC, common, Model/Screen, Tabs, Actions/Wizard, Window, Bus/notifications/plugins; jQuery, BS, Moment, gettext.js, Mousetrap | `core/values`, `app/`, router, shell, i18n |
| `src/rpc.js` | 317 | `Sao.rpc`, recursive wire codecs, context, cache/processing, retry and error handling | core values, Session, common dialogs, i18n; jQuery Ajax/Deferred | `protocol/{codec,transport,errors}` |
| `src/pyson.js` | 989 | `Sao.PYSON` AST, encode/decode/evaluate, no-eval and display | core values, common comparison; jQuery, Moment | `domain/pyson/` |
| `src/session.js` | 659 | Session/Login/DB/Authentication, context/TTL cache, credentials/services and renewal | RPC, common, Bus, core logout/dialog/i18n; jQuery, BS, browser storage/popups | `auth/`, session store and login components |
| `src/common.js` | 4,555 | DomainParser/Inversion, EvalEnvironment, idempotent formatting/time helpers, metadata caches, icons, dialogs, completion, focus/layout, files and rich text | core values/config, PYSON, RPC/Session/Model, Tabs; jQuery, BS, Moment, gettext | `domain/{search,format}`, `services/metadata`, UI primitives and browser adapters |
| `src/model.js` | 3,018 | Model/Group/Record and `Sao.field.*`; load, defaults/on-change, validation, contexts and changesets, CRUD | RPC/Session, domains/PYSON, core values; jQuery Deferred | `data/{model,group,record,fields}` |
| `src/screen.js` | 2,431 | Screen and ScreenContainer; result navigation, filters, active selection, view lifecycle and switching, state, button execution | Model/Group, View, common/PYSON, Session/RPC, Tabs/Actions, menu; jQuery, BS, Moment, Mousetrap | `screens/controller` and Vue search/view host |
| `src/view.js` | 177 | View base, XMLViewParser, view-mode and id-path dispatch | form/tree/graph/calendar/list-form, core i18n; jQuery XML | `views/schema`, parser and renderer registry |
| `src/view/form.js` | 6,108 | Form parser/container/state, layouts and widget registry, translations, rich/media/relational widgets | View, Screen/Model fields, common, Window/Action/Tab, Session/RPC, PYSON, sanitizer; jQuery, BS, Moment, Mousetrap | `views/form/`, shared field components |
| `src/view/tree.js` | 3,554 | Tree parser, rows/editors/columns, affixes/symbols/buttons, hierarchy, selection and reorder | View/form widgets, Screen/Model, common, PYSON, Session/Tab; jQuery, BS, SortableJS | `views/tree/`, reuse field editors |
| `src/view/graph.js` | 375 | Graph parser and Chart; vertical/horizontal bar, line, pie and point action | View/records, common, Session/PYSON, Action; jQuery, Moment, Billboard.js/D3 | `views/graph/`, chart adapter |
| `src/view/calendar.js` | 404 | Calendar parser, period/domain, events, editing from date/drag and display options | View/fields/Screen, common, core date/i18n; jQuery, Moment, FullCalendar v3 | `views/calendar/`, calendar adapter |
| `src/view/list_form.js` | 207 | ListForm/ListGroupViewForm; repeated record forms, selection/navigation | View/Form, common, Screen via view interface; jQuery | `views/list-form/` |
| `src/tab.js` | 1,838 | Tab, Tab.Form/Board/Wizard, lifecycle/ordering, record toolbar and contextual commands | Screen/Board/View, Window, Action/Wizard, Model, Chat, Plugins, shell URLs/common; jQuery, BS, Papa Parse; SortableJS at the HTML shell | `workspace/`, tab store and toolbars |
| `src/action.js` | 229 | Action lookup/keywords and window, wizard, report, URL dispatch; report execution/download/email | Session/RPC, PYSON/common, Tab/Wizard; jQuery | `actions/`, typed dispatch ports |
| `src/window.js` | 2,959 | Window.Form/InfoBar/Search, resources/logs, preferences/revision, CSV, email and scanner | Screen, common, core dialogs, Session/RPC, sanitizer; jQuery, BS, Papa Parse, SortableJS | `dialogs/`, `features/{csv,email,scanner,resources}` |
| `src/wizard.js` | 427 | Wizard lifecycle and Form/Dialog hosts, transitions, end actions/reload | Screen, Tab/Window, Action, Session/RPC, common/shell; jQuery, BS | `wizards/` workflow and hosts |
| `src/board.js` | 234 | BoardXMLViewParser, Board and Board.Action; action panes with linked domains | View/Form, Screen/Model, Action/Window, Session/PYSON/common; jQuery | `views/board/` |
| `src/bus.js` | 128 | Bus polling, channel callbacks, cursor/backoff, browser notifications | Session/config, common, browser Notifications; jQuery Ajax | `services/bus` |
| `src/chat.js` | 376 | Chat modal, messages, followers, subscriptions/email subscriptions | Session/RPC, Bus, common/i18n; jQuery, BS | `features/chat/` |
| `src/notification.js` | 232 | NotificationMenu, count, list/open/mark read, desktop/system notifications | Model/Session, common, Tab/Action, shell preferences/help/logout; jQuery, BS, browser Notifications | `features/notifications/` |
| `src/plugins.js` | 29 | Registers permission-gated Translate View | Tab, common model access, core registry/i18n | `extensions/` registry and translation command |
| `src/html_sanitizer.js` | 108 | HtmlSanitizer; filters rich markup in a sandboxed iframe | browser DOM, Logger; no external library | `security/html`, Vitest browser fixtures |

### Build, themes and localization

- `index.html` loads global vendor scripts, bundled JS/CSS, vendor locale packs, a startup script and optional `custom.js`/`custom.css`. Sao catalogs are loaded by `Sao.i18n.setlang`. `package.json` is the dependency and script source of truth. No c3, Luxon, Karma or existing Vue runtime at this pin.
- `Gruntfile.js`: ordered concat to `dist/tryton-sao.js`; LESS compilation to `dist/tryton-sao.css`; PO-to-JSON with po2json; watch, xgettext and msgmerge tasks. `src/sao.less` uses Bootstrap 3 + RTL, `sao-variables.less`, `theme.less`, `input-icon.less`, optional `custom.less`. Inventory DOM/class hooks before replacing jQuery Bootstrap widgets. Carry forward images, sounds, responsive layout, RTL, focus states and theme overrides.
- `locale/`: 24 PO catalogs plus `messages.pot`. Retain message IDs, placeholders, plurals, fallback and extraction/merge workflow. Build catalogs from PO; keep server language/date/number preferences, Moment/locale semantics, document language/direction and per-language assets. Do not translate server strings a second time.

## Feature parity checklist

Each row owns a scenario family, not just a screen-render check. Expand into stable IDs by widget, operation, and positive/negative state.

| ID | User-visible contract to match |
|---|---|
| AUTH | Database selection/deep links, password reset and server-requested challenge flow, auth-service popup and callback, session/device restore and renewal, expired session/logout, preferences and access-filtered menus. |
| NAV | Main menu tree, favorites, global search, record/action/wizard/report/URL links, browser history/title, tabs open/switch/reorder/close, dirty-close confirmation, shortcuts, responsive navigation. |
| SEARCH | Search text grammar, completion, typed/range filters and display, search tabs, saved filters/bookmarks, counts/pagination, context, active/inactive records, domain and permission filtering. |
| REC | Create/read/edit/duplicate/delete/archive/restore; reload/discard; defaults and onchange, context and PYSON-driven states, validation/messages, readonly/required/access states, concurrency/warnings/errors and timestamp-safe changes. |
| FORM | XML layout: labels, separators, nested groups, notebook/pages, expanders, buttons, links/images, field translation, dynamic state and keyboard/focus. Cover exact registry: binary, boolean, callto, char, color, date, datetime, dict, document, email, float, html, image, integer, many2many, many2one, multiselection, numeric, one2many, one2one, password, progressbar, pyson, reference, richtext, selection, sip, text, time, timedelta, timestamp, url. |
| REL | Related-record completion/find/new/open, selection and context/domain, nested editing and navigation, add/remove/unlink/delete with correct payloads, reference model selection and dict-key schema/editing. |
| MEDIA | Binary upload/download/clear; image preview, document and HTML rendering, rich-text toolbar/normalization and sanitization, external link handling, keyboard-style code scanner input, focus, repeat and sound feedback. |
| TREE | Column formatting (all registered types, including links, relational values, binary/image and progress), affixes/symbols/buttons; hierarchy/expansion, selection and keyboard navigation, sort, sums, on-demand loading, widths/optional columns, state restore, drag sequence, and every entry in `EditableTree.WIDGETS` including create/validate/save. |
| VIEWS | List-form repeated edit/selection; all four graph types and data-point action; calendar period switching, localization, creation/open, drag/resize; boards with action panes and selected-record cross-filter updates; per-view selection and state on switching. |
| ACT | Server actions/keywords, toolbar variants, button states, report download/print/email paths, URL links, wizard modal/tab transitions including cancel/end/follow-up actions and reload. |
| TOOLS | Search/form modal, attachments/link/data, notes/unread state, log, revisions, user preferences, model-side CSV import/export (fields, templates, encoding/separator/options, errors), email recipients/body/reports/attachments, scanner, Translate View and custom extensions. |
| MSG | Polling/reconnect/unsupported-server behavior, no updates from old session; chat messages/followers/subscriptions; notification list/count/read/click-through and desktop permission/display. |
| UX | All catalog builds, plurals, fallbacks, language/date/number/time/duration, RTL/LTR, layout/contrast/focus and shortcuts, responsive viewports, icons/sounds, deployment under database path and custom hooks. |

## Target architecture and contracts

- **Baseline shell:** Vue 3 SFCs with strict TS, Vite, Vue Router with a legacy URL codec (preserve incoming/shared links), Pinia for cross-screen session/workspace/notification state only. Keep records, PYSON, domains, wire codecs and action data framework-free; components subscribe to scoped controllers. Typed SFC component registries render validated, discriminated XML descriptors with native DOMParser; never evaluate server XML as Vue templates. Preserve field defaults, attributes, view ordering and handling of unknown elements as observed.
- **Protocol:** same origin and database-relative JSON-RPC; preserve method/envelope, browser session cookies and `session/login` / `session/logout` endpoints, argument order and final merged context, tagged date/datetime/time/timedelta/bytes/Decimal conversion (recursive), no added precision loss, cache header/TTL behavior, concurrency token and 401/auth renewal, transient errors and server warning confirmation. Separate request/response fixtures from UI callbacks. Verify actual calls against matching trytond; no server changes required. Bus is separate POST long polling, channel/cursor handling and backoff, not a WebSocket. Prevent stale results after session switches.
- **Break existing cycles at interfaces:** screen emits open/action requests through injected command handlers; view components consume a narrow screen/record API; renderer registry and modal/route/action wiring live in the composition root. Merge incomplete surfaces through fixtures and route/registry flags, not dead menu entries or visible stub widgets. No runtime coexistence requirement for the released app.
- **Libraries:** keep comparable, licensable adapters where practical (Papa Parse, Billboard/D3, SortableJS); spike jQuery-free FullCalendar and chart integration before committing to upgrades. Extract legacy Moment semantics behind a typed facade before considering a replacement. Replace jQuery/Bootstrap JS behavior with Vue and explicit focus management; stage CSS/theme migration separately. Browser-based sanitization tests are a release gate; audit all rich HTML, URL, HTML import/exports and uploaded document sinks.

## Tests: inventory and evidence required

`tests/index.html` loads jQuery, Bootstrap, Moment, gettext.js, QUnit and the built client. `tests/sao.js` contains **74 QUnit.test cases** (490 static assertion call sites, not runtime assertion count; cases can loop). No standalone model/field, async RPC/session integration, browser workflow or server-backed tests in this directory. Do not count newly written model tests as QUnit ports.

| Original cases | Count | What to port 1:1 |
|---|---:|---|
| JSON | 1 | Round-trip array, object, datetime, date, decimal and null; add time/duration/bytes and nested tagged values as new coverage |
| PYSON | 27 | Encoder/decoder, Eval/default/dot paths, Not/Bool/And/Or/Equal/Greater/Less/If/Get/In, date/datetime/start offsets and TimeDelta, Len, composition, no-eval, evaluation and stringification |
| DomainParser | 15 | Lexer/parser grouping, operators, quoting/escaping, target splitting, value conversion and formatting, round-trippable strings, diacritics and completion |
| DomainInversion | 22 | Simple/unconstrained/complex branches, parse, simplify/dedup/merge/concat, unique values, evaluation, localization/reference models, sorting/canonicalization |
| timedelta | 4 | Format/parse with regular and time-only unit converters |
| humanize | 1 | Display magnitude and units |
| Date.toString / DateTime.toString / Time.toString | 3 | String representations without locale-dependent surprises |
| HTML Sanitization | 1 | Original DOM fixture transformations unchanged |

1. **Freeze the oracle.** From archived `sao/` run `npm install`, `npx grunt` for runnable JS/CSS/catalogs, and `npm test` (`npx grunt test -v`: concat, LESS, qunit_junit and QUnit via headless Puppeteer, UTC). `npm run check` is separate ESLint. This pin built successfully on Node 24.22.3 / npm 10.8.3; the browser run reported 74 completed, 0 failed/skipped/todo. The generated JUnit file was empty (no child suites), so collect QUnit run results directly via a harness/reporter and validate the case count; do not gate on that empty XML. Save the archive revision, lock/resolved dependencies, runtime/browser versions, stdout and a populated report.
2. **Port all 74 by original test name and source line.** Maintain a checked manifest linking each upstream test to a Vitest ID; preserve assertions, fixtures and expected values, with UTC and deterministic time/locale. Use Vitest browser mode for DOM-dependent sanitizer coverage; add non-UTC/DST checks separately. CI compares manifest coverage/execution, rejects missing/skipped tests, and runs strict typecheck, lint and production build. Add model/field, transport/session, XML registry, component, accessibility and protocol round-trip suites as new tests; do not substitute them for legacy cases.
3. **Compare users' outcomes.** Use Playwright projects pointing to original Sao and the Vue build with identical seed, matching trytond, and isolated restores of the same demo DB snapshot for mutating runs. Seed users/roles, localized translations, related records, server warnings, custom XML covering registry branches, reports, calendar data, and workflows not present in demo data. Use a controlled auth provider, bus and mail sink; never use customer data or live recipients. Give both browser clients the same scenario inputs with page adapters and assert the same visible outcome, URL, relevant canonicalized RPC payloads, and persisted state. Use direct assertions against expected outcomes too, so matching bugs do not pass. Mask only nondeterministic IDs/time/tokens; no secrets in traces. Store reference and candidate evidence for screenshots, keyboard/focus, RTL and responsive checks; visual diffs require review, not blanket thresholds. Run Chromium parity per merge for landed slices; full matrix in Chromium plus agreed Firefox/WebKit release coverage, with permission/browser-dependent cases exercised explicitly.
4. **Define green before claiming completion.** Release requires executed/passed 74 legacy + corresponding 74 ports, all added suites, all checklist IDs with scenario evidence, no outstanding parity exception, no skipped/flaky/retry-only pass, and a green production build/deployment smoke. Archive both upstream and candidate reports, parity matrix, traces/screenshots and seed manifest at the release revision. During incremental work use a separate pending matrix and enforce the landed subset; the pending list must be empty to release. If default moves, pin or rebaseline deliberately, diffing modules/features/tests and rerunning both sides.

## 43 independently mergeable PRs

PR numbers are topologically ordered; **requires** lists direct prerequisites, not every earlier number. Each PR merges in a green state without needing future work: pure contracts and tests, harness-only paths, or gated complete slices. The right column is incremental acceptance, in addition to CI above. PR 43 is the only removal of incomplete-feature gating.

| PR | Deliverable and Sao scope | Requires | Acceptance proof |
|---:|---|---|---|
| 01 | Bootstrap Vite/Vue/strict TS, lockfile and CI (`package.json`, `index.html`, Grunt build replacement); carry notices | — | Lint, typecheck, build, Vitest & Vue smoke in CI |
| 02 | Reproducible pinned original and differential test rigs (`tests/`, Grunt, trytond fixtures) | 01 | CI artifact contains upstream 74-case report; clean seeded DB can restore; manifest checks known IDs |
| 03 | Core value types, formatting, deterministic clocks (`sao/common`) | 02 | temporal/duration/humanize cases, TZ/decimal fixtures |
| 04 | PYSON AST, serialization, evaluation, display (`pyson`) | 02,03 | 27 legacy cases mapped and green |
| 05 | Domain algebra, inversion and evaluation (`common`) | 02,04 | 22 inversion cases and reference fixtures |
| 06 | DomainLexer/Parser, formatting and completion (`common`) | 05 | 15 parser cases incl. localization/references |
| 07 | JSON codecs and typed transport/error/cache ports (`rpc`) | 02,03 | JSON case; envelope/context/cache/error fixtures + trytond handshake |
| 08 | Session repository, database/auth discovery, challenge/popups/restore/renew/logout (`session/rpc/sao`) | 07 | login/renew/logout requests; browser tests incl. denied auth and stale session |
| 09 | Locales, theme, RTL, icons/sounds and shell primitives (`sao/common`, LESS/PO/HTML) | 01 | all 24 catalogs compile; placeholder/plural, bidi/keyboard and responsive fixtures |
| 10 | Model/Group/Record load/cache/ownership/context (`model/common`) | 05,08 | typed read/search and grouping contracts, record cache fixture |
| 11 | Scalar field adapters: conversion/state/validation (`model`) | 10 | null/empty/precision/date cases; context/readonly/required |
| 12 | Related/reference/collections and dict/binary data (`model`) | 11 | diff/link/unlink/ordering and byte fixtures |
| 13 | Record mutations, defaults/on-change, validation/rollback (`model/rpc`) | 12 | CRUD/change payload & persisted state; concurrency and failure cases |
| 14 | Search controller, filters/search tabs/bookmarks (`screen/common`) | 06,10,09 | search request + widget interactions, count/page, completion |
| 15 | XML schemas, parser/registries and common view host (`view/screen`) | 10 | XML fixtures per view type and handling of unexpected attributes/nodes |
| 16 | Screen controller with view lifecycle/toolbar command ports (`screen`) | 13,14,15 | switching/reload/dirty selection and navigation, screen-state fixture |
| 17 | Form layout/state, groups/notebooks, labels/buttons/links (`view/form`) | 16,09 | XML/record conditional states, read-only and keyboard/focus |
| 18 | Text/bool/choice, number and date/time form editors (`view/form`) | 17 | component tests for scalar registry incl. aliases, formatting and commit |
| 19 | Editors for translations, dict, PYSON, progress (`view/form`) | 18 | translated edit, schema-driven dict and PYSON validation |
| 20 | Base record search/form dialogs (`window.Form/Search/InfoBar`, `common`) | 16,18 | modal choice, save/discard, back focus and errors via harness |
| 21 | To-one/reference editors and completion (`view/form/common`) | 20 | lookup/create/open, domains, access and keyboard |
| 22 | Binary/image/document/link widgets and file utilities (`view/form/common`) | 18 | upload/download/clear, preview and scheme checks |
| 23 | Rich text and HTML sanitizer (`html_sanitizer/view/form/common`) | 02,18 | unchanged sanitizer fixtures in browser; edit/paste/render coverage |
| 24 | Tree core and hierarchy/selection, common column registry (`view/tree`) | 16,18 | row paths, selection/expand/sort, affixes/button/summary fixtures |
| 25 | Tree special columns, editable rows and sequence/state (`view/tree`) | 21,22,24 | all column/editor keys, keyboard edits, optional/width state, reorder payload |
| 26 | To-many editors and nested views (`view/form/window`) | 20,25 | inline/chooser CRUD, cascaded state and link/unlink payloads |
| 27 | List-form rendering/selection (`view/list_form`) | 17,25 | selection and edit persist on switching list-form |
| 28 | Workspace tabs, toolbar and route codec (`tab/sao`) | 16,20,24 | tab history/deep links, unsaved close, ordering and shortcuts |
| 29 | Action/keyword dispatcher, report generation/download and URL actions (`action/tab`) | 28 | decoded payloads, report/file and route fixtures; wizard/email injected |
| 30 | Wizard transitions and hosts (`wizard/tab/window`) | 20,29 | tab/dialog transitions, cancellation, end-action/reload |
| 31 | Graph data pipeline, charts and click actions (`view/graph`) | 29 | all four chart types/supported actions on pinned dataset |
| 32 | Calendar integration (`view/calendar`) | 16,18 | compare locale, range query, open/new/move/resize and writes |
| 33 | Board parsing and linked action screens (`board/tab`) | 17,29 | pane loading and context/domain/selection propagation |
| 34 | Authenticated shell/menu, favorites/global search, help and user menu (`sao/common`) | 08,09,29 | AUTH/NAV main journeys and access filtering, shared URLs |
| 35 | Record resources, notes/logs/revisions, preferences (`window/tab`) | 20,34 | attach/download/open, note/read, revision/query and preference reload |
| 36 | CSV import/export incl. templates/reorder and types (`window/tab`) | 28 | dialect/encoding, invalid input, round-trip file and DB comparisons |
| 37 | Email/report composition and barcode scanner (`window/action/tab`) | 22,23,29 | mail-sink verifies recipients/body/attachments; scanner input, loop and sound |
| 38 | Bus service and native notification adapter (`bus/common`) | 08 | cursor/channel, timeout/backoff, unsupported/session switch fixtures |
| 39 | Record chat and follower subscriptions (`chat/tab`) | 28,38 | message/read/follower changes and email subscriptions |
| 40 | Notification menu/preferences integration (`notification/sao`) | 34,38 | list/count/open/mark read and browser permission behavior |
| 41 | Plugin registry, Translate View and customization compatibility (`plugins/sao/tab`, index hooks) | 28,34 | authorized/denied translation, sample custom script/style contract |
| 42 | Deployment and parity closure: artifacts, asset/subpath/browser smoke, matrix checks | 02,19,26,27,30,31,32,33,35,36,37,39,40,41 | all scenario IDs verified on full matrix; all suites executed, passing and non-skipped |
| 43 | Release/cutover: enable completed surfaces, publish reproducible distribution and rollback instructions | 42 | production smoke against pinned backend; same gates rerun with release flags |

Parallel work: 02 and 09 after scaffold; 04–06 domain vs. 07–08 auth/transport after core values; 14 and 15 alongside mutation work; 19/22/23 and 20→21 after scalar form; after workspace/dispatch, the specialized views, tools, bus/chat/notifications and extension track can proceed on different branches. Numbering is not a merge queue.

## Risks and open decisions

- **Reference drift and environment:** default moves; choose one pinned snapshot per release target. Verify which trytond modules and settings are needed for chat, bus, calendar, reports and external auth. Record supported browser/device matrix, including keyboard-style scanners and desktop notification permissions. Archive Playwright and legacy browser builds for reproducibility.
- **XML and async semantics:** large dynamic server surface, arbitrary module/custom views, lazy record loading, selection persistence and nested onchange/races are the dominant parity risk. Capture source XML/RPC traces, catalog attribute/default handlers and replay with multiple modules, not one demo form. Preserve current access control semantics; actual authorization remains server-side.
- **Date, number and locale:** naive vs. UTC datetime, DST, negative durations, Decimal, locale search parsing and RTL can silently diverge. Wire/data fixtures should compare exact encoded payload and resulting server state.
- **Third-party and legacy integrations:** decide CSS compatibility and supported subset of `custom.js`/`custom.css` after inventorying existing hooks; don't quietly remove observable behaviors. Select jQuery-free graph/calendar, modal/select and drag implementations based on compatibility/accessibility tests and license review, not appearance alone.
- **Licensing:** upstream package declares GPL-3.0+; treat the source-derived rewrite as GPL-3.0-or-later, retain LICENSE/COPYRIGHT and source notices (including the separate permissive notice in `html_sanitizer.js`), verify asset-specific terms (including `images/LICENSE`) and compatible dependencies before distributing.
- **Limits of this map:** source inventory and test harness inspected at the pin; no rewrite, matching-server parity run, deployment, or visual verification yet. Environment-dependent features need fixtures and browser evidence before anyone reports parity.
