# Reactor as an application designer

**Panel proposal · Background for the [phased roadmap](../APPLICATION_PLAN.md#application-graph-ai-editing-and-mcp).**

Follow the roadmap for implementation order and acceptance tests. This review revisits
the early emphasis on code generation in [Application graph](application-graph.md).
The earlier research, portability goals and regeneration checks still apply. The first
release test changes. Can a team design a feature, run it, break it, explain the failure,
repair it and prove the repair inside Reactor? A second test covers publishing, running
and upgrading a real application. Both should work with zero generator plugins installed.

## What the panel would fund

This is a simulated design review. The customer activation example and its 48-hour
deadline are proposed test cases, open to replacement by a pilot team's actual process.

| Perspective | Disagreement | Decision |
| --- | --- | --- |
| Product | A complete directory is approachable, but a directory alone proves little about behavior. | Start with one editable customer. Add a request that another person can decide after the first person leaves. |
| Interaction design | A whole-app diagram helps with impact analysis and becomes unreadable during editing. | Open Flow on the selected control or entity. Show one transition and its dependencies. Expand upstream or downstream on demand. |
| State modeling | A workflow for every property would turn a simple binding into a program. | Use workflows for changes over time. Compute values such as “Can submit?” from current facts. Keep simple actions inline. |
| Data engineering | Internal tables and external APIs can look alike in a picker but have different guarantees. | Give the designer one typed binding experience. Make ownership, write capabilities, failure behavior and freshness visible. |
| Runtime and operations | An approval must survive a closed browser. A hover or form edit should never need a worker. | Distinguish local interaction, a server command and a durable process. Connect them through a request ID. |
| Developer tools | Early generators expose platform assumptions but multiply the cost of changing behavior. | Use neutral types and executable examples now. Prove portability with independent tools once Reactor can run the complete example. |

## Two views of the same application

**The application graph answers “What depends on this?”** A pure reader follows stable
references in the [typed document](../APPLICATION_PLAN.md#document-and-identity). Start
from a control, a field or a workflow. Return the owning records, the relationship, the
exact source property and any broken reference. Derive reverse uses from those same
references. A missing target must still be discoverable from its surviving uses.

**A workflow answers “What can happen next?”** Each named workflow has typed inputs,
states, events, guarded transitions, effects and outcomes. Its steps and references
participate in the application graph. A state table and Flow edit the same definition.
Moving a diagram node has no effect on execution. A run trace answers a third question,
“What actually happened this time?” It belongs to one execution of one revision.

For example, selecting **Customer → Company** should reveal all three paths below.

```text
Customer.companyId
  read by     Customer row → Company name
  required by Request activation → Validate → Missing company
  supplied to Directory.lookup(companyId) → Verified → Submit request

Manager review → Approve → Decide request → writes Customer.active
Customer.active → displayed by Customer detail and Customer row
```

Changing the field label preserves every path. Changing its type shows the incompatible
operation input, the affected rule and the tests that reach them. Selecting a finding
opens its authoring location. Editing there changes the document once and refreshes
every view. No second editable graph database is needed.

### AI authoring and MCP from the first release

Give a model the same application concepts a designer can edit. It can start in an
empty document, inspect an existing app, propose a change and check the result. A
designer can take over at any point. The next model reads the current graph, including
manual changes, without needing the conversation that created it.

Start with Reactor as an **MCP server** for an external coding assistant. Connect it to
one explicitly paired live editor and document. This resolves the [live versus saved
document choice](chat.md#protocols) in favor of the current selection, unsaved work and
existing review UI. Disconnecting ends access. Defer unattended editing.

| Proposed MCP tool | Smallest useful behavior |
| --- | --- |
| `inspect_app` | Return an overview or a selected graph slice, stable IDs, dependencies, supported edits and an opaque revision token. |
| `propose_changes` | Check typed operations against that revision. Return actionable diagnostics or a proposal ID and a summary of affected controls, data and behavior. Show the proposal in Reactor. |
| `proposal_status` | Report pending, applied, dismissed or stale. On acceptance return the new IDs so the model can inspect what actually changed. |

Use the [existing operation checker and executor](../src/app/actions/operations.ts)
for both built-in AI and MCP. Extend the shared vocabulary as each feature lands.
Recheck permissions and revision on acceptance. Reject a stale proposal and let the
model inspect again. Apply the accepted batch once, with attribution and one Undo.
Keep credentials and live records out of context. Expose schemas by default and
synthetic fixtures only with permission. No raw document replacement, production
commands or model-controlled approval. Follow the MCP guidance on
[tool review](https://modelcontextprotocol.io/specification/latest/server/tools) and
[authorization](https://modelcontextprotocol.io/specification/latest/basic/authorization).

**First acceptance test.** Start with a blank canvas and a two-line row component.
Ask an external assistant to create Customer with Name and Company text fields and
bind Name to the row title in a list. Accept. Move the list manually. In a fresh
conversation, ask the assistant to show Company on the second line.
It must reuse the existing binding and preserve the designer's position. Undo only
the second AI edit. Repeat with a concurrent edit before acceptance and verify the
old proposal cannot overwrite it.

Run this test alongside Gate 1. At Gate 2, add the same create-and-revise test for
Save, success and error actions. At Gate 3, expose a sandboxed scenario runner so
the model can reproduce and repair a failure. Connecting Reactor as an MCP client
to other tools is a separate decision. Published apps call declared operations
without requiring a model or an MCP session.

### The first experience

1. **Data.** Extend the [Ada and Grace fixture](../tests/support/dataList.ts). Define
   Customer, its Company reference and the rule that active customers require a company.
   Bind the detail screen to the selected row. Save, Cancel and errors work on a draft.
2. **Inspector.** Choose **On activate → Request activation**. The editor offers inputs
   from the selected customer and flags missing values. A single navigation stays a
   single action. Expand it into a named workflow when it needs branching or reuse.
3. **Flow.** Show the caller, a decision, its named outcomes and the fields each branch
   reads or changes. Distinguish a local action, a server command and a wait. Selecting
   a step highlights the affected control and data. A read-only field has no write option.
4. **Play.** Switch between requester and manager against one isolated scenario. Force a
   lookup timeout, retry, advance the clock or issue a second decision. Inspect the event,
   guard result, operation, changed field IDs and resulting UI at each step.
5. **Repair.** Save a sanitized failing scenario with expected results. Jump to the
   offending rule, fix it, rerun from the same fixture and review the changed outcomes.
   Run affected cases on edit and the full suite before release.

## Give each kind of state one owner

| State | Owner and lifetime | Example |
| --- | --- | --- |
| Derived display | Pure binding, recomputed | Submit enabled when a company is selected and no request is pending |
| View and draft | Player session, scoped to control or record | Focus, selected customer ID, unsaved edits, lookup in progress |
| Business facts | Authoritative source, shared across sessions | Customer.active and ActivationRequest.status |
| Process progress | One run, pinned to a workflow revision | Waiting for a decision, next deadline, delivery attempts |
| Design examples | Shared design document, copied into isolated test runs | Grace, Ada, simulated directory responses |

Keep the first workflow vocabulary small. An event selects a transition in the current
state. Evaluate typed [conditions](../src/shared/conditions.ts) against a snapshot, in
explicit priority order, with a visible fallback. Apply local changes as one step.
An effect returns a typed result event. Check input types, reachable states, missing
outcomes and illegal writes before Play. Reject automatic cycles initially. Bound steps
per event and time per operation. Allow a retry through a new user event. No arbitrary
scripts, implicit effects on render, or business decisions based on diagram position.

### One request, three execution boundaries

**Local interaction.** Select Grace, edit and save her company, then request activation.
Reject missing input locally. Show checking, unavailable, denied and unverified outcomes
separately. Tag responses by selection and attempt. A late response for Grace cannot
change Ada's screen. Keep the draft on failure. Closing a screen cancels its pending
display work. A submitted business request has its own lifecycle.

**Server command.** The server checks authorization, customer revision and company
eligibility through a trusted lookup. Treat a preview or client lookup as advisory.
Create one pending request per customer, with the verified company, customer revision,
deadline and workflow version. Return the existing outcome for a repeated submission
key with the same input. Reject key reuse with different input. A second key cannot
bypass the one-pending-request constraint.

**Durable process.** Wait for an authorized decision or the deadline. The UI can close,
return and read the request by ID without starting it again. The process coordinates
the wait. Only the decision command changes the business records.

| Pending request receives | Authoritative result | Customer change |
| --- | --- | --- |
| Authorized approval before expiry, same customer revision and company | Approved | Set active in the same internal transaction |
| Authorized rejection before expiry | Rejected | None |
| Deadline reached, including a decision arriving at the deadline | Expired | None |
| Approval after customer or company changed, before expiry | Superseded, require fresh submission | None |
| Unauthorized decision | Refuse, leave pending for an authorized actor or expiry | None |
| Duplicate or late event after closure | Return the authorized caller the existing result | None |

Use the authoritative clock and a conditional transition from pending under a lock.
Recheck access, status and revision at commit. A delayed timer cannot extend eligibility.
The example assumes directory verification is valid for this request until its deadline.
If eligibility must be current at approval, model a second check and its failure branch.
Prevent generic record edits from bypassing the activation command. A disabled button
only explains the rule. [Enforce permissions on every request](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html).

## Internal and external data

Bind a control to a typed query result and a workflow effect to a named operation.
Each operation declares input, result, errors, required permission and supported
capabilities. Map fields by ID. Choose the backing source per environment and validate
the mapping before enabling it. An operation's implementation owns its credentials.

| Source | First supported use | Boundary |
| --- | --- | --- |
| Example records and scripted responses | Offline authoring, deterministic Play, virtual time | Copy on run. Discard on restart. Never substitute examples silently during live use. |
| Reactor-managed application records | Customer and ActivationRequest, validated reads and commands | Separate app and tenant storage, revisions and access rules. Keep operational data out of Yjs and design history. |
| External query | Company directory by stable external ID | Server connection, explicit field mapping, timeout, malformed response, no match and forbidden outcomes. Expose freshness. |
| External command, later | Provision an account after approval | Separate permission and idempotency policy. Show provisioning progress independently of approval. |

Begin with a single [R8 HTTP connection](../APPLICATION_PLAN.md#r8-one-http-source-l).
Keep endpoints and secrets server-side. Enforce destination restrictions, DNS and
redirect checks, size and time limits. Validate responses against the declared shape.
Schema drift should identify the broken mapping and its consumers. Never guess a new
field by label. A source supporting lookup alone cannot promise transactions or writes.

If provisioning times out after the provider may have committed, query by operation ID
or retry with the same provider-supported key. Otherwise enter **Needs reconciliation**
with an operator action. No blind resend or cross-system rollback. When a database
commit must start work elsewhere, record the intent in that transaction and dispatch it
with duplicate protection. Test a crash between commit and delivery.
See the [transactional outbox pattern](https://docs.aws.amazon.com/prescriptive-guidance/latest/cloud-design-patterns/transactional-outbox.html).

## Where Temporal fits

Use a simulated clock and scripted operations first. For a single approval, a pending row
and a reliable expiry job may suffice. Adopt Temporal when a real pilot needs resumable
multi-step work across outages, human waits or independent services. Keep worker details
out of the authored model. The same **Wait for decision** must be testable locally.

- Pin the workflow definition and compatible interpreter to each run. Keep orchestration
  [deterministic on replay](https://docs.temporal.io/workflow-definition). Use
  [durable timers](https://docs.temporal.io/develop/typescript/workflows/timers) for deadlines.
- For this example, the server commits the decision, then sends a
  [Signal](https://docs.temporal.io/encyclopedia/workflow-message-passing) to wake the
  workflow. On wake or timeout, read the authoritative outcome through an Activity.
  Never let a Signal and a database write independently decide who won.
- Keep I/O in [Activities](https://docs.temporal.io/activity-definition). Use stable
  operation keys across attempts, explicit timeouts and bounded retries. Pass IDs
  instead of sensitive records where possible. Test worker loss after a committed write.
- Deploy a new definition for new runs. Replay representative histories before worker
  upgrades. Keep old runs executable through completion or an explicit migration.
  Give operators a redacted timeline and a way to resolve stuck work.

## Delivery order and release gates

This moves the local part of [R9](../APPLICATION_PLAN.md#r9-workflows-l) ahead of
live data. The hosted runtime remains a separate product decision. Each gate should
leave a feature that people can use even if the next stage never ships.

| Gate | Deliverable | Evidence required to advance |
| --- | --- | --- |
| 1 · Explain | **Show uses** from Data and Inspector using existing typed records | Direct and one-hop reads, rule references, inherited actions, suppressed overrides and writes resolve to their sources. Rename, undo and concurrent deletion give correct results. |
| 2 · Run | Editable customer, explicit Save and Cancel, validation, outcome branches and local trace | Invalid save writes nothing. Successful save updates Grace once, leaves Ada and the document untouched. Resize preserves the draft. Reload never repeats an action. |
| 3 · Rehearse | Simulated directory, requester and manager views, virtual deadline and saved scenarios | Reproduce and repair a failure from the trace. Exercise refusal, duplicate submit, stale results and both decision races. Repeated runs produce the same outcomes. |
| 4 · Connect | One opt-in read-only directory integration | Run the same cases against a controlled service. Prove failure handling, access isolation, schema drift diagnostics and zero leaked credentials. |
| 5 · Operate | Pilot an immutable release with internal storage and authorized app users | Close both browsers, restart the service, finish once. Rehearse backup restore, compatible rollback, lost responses and a version upgrade with pending requests. |
| 6 · Extend | Add durable orchestration or generator plugins as justified independently | Durable execution passes outage and replay tests. A generator passes the relevant shared scenarios and reports unsupported features before writing files. |

**First engineering cut.** Build a read-only usage query alongside [data lists](../src/app/dataLists.ts),
[effective interactions](../src/app/screenInteractions.ts) and validation rules. Test it
against the existing [record actions](../tests/recordFieldActions.test.ts). Do not parse
[Flow summaries](../src/app/flowMachine.ts) or reconstruct semantics from
[rendered artwork](../src/preview/project.ts). No schema change for this cut.

Next, extend [record sessions](../src/preview/recordForms.ts) and the existing action
executor. Introduce durable authoring records only for new intent. Include readers,
copy/remap, undo, collaboration and migration tests with each addition. Preserve shared
snapshot and download behavior, report unsupported interactions explicitly, and keep
the [preview boundary](../src/shared/previewProtocol.ts) narrow. Gate releases on
keyboard and screen-reader checks, responsive scenarios and the existing build budgets.

## Generator plugins, when ready

Make each generator a separately installed tool run by a developer or CI outside the
editor. A versioned, immutable package contains the validated application slice, stable
IDs, workflow transitions, operation signatures, required capabilities and source map.
Supply synthetic scenarios separately. Keep live records, credentials, worker config and
editor internals out. No target framework owns the application model.

Let a tool declare supported package versions and capabilities, validate the package,
preview a file plan and emit into an isolated output directory. A UI-only target can
call a declared service for durable work. If it cannot fulfill that contract, point to
the exact step and stop before writing. Run trusted, pinned tools with restricted access.
Check deterministic regeneration, preservation of developer files and behavior against
Reactor. Publish a stable plugin interface after two independent tools pass the same
examples. Defer framework selection, plugin hosting and a marketplace.

**Pilot question.** Give a designer and developer a broken company mapping and a request
near expiry. Can they identify which customers are affected, explain which decision wins,
fix the mapping and show a passing regression case without inspecting generated code?
That is the test of whether Reactor's graph and workflows belong together.
