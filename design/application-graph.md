# Design the UI and data together. Generate an application from both.

**Earlier proposal · 31 December 2026**

Use the [application roadmap](../APPLICATION_PLAN.md#application-graph-ai-editing-and-mcp)
for implementation order. This document preserves the initial research and portability
criteria. The [workflow review](graph-and-workflows.md) explains why local execution
and testing come before generators.

**Decision requested** — Make a portable application graph the handoff between Reactor and
external tools. Ship the first useful feature inside the editor first. A designer selecting a
field can see every screen that reads it, what can change it, which rules apply, and what
would break if its type changed. The same information drives generation.

**The release test** — A designer builds a customer directory once. Two independent tools
turn the same package into working applications. A developer changes the design, regenerates,
and ships the update without reimplementing a rule or losing custom code.

This proposal extends the [application roadmap](../APPLICATION_PLAN.md#architecture).
The feature names, targets, gates and pilot thresholds below are proposals. Existing behavior
is identified separately.

## Panel review

| Perspective | What would make the product valuable | What would make us stop |
| --- | --- | --- |
| Product | A designer and developer can take a real change from a field definition to a working app twice. | The second change takes as much manual work as the first export. |
| Design | Bind a real component to a field, see representative records, and move between Data, Canvas and Flow without losing the selection. | Designers have to maintain a separate wiring diagram or learn the export format. |
| Architecture | One versioned description of the app works for a client-rendered UI and a server-rendered UI. | The second tool has to import the editor, reverse-engineer SVG, or translate React concepts. |
| Release engineering | Every generated operation is traceable, testable and safe to regenerate. The operator can recover the last working release. | A supported target silently drops validation, overwrites owned files, or ships sample records as live data. |

**Resolution** — Start with a small, complete application. Prove a second language early.
Keep the second implementation small until a team needs it in production. Generalize the
generator interface only after both implementations exist.

### What to take from the five requests

| Request | Decision | Earliest useful delivery |
| --- | --- | --- |
| [Layout stress tests](https://news.ycombinator.com/item?id=48851169) | **Build into application checks.** Bound data gives Reactor realistic test inputs. | Show the failing record, viewport, component and property. Reuse the same cases against generated output. |
| [Git-friendly design files](https://news.ycombinator.com/item?id=42418653) | **Ship reviewable output first.** Defer two-way source editing. | Commit deterministic graph files and an impact report. A label change must be distinguishable from a field removal. |
| [Design versus implementation](https://www.reddit.com/r/FigmaDesign/comments/1xapi9o/can_i_compare_a_live_ui_with_a_figma_design/) | **Start with the apps we generate.** | Compare the same named scenario in Prototype and generated builds. Defer matching arbitrary third-party sites. |
| [Offline ownership](https://www.reddit.com/r/FigmaDesign/comments/1ftdlwo/) | **Make generation independent of Reactor hosting.** | Export locally and build with a provisioned toolchain disconnected from Reactor. Editable project backups and a fully offline installer are separate work. |
| [Multiplayer prototypes](https://www.reddit.com/r/FigmaDesign/comments/18cckao/) | **Defer live sessions.** | First run two isolated users against the same test service. Add hosted demo rooms only if teams need to rehearse coordinated actions. |

These are qualitative requests. The priority reflects how directly each helps teams deliver
an application. Validate demand with a pilot before funding more platforms or hosting.

## The first application

Use the [existing customer list and detail fixture](../tests/support/dataList.ts) as the
starting point. Include Ada and Grace, a required name, a company reference and an active
flag. An active customer must have a company. Show company names through the reference.
Only the customer is editable. Company records are read-only.

| Place | What the designer does | What Reactor guarantees |
| --- | --- | --- |
| Data | Define Customer and Company. Choose **Show uses** on Company name. | Find the indirect reference in a customer row and jump to that exact component property. |
| Canvas | Bind a row to Customers. Bind its title to Name and subtitle to Company → Name. | Show real examples, an empty list and a long name without duplicating the row design. |
| Inspector | Bind the detail form to the selected customer. Choose editable fields, Save and Cancel. | Separate displayed values from unsaved input. A text label never grants write access. |
| Flow | Open the selected customer. On successful Save return to the list. On failure keep the draft. | Show exactly which record travels, what is written and which outcome follows. |
| Prototype | Try the scenarios below. Select a failure to inspect the field, rule or control. | Each run starts from known examples and has no effect on the authored records. |
| Generate | Choose a target, review blockers and changed files, then export. | Include a runnable project, build instructions, tests and a map from output back to the design. |

The second iteration is part of the demo. Rename the displayed **Name** field to **Full name**,
move a button and change a validation message. Review the diff, regenerate, and prove that
the record identity, API key and a developer-written extension survive.

### Scenarios that define the promise

| Case | Expected observation |
| --- | --- |
| Select Grace, then change viewport across the breakpoint | The detail screen still shows Grace. The draft and logical input identity survive. |
| Clear Name and save | The field gets an accessible error. No update is sent. |
| Keep Active on and clear Company | The entity rule blocks Save. Supplying an invalid company ID directly to the service also fails. |
| Edit Grace, then Cancel | Both list rows retain their original values. |
| Edit Grace and save successfully | One update targets Grace. The list shows the new value and Ada is unchanged. |
| Another user updates Grace first | The stale write fails. The draft remains available for comparison and reload. |
| Load an empty list, lose connectivity, then retry | Empty, failed and loading states are distinct. A late response cannot replace newer results. |
| Rename a field, then remove it in a copy | Rename preserves bindings. Removal names affected controls and blocks generation until repaired. |

## The contract

Reactor already has most of the source material. Its [typed data](../src/app/dataTypes.ts),
[component roles](../src/app/componentRoles.ts), [actions](../src/app/screenInteractions.ts)
and [conditions](../src/shared/conditions.ts) carry intent. The
[Flow machine](../src/app/flowMachine.ts) summarizes some actions as text. The
[preview projection](../src/preview/project.ts) resolves bindings into artwork. Neither
contains enough information to generate the app faithfully.

```text
Canvas  ·  Data  ·  Inspector  ·  Flow  ·  accepted AI edits
                         │
              Existing typed document
                         │ committed revision
               Pure graph reader ────────────── Show uses / impact
                         │
             Validate and select app scope ──── Issues / source locations
                         │
             Versioned application package
                  ┌──────┴──────┐
           React + TypeScript   Go + HTML templates
                  └──────┬──────┘
                Shared scenario tests ←────── Prototype reference
```

### Where information belongs

| Boundary | Contents | Change policy |
| --- | --- | --- |
| Authored document | Existing typed tables and explicit new intent such as form bindings, commands and allowed outcomes | Edit through guarded actions. Preserve undo, sync, copy, migration and concurrent deletion behavior. |
| Derived graph | Typed references, ownership, effective behavior, reverse uses and diagnostics | Rebuild from a committed revision. Never independently saved or edited. |
| Application package | Selected screens and their dependencies, schema, layout rules, bindings, actions, assets and required capabilities | Immutable build input. Independent version from the editor schema and preview protocol. |
| Deployment | Approved service endpoints, identity integration, secrets and environment configuration | Supplied by the operator outside the package. |
| Running app | User identity, selected record, drafts, requests and business data | Session state and application storage stay separate from the design document. |

**Scope and identity.** Begin at an explicitly confirmed [start screen](../src/app/screens.ts).
Follow navigation, all supported responsive layouts, control trees, variants, tokens, assets,
queries, bindings, validation and action dependencies. Show excluded screens and unused
entities before export. A placed screen view never creates another route. Keep stable IDs
through renames. Preserve instance paths for repeated and nested controls. Define public
field keys and route names once and check collisions. Never derive them again from labels.

**One design, many views.** Give Data a **Used by** list and Inspector a **Go to field**
link. Extend Flow with read, write and outcome details for the selected action. Resolve
inherited actions and explicit overrides exactly as the editor does. The graph reader
must answer forward and reverse questions from the same references. Diagram positions,
hover, selection, zoom, local mode simulation and collaboration metadata never enter a build.

**What travels.** Keep authored layout constraints, order, thresholds, token bindings,
semantic roles, accessible names, typed property links and actions. Resolve positions relative
to their owning layout. Preserve a list as a template with a record key. Treat sample data as
an explicit test-only input. Retain the six existing field types and the current one-hop
[reference limit](../src/app/dataLists.ts). Model unavailable features as target diagnostics.

For example, the following proposed binding keeps the row context and both field IDs.
An independent tool can tell that the subtitle reads a company through a customer.

```json
{
  "target": { "controlId": "customerRow", "propertyId": "subtitle" },
  "source": {
    "scope": "row",
    "entityId": "customer",
    "fieldPath": ["customerCompany", "companyName"]
  },
  "access": "read"
}
```

**Behavior.** A list selection passes a typed record key. A form initializes a private draft,
validates fields before entity rules and submits only explicitly writable fields. Cancel
discards the draft. Save declares success, invalid, forbidden, conflict and unavailable
outcomes. Navigation is an allowed success effect. A prototype state change or a local
record edit never implicitly becomes a network write. Begin with bounded actions and named
outcomes. Leave loops, arbitrary scripts and general workflow programming outside v1.

**Portability.** Publish machine-readable structure using [JSON Schema 2020-12](https://json-schema.org/draft/2020-12)
and a short behavioral specification with input and expected-output examples. Pin the
semantics of absent versus null values, whitespace, calendar dates, references, ordering,
breakpoint boundaries and numeric addition. For example, the current evaluator uses
locale-sensitive case conversion for `contains`. Until a shared rule and fixtures exist,
block that operation on targets that cannot match it. Syntax validation alone cannot
establish that a generator behaves correctly.

## Tools and code ownership

The package should be usable from a terminal or CI without opening the editor. Start with
files and plain commands. Keep generation independent of model availability.

| Artifact | Consumer |
| --- | --- |
| `manifest.json` | Selects graph format, entry screen, required capabilities and content digests. |
| `app.json` and `assets/` | Carry stable, ordered definitions and referenced assets. Exclude credentials, sample rows and editor internals. |
| `scenarios/` | Optional, explicitly selected synthetic test inputs and expected observations. Never deployed with the production app. |
| `openapi.json` | Describes only the approved application operations once a real service is connected. |
| Build report and source map | Record tool versions, support decisions, changed files, diagnostics and the source IDs that produced each output. |

1. **Check** the package without executing it. Enforce size and depth limits, allowed asset
   types, unique identities, type compatibility, ownership and reference integrity. Permit
   navigation back to a previous page. Reject recursive component expansion. Give every
   blocking diagnostic a stable code, source path, affected target and suggested repair.
2. **Diff** against the last successful release. Distinguish visual changes, behavior
   changes and breaking API or data changes. Require an explicit migration for incompatible
   changes. A rename alone never drops and recreates a column.
3. **Generate** into a temporary directory. Pin tool and dependency versions, order records
   deterministically, preserve meaningful child order and keep timestamps out of artifacts.
   Escape values for their output context. Treat names as data, never as file paths or code.
4. **Verify and promote** only after build and tests pass. Compare the prior generation
   manifest to disk, stop on hand edits to generated files and show the diff. Replace only
   generator-owned files. Leave service adapters, custom controls and extensions in separate
   developer-owned modules. Test a failed build, rerun and rollback.

The first tool emits a readable React and TypeScript project. The independent proof emits
a Go web application using HTML templates and form posts. Both consume identical graph
bytes and run against the same test service. Each must implement the agreed behavior in its
own stack. Neither may embed the Reactor player, require editor modules, or depend on a
running Reactor server. Give the second tool only the package, specification and fixtures.
Any question that requires reading the first generator exposes a missing contract decision.

## Delivery order and release gates

Each row is a separately reviewable outcome. Test paths are proposed acceptance specs.
Keep new work behind opt-in controls until its gate passes.

| Stage | Owner and deliverable | Evidence required to advance |
| --- | --- | --- |
| **1 · Trace a field** | Editor team. Read the current document and show direct and indirect usage from Data and Inspector. | `tests/applicationGraph.test.ts` and `tests/browser/fieldUsage.spec.ts` cover inherited actions, one-hop references, label rename, undo, two-copy deletion and multiple views. No schema change. |
| **2 · Export a read-only app** | Tooling team. Export the directory, typed list and detail binding, default and alternate layout, plus a React generator. | `tests/applicationPackage.test.ts` and `tests/browser/generatedDirectory.spec.ts` verify clean builds, identical bytes on rerun, no sample rows in production output, and a correct selection after resize. |
| **3 · Prove independence** | A second implementer. Generate the same read-only app in Go from the published draft. | `tests/generatorConformance.test.ts` runs the same data and navigation scenarios on both. Missing capabilities fail before files change. Fix the contract before expanding it. |
| **4 · Design a real form** | Editor and runtime teams. Add draft bindings, explicit Save and Cancel, validation, outcome branches and session execution. Extend both tools. | `tests/formBindings.test.ts` and `tests/browser/generatedForms.spec.ts` prove valid, invalid, cancelled, conflicting and retried edits against a controlled service. Preserve existing shared snapshots. |
| **5 · Verify before release** | QA and tooling. Run the same scenarios across sizes, modes, empty data and long text. Add semantic diffs and safe regeneration. | `tests/browser/applicationChecks.spec.ts` and `tests/regeneration.test.ts` catch planted regressions, preserve custom code and prove recovery from failed generation. |
| **6 · Production pilot** | Application team and operator. Connect one approved service and ship one supported target. | `tests/server/applicationContract.test.ts` plus a staging drill prove authorization, persistence, retry safety, migration, rollback, restore and independent deployment. |

Stages 1–3 can proceed locally. Stage 4 is a focused part of R9. Stage 6 requires a pilot
team with a real service and the R8/R10 product decision. An existing customer API can
fulfill that contract. Building a hosted database, generated server and account system for
all customers is a separate investment.

### Production readiness

- **Correctness.** Run each supported scenario in Prototype and each generated app where
  their capabilities overlap. Compare visible values, validation messages, navigation,
  focus, selected IDs and service requests. Run persistence and authorization cases against
  the service. Capture screenshots at matched sizes with fixed fonts and synthetic data.
  Flag intentional visual changes for review. A screenshot cannot prove a write succeeded.
- **Accessibility.** Use native controls, keyboard navigation, visible focus, associated
  labels and announced errors. Extend the [existing context checks](../src/app/accessibilityCheck.ts)
  and perform manual keyboard and screen-reader testing against [WCAG 2.2 AA](https://www.w3.org/TR/WCAG22/).
  Check just below, at and above each supported breakpoint.
- **Data integrity.** Define list, get and update operations using [OpenAPI 3.1.1](https://spec.openapis.org/oas/v3.1.1.html).
  Validate the complete candidate record on the server. Enforce a write allowlist, record
  revision checks, transactional updates and idempotent retries. Test a timeout after commit
  and a conflicting update. No live write can fall back to sample data.
- **Access.** Separate app users from editor accounts. Define the pilot's reader and editor
  permissions per operation, record and field. Deny by default and authorize every request,
  including referenced company lookups. Test direct requests across users and tenants. Follow
  the [OWASP authorization guidance](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html).
- **Compatibility.** Keep document migrations, graph versions, public API versions and
  database changes distinct. Treat published contracts as compatibility commitments. Test
  old packages with new tools and reject unknown required behavior. Keep the current
  [preview protocol](../src/shared/previewProtocol.ts) and [offline download](../src/preview/standalonePackage.ts)
  working. Today record edits run only in the editor-connected player.
- **Operations.** Build from an immutable revision, drop stale results, retain the previous
  release and verify that it can read migrated data before switching traffic. Track release
  IDs, build failures, request latency and failed writes without logging field values.
  Assign an operator and rehearse rollback and backup restoration before real users enter data.
- **Performance.** Preserve the [existing budgets](../APPLICATION_PLAN.md#budgets), including
  410 KiB for the editor entry, 232 KiB per asset and 250 ms p95 preview refresh. Load graph
  inspection on demand. Keep generators out of the editor bundle. Measure generated app
  performance separately against the pilot's workload.

## First commitment

Approve **Stage 1** and recruit three designer–developer pairs with an existing list/detail
workflow. Observe them trace a field, change its label and diagnose a broken binding. Continue
to generation if at least two pairs can complete the tasks unaided and agree to bring a real
screen for the next trial. Revisit the interaction design if they cannot.

Before calling a target production-ready, require a team outside the generator authors to
build from a clean checkout, connect its own service, ship a second revision and roll it back
without editing generated files. Publish a support matrix by target and graph version.
An experimental second target proves portability only for the scenarios it passes.
