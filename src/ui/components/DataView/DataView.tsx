import React, { type CSSProperties, useEffect, useId, useRef, useState } from 'react';
import {
    ArrowLeft,
    Check,
    ChevronDown,
    ChevronRight,
    LayoutGrid,
    Pencil,
    Plus,
    Sparkles,
    Table2,
    Trash2,
    TriangleAlert
} from 'lucide-react';
import { useAiAvailable, useAiEdit } from 'src/app/aiHooks';
import { useActions, useAppState, usePanelLayout } from 'src/app/hooks';
import { useStoreAnswer } from 'src/app/storeAnswer';
import { fieldUses, incomingReferences } from 'src/app/applicationGraph';
import { isReadOnly } from 'src/app/documentAccess';
import {
    dataFields,
    dataLeftovers,
    dataProblems,
    dataRecords,
    dataRules,
    dataValueProblem,
    fieldChoices,
    hasLeftovers,
    labelField,
    MAX_RECORDS_PER_ENTITY,
    breaksRule,
    ruleProblems,
    ruleTarget
} from 'src/app/data';
import { DataRules } from './DataRules';
import { FieldUses } from './FieldUses';
import { DataMap, layoutEntities, type MapEntity } from './DataMap';
import { InlineNameInput, useFieldDrag } from './FieldOrdering';
import { TypeIcon } from './TypeIcon';
import { EditWithWords } from '../EditWithWords';
import { DockablePanel, PanelLayout } from '../PanelLayout';
import { STATUS_BAR_STYLE } from '../PanelLayout/geometry';
import { ZoomControl } from '../ZoomControl';
import { conditionFields } from 'src/app/expressions';
import { listsUsing } from 'src/app/dataLists';
import type { DataChange, DataEdit, DataEditResult } from 'src/app/dataEdits';
import type { DataRule, DataType, DataValue } from 'src/app/dataTypes';
import { dateInputProps } from 'src/ui/dateInputProps';
import { useMediaQuery } from 'src/ui/useMediaQuery';
import { handleOutlineKeys } from '../Explorer/outlineKeys';
import styles from './styles.css';

const TYPES: DataType[] = ['text', 'number', 'boolean', 'date', 'choice', 'reference'];
const TYPE_NAMES: Record<DataType, string> = {
    text: 'Text',
    number: 'Number',
    boolean: 'Yes / No',
    date: 'Date',
    choice: 'Choice',
    reference: 'Reference'
};
const NEW_ENTITY_NAME = 'Entity';

/** "Entity", then "Entity 2", "Entity 3"… until no entity has the name. */
function unusedEntityName(entities: { name: string }[]) {
    const taken = new Set(entities.map((entity) => entity.name.trim().toLowerCase()));
    for (let number = 1; ; number++) {
        const name = number === 1 ? NEW_ENTITY_NAME : `${NEW_ENTITY_NAME} ${number}`;
        if (!taken.has(name.toLowerCase())) {
            return name;
        }
    }
}

/**
 * A reference column offers every record of its target, and an entity has up to 1,000 rows, so
 * a long list of choices is only drawn into a cell once that cell is used.
 */
const DRAWN_CHOICES = 100;

type Choice = { value: string; label: string };

const TABS = ['fields', 'rules'] as const;
type Tab = (typeof TABS)[number];
const TAB_NAMES: Record<Tab, string> = { fields: 'Fields', rules: 'Rules' };

export type DataPanelId = 'dataExplorer' | 'dataRecords' | 'dataInspector';
export type DataPanelsState = Record<DataPanelId, boolean>;

/** Up to this, where docked panels overlap, their contents follow each other without the map. */
const NARROW = '(max-width: 880px)';
/** The room the map leaves Records until its height is chosen. */
const RECORDS_HEIGHT_PX = 240;

const MIN_ZOOM = 0.4;
const MAX_ZOOM = 1.5;
const ZOOM_STEP = 0.1;
const ZOOM_PRESETS = [0.5, 1, 1.5];
const STATIC_ZOOM_STYLE: CSSProperties = { position: 'static' };

export function formatDataSummary(entityCount: number, referenceCount: number) {
    const entities = entityCount === 1 ? 'entity' : 'entities';
    const references = referenceCount === 1 ? 'reference' : 'references';

    return `${entityCount} ${entities} · ${referenceCount} ${references}`;
}

/** Needs attention lists this many problems; the count above it says how many there are. */
const MAX_LISTED_PROBLEMS = 20;

/** One option per line; blank lines are ignored, the rest checked when saved. */
const optionLines = (draft: string) =>
    draft
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean);

/**
 * A value whose typing is a draft, saved on Enter or when the field loses focus and dropped on
 * Escape, as in the Inspector. A choice saves as soon as it is picked. A rejected value keeps its
 * draft and says why.
 */
function ValueEditor({
    value,
    label,
    type = 'text',
    choices,
    disabled,
    variant = 'cell',
    save
}: {
    value: DataValue | undefined;
    label: string;
    type?: DataType;
    /** Choice options or referenced records; a value no longer offered stays, marked. */
    choices?: Choice[];
    disabled: boolean;
    variant?: 'cell' | 'title' | 'name';
    save: (value: DataValue) => DataEditResult;
}) {
    const stored = value === null || value === undefined ? '' : String(value);
    // Typing is a draft; without one the field shows the stored value, so an edit made
    // elsewhere appears and saving never remounts the field or drops the keyboard focus.
    const [typed, setDraft] = useState<string>();
    const draft = typed ?? stored;
    const [problem, setProblem] = useState('');
    const [used, setUsed] = useState(false);
    const expected = type === 'number' || type === 'boolean' ? type : 'string';
    const offered =
        choices && (used || choices.length <= DRAWN_CHOICES)
            ? choices
            : choices?.filter((choice) => choice.value === draft);
    const needsConversion = value !== null && value !== undefined && typeof value !== expected;

    /** `convert` saves an unchanged value again in the field's type; only Enter asks for it. */
    const commit = (text: string, convert = false) => {
        if (disabled || (text === stored && !(convert && needsConversion))) {
            setDraft(undefined);

            return;
        }
        if (type === 'boolean' && !['', 'true', 'false'].includes(text)) {
            setProblem('Choose True, False or Not set.');

            return;
        }
        const next =
            type === 'text'
                ? text
                : text.trim() === ''
                  ? null
                  : type === 'number'
                    ? Number(text)
                    : type === 'boolean'
                      ? text === 'true'
                      : type === 'date'
                        ? text.trim()
                        : text;
        const result = save(next);
        setProblem(result.applied ? '' : result.problem);
        setDraft(result.applied ? undefined : text);
    };
    const pick = (text: string) => commit(text, true);
    /** A half-typed date reads as empty; saving that would clear the stored one. */
    const finish = (input: HTMLInputElement, convert = false) => {
        if (input.validity.badInput) {
            input.value = stored;
            setDraft(undefined);
        } else {
            commit(draft, convert);
        }
    };

    return (
        <div
            className={styles.valueEditor}
            data-variant={variant}
            data-problem={problem ? true : undefined}
        >
            {type === 'boolean' ? (
                <select
                    aria-label={label}
                    data-unset={draft === '' || undefined}
                    value={draft}
                    disabled={disabled}
                    onChange={(event) => pick(event.target.value)}
                >
                    <option value="">Not set</option>
                    <option value="true">True</option>
                    <option value="false">False</option>
                    {draft !== '' && draft !== 'true' && draft !== 'false' && (
                        <option value={draft}>{draft} (invalid)</option>
                    )}
                </select>
            ) : choices && offered ? (
                <select
                    aria-label={label}
                    data-unset={draft === '' || undefined}
                    value={draft}
                    disabled={disabled}
                    onFocus={() => setUsed(true)}
                    onPointerDown={() => setUsed(true)}
                    onChange={(event) => pick(event.target.value)}
                >
                    <option value="">Not set</option>
                    {offered.map((choice) => (
                        <option key={choice.value} value={choice.value}>
                            {choice.label}
                        </option>
                    ))}
                    {draft !== '' && !choices.some((choice) => choice.value === draft) && (
                        <option value={draft}>{draft} (unavailable)</option>
                    )}
                </select>
            ) : (
                <input
                    aria-label={label}
                    aria-invalid={problem ? true : undefined}
                    {...(type === 'date' && dateInputProps(draft))}
                    value={draft}
                    disabled={disabled}
                    inputMode={type === 'number' ? 'decimal' : undefined}
                    onChange={(event) => setDraft(event.target.value)}
                    onBlur={(event) => finish(event.currentTarget)}
                    onKeyDown={(event) => {
                        if (event.nativeEvent.isComposing) {
                            return;
                        }
                        if (event.key === 'Enter') {
                            finish(event.currentTarget, true);
                        }
                        if (event.key === 'Escape' && typed !== undefined) {
                            event.stopPropagation();
                            setDraft(undefined);
                            setProblem('');
                        }
                    }}
                />
            )}
            {problem && <small role="alert">{problem}</small>}
        </div>
    );
}

/** Shown beside the button that asked, so it is in view and has focus. */
function DeleteConfirmation({
    deletion,
    lists,
    references,
    rules,
    disabled,
    cancel,
    confirm
}: {
    deletion: DataEdit;
    lists: number;
    /** Rules that use the field being deleted; they stop running until edited. */
    rules: number;
    /** Reference fields in other entities that point at the entity being deleted. */
    references: number;
    disabled: boolean;
    cancel: () => void;
    confirm: () => void;
}) {
    const cancelButton = useRef<HTMLButtonElement>(null);
    useEffect(() => {
        cancelButton.current?.focus();
        cancelButton.current?.scrollIntoView?.({ block: 'nearest' });
    }, []);

    return (
        <div role="alert" className={styles.confirmation}>
            <p>
                Delete this{' '}
                {deletion.kind === 'deleteEntity'
                    ? 'entity and its fields and records'
                    : 'field and its record values'}
                ? You can undo this change.
            </p>
            {lists > 0 && (
                <p>
                    {lists === 1 ? 'A data binding uses' : `${lists} data bindings use`} this{' '}
                    {deletion.kind === 'deleteEntity'
                        ? 'entity. Prototype will show component values instead.'
                        : 'field. Bound properties will show component values instead.'}
                </p>
            )}
            {references > 0 && (
                <p>
                    {references === 1
                        ? 'A reference field refers'
                        : `${references} reference fields refer`}{' '}
                    to this entity. Their values will need new records.
                </p>
            )}
            {rules > 0 && (
                <p>
                    {rules === 1 ? 'A rule uses' : `${rules} rules use`} this field.{' '}
                    {rules === 1 ? 'It stops' : 'They stop'} checking records until edited.
                </p>
            )}
            <button ref={cancelButton} type="button" onClick={cancel}>
                Cancel
            </button>
            <button
                type="button"
                className={styles.destructive}
                disabled={disabled}
                onClick={confirm}
            >
                Delete
            </button>
        </div>
    );
}

/** The Data page's dockable editor: full-bleed map with Explorer, bottom Records, and Inspector. */
export default function DataView({
    panels,
    onClosePanel,
    onShowPanel
}: {
    panels: DataPanelsState;
    onClosePanel: (id: DataPanelId) => void;
    onShowPanel: (id: DataPanelId) => void;
}) {
    const documentId = useAppState((state) => state.currentDocumentId);

    return (
        <DataEditor
            key={documentId}
            panels={panels}
            onClosePanel={onClosePanel}
            onShowPanel={onShowPanel}
        />
    );
}

function DataEditor({
    panels,
    onClosePanel,
    onShowPanel
}: {
    panels: DataPanelsState;
    onClosePanel: (id: DataPanelId) => void;
    onShowPanel: (id: DataPanelId) => void;
}) {
    const [selectedId, setSelectedId] = useState('');
    const [deletion, setDeletion] = useState<DataEdit>();
    const data = useDataEditorSnapshot(selectedId, deletion);

    return (
        <DataEditorContent
            panels={panels}
            onClosePanel={onClosePanel}
            onShowPanel={onShowPanel}
            data={data}
            selectedId={selectedId}
            setSelectedId={setSelectedId}
            deletion={deletion}
            setDeletion={setDeletion}
        />
    );
}

function useDataEditorSnapshot(selectedId: string, deletion: DataEdit | undefined) {
    return useAppState((state) => {
        const document = state.currentDocument;
        const entities = Object.values(document.dataEntities)
            .map((item) => ({ ...item }))
            .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
        const entity = entities.find((item) => item.id === selectedId) ?? entities[0];
        const fields = dataFields(document, entity?.id ?? '').map((field) => ({ ...field }));
        const records = dataRecords(document, entity?.id ?? '').map((record) => ({
            ...record,
            values: { ...record.values }
        }));
        const choices = Object.fromEntries(
            fields
                .filter((field) => field.type === 'choice' || field.type === 'reference')
                .map((field) => [field.id, fieldChoices(document, field)])
        );
        // Reactive store state is proxied, which structuredClone refuses.
        const rules = dataRules(document, entity?.id ?? '').map(
            (rule): DataRule => JSON.parse(JSON.stringify(rule))
        );
        const brokenRules = Object.fromEntries(
            rules.map((rule) => [rule.id, ruleProblems(document, rule)])
        );
        const runnable = rules.filter((rule) => !brokenRules[rule.id].length);
        // A cell shows its value's problem, else the first rule the record breaks there.
        const cellProblems = Object.fromEntries(
            records.map((record) => {
                const problems: Record<string, string> = {};
                for (const field of fields) {
                    const problem = dataValueProblem(document, field, record.values[field.id]);
                    if (problem) {
                        problems[field.id] = problem;
                    }
                }
                for (const rule of runnable) {
                    const target = ruleTarget(document, rule);
                    if (!problems[target] && breaksRule(rule, record.values)) {
                        problems[target] = rule.message;
                    }
                }

                return [record.id, problems];
            })
        );
        const leftovers = dataLeftovers(document);
        const target =
            deletion && 'id' in deletion
                ? deletion.kind === 'deleteEntity'
                    ? { entityId: deletion.id }
                    : deletion.kind === 'deleteField'
                      ? { fieldId: deletion.id }
                      : undefined
                : undefined;

        const recordCounts: Record<string, number> = {};
        for (const record of Object.values(document.dataRecords)) {
            recordCounts[record.entityId] = (recordCounts[record.entityId] ?? 0) + 1;
        }
        const fieldCounts: Record<string, number> = {};
        for (const field of Object.values(document.dataFields)) {
            fieldCounts[field.entityId] = (fieldCounts[field.entityId] ?? 0) + 1;
        }

        const rulesByEntity = Object.fromEntries(
            entities.map((item) => [
                item.id,
                dataRules(document, item.id).map(({ id, message }) => ({ id, message }))
            ])
        );

        const model: MapEntity[] = entities.map((item) => ({
            id: item.id,
            name: item.name,
            records: recordCounts[item.id] ?? 0,
            labelFieldId: labelField(document, item.id)?.id,
            ...(item.mapPosition && { position: { ...item.mapPosition } }),
            fields: dataFields(document, item.id).map((field) => ({
                id: field.id,
                name: field.name,
                type: field.type,
                required: field.required,
                defaultValue: field.defaultValue,
                optionCount: field.options?.length ?? 0,
                targetEntityId: field.targetEntityId
            }))
        }));
        const fieldProblems: Record<string, number> = {};
        for (const problems of Object.values(cellProblems)) {
            for (const fieldId of Object.keys(problems)) {
                fieldProblems[fieldId] = (fieldProblems[fieldId] ?? 0) + 1;
            }
        }

        return {
            documentId: document.id,
            entities,
            model,
            fieldProblems,
            recordCounts,
            fieldCounts,
            entity,
            fields,
            records,
            rules,
            rulesByEntity,
            brokenRules,
            problems: dataProblems(document),
            choices,
            cellProblems,
            label: entity && labelField(document, entity.id)?.id,
            incoming: entity
                ? incomingReferences(document, entity.id).map((field) => ({
                      id: field.id,
                      entityId: field.entityId,
                      name: field.name,
                      owner: document.dataEntities[field.entityId]?.name
                  }))
                : [],
            listsUsingDeletion: target ? listsUsing(document, target) : 0,
            rulesUsingDeletion:
                deletion?.kind === 'deleteField'
                    ? Object.values(document.dataRules).filter((rule) =>
                          [rule.when, rule.check].some(
                              (condition) =>
                                  condition && conditionFields(condition).includes(deletion.id)
                          )
                      ).length
                    : 0,
            referencesToDeletion:
                deletion?.kind === 'deleteEntity'
                    ? incomingReferences(document, deletion.id).length
                    : 0,
            hasLeftovers: hasLeftovers(leftovers),
            disabled:
                document.locked ||
                isReadOnly(state) ||
                state.events.pointer.gesture.kind !== 'idle' ||
                Boolean(state.resetDocumentId)
        };
    });
}

type DataEditorSnapshot = ReturnType<typeof useDataEditorSnapshot>;

function DataEditorContent({
    panels,
    onClosePanel,
    onShowPanel,
    data,
    selectedId,
    setSelectedId,
    deletion,
    setDeletion
}: {
    panels: DataPanelsState;
    onClosePanel: (id: DataPanelId) => void;
    onShowPanel: (id: DataPanelId) => void;
    data: DataEditorSnapshot;
    selectedId: string;
    setSelectedId: (id: string) => void;
    deletion: DataEdit | undefined;
    setDeletion: (deletion: DataEdit | undefined) => void;
}) {
    const actions = useActions();
    const [fieldName, setFieldName] = useState('');
    const [type, setType] = useState<DataType>('text');
    const [required, setRequired] = useState(false);
    const [options, setOptions] = useState('');
    const [target, setTarget] = useState('');
    const [message, setMessage] = useState('');
    const [tab, setTab] = useState<Tab>('fields');
    const tabsId = useId();
    const tabList = useRef<HTMLDivElement>(null);
    const header = useRef<HTMLDivElement>(null);
    const newField = useRef<HTMLInputElement>(null);
    const panel = useRef<HTMLElement>(null);
    const [selectedField, setSelectedField] = useState<string>();
    const [pendingFieldFocus, setPendingFieldFocus] = useState<string>();
    const [pendingRuleFocus, setPendingRuleFocus] = useState<string>();
    const [renaming, setRenaming] = useState<{ kind: 'entity' | 'field'; id: string }>();
    const [filter, setFilter] = useState('');
    const [expanded, setExpanded] = useState<Record<string, boolean>>({});
    const [scale, setScale] = useState(1);
    const map = useRef<HTMLDivElement>(null);
    const panelLayout = usePanelLayout();
    const narrow = useMediaQuery(NARROW);
    const showFields = tab === 'fields' && (narrow || panels.dataInspector);
    const uses = useStoreAnswer(
        (state) => (showFields ? fieldUses(state.currentDocument) : undefined),
        [showFields]
    );
    const fieldFocus = useAppState((state) => {
        const request = state.ui.inspector.fieldFocus;

        return request?.documentId === state.currentDocumentId ? request : undefined;
    });
    const aiAvailable = useAiAvailable();
    const aiOpen = useAiEdit() !== undefined;
    const toggleAi = () => (aiOpen ? actions.closeAiEdit() : actions.requestAiEdit());
    const entityId = data.entity?.id ?? '';
    // The entity chosen for a new reference field may have been deleted since.
    const addTarget = data.entities.some((entity) => entity.id === target)
        ? target
        : data.entities[0]?.id;
    useEffect(() => {
        if (selectedId !== entityId) {
            setSelectedId(entityId);
        }
    }, [entityId, selectedId, setSelectedId]);

    const edit = (input: DataChange): DataEditResult => {
        const result = actions.editData({ ...input, documentId: data.documentId });
        setMessage(result.applied ? '' : result.problem);

        return result;
    };
    const dragProps = useFieldDrag((entityId, fieldIds) =>
        edit({ kind: 'reorderFields', entityId, fieldIds })
    );
    const confirmation = (kind: DataEdit['kind'], id: string) =>
        deletion?.kind === kind &&
        'id' in deletion &&
        deletion.id === id && (
            <DeleteConfirmation
                deletion={deletion}
                lists={data.listsUsingDeletion}
                references={data.referencesToDeletion}
                rules={data.rulesUsingDeletion}
                disabled={data.disabled}
                cancel={() => setDeletion(undefined)}
                confirm={() => {
                    if (edit(deletion).applied) {
                        setDeletion(undefined);
                    }
                }}
            />
        );

    const entity = data.entity;
    const focusEntityName = () => {
        const input = header.current?.querySelector<HTMLInputElement>(
            'input[aria-label="Entity name"]'
        );
        input?.focus();
        input?.select();
    };
    const addEntity = () => {
        const result = edit({
            kind: 'addEntity',
            name: unusedEntityName(data.entities)
        });
        if (!result.applied) {
            return;
        }

        choose(result.id!, true);
        setSelectedField(undefined);
        setFilter('');
        setTab('fields');
        requestAnimationFrame(focusEntityName);
    };
    const choose = (id: string, open = false) => {
        if (open && !narrow) {
            onShowPanel('dataInspector');
        }
        if (id !== entityId) {
            setSelectedField(undefined);
        }
        setSelectedId(id);
        setDeletion(undefined);
        if (!data.fieldCounts[id]) {
            setTab('fields');
        }
    };
    const selectField = (owner: string, fieldId: string, focus = false) => {
        choose(owner, true);
        setSelectedField(fieldId);
        setTab('fields');
        if (focus) {
            setPendingFieldFocus(fieldId);
        } else {
            requestAnimationFrame(() =>
                panel.current
                    ?.querySelector(`[data-field-id="${CSS.escape(fieldId)}"]`)
                    ?.scrollIntoView?.({ block: 'nearest' })
            );
        }
    };
    const inspectRule = (owner: string, ruleId: string) => {
        choose(owner, true);
        setTab('rules');
        setPendingRuleFocus(ruleId);
    };
    const focusFieldRef = useRef(selectField);
    focusFieldRef.current = selectField;
    const { clearFieldFocus } = actions;
    useEffect(() => {
        if (!fieldFocus) {
            return;
        }
        focusFieldRef.current(fieldFocus.entityId, fieldFocus.fieldId, true);
        clearFieldFocus();
    }, [fieldFocus, clearFieldFocus]);
    useEffect(() => {
        if (!pendingFieldFocus || tab !== 'fields' || (!narrow && !panels.dataInspector)) {
            return;
        }
        const row = panel.current?.querySelector<HTMLElement>(
            `[data-field-id="${CSS.escape(pendingFieldFocus)}"]`
        );
        if (!row) {
            return;
        }
        row.scrollIntoView?.({ block: 'center' });
        const input = row.querySelector<HTMLInputElement>('input');
        (input && !input.disabled ? input : row).focus({ preventScroll: true });
        setPendingFieldFocus(undefined);
    }, [pendingFieldFocus, entityId, tab, narrow, panels.dataInspector]);
    useEffect(() => {
        if (!pendingRuleFocus || tab !== 'rules' || (!narrow && !panels.dataInspector)) {
            return;
        }
        const row = panel.current?.querySelector<HTMLElement>(
            `[data-rule-id="${CSS.escape(pendingRuleFocus)}"]`
        );
        if (!row) {
            return;
        }
        row.scrollIntoView?.({ block: 'center' });
        row.focus({ preventScroll: true });
        setPendingRuleFocus(undefined);
    }, [pendingRuleFocus, entityId, tab, narrow, panels.dataInspector]);
    const addFieldTo = (owner: string) => {
        choose(owner, true);
        setSelectedField(undefined);
        setTab('fields');
        requestAnimationFrame(() => newField.current?.focus());
    };
    const query = filter.trim().toLocaleLowerCase();
    const shownEntities = data.model
        .map((entity) => ({
            entity,
            fields: query
                ? entity.fields.filter((field) => field.name.toLocaleLowerCase().includes(query))
                : entity.fields
        }))
        .filter(
            ({ entity, fields }) =>
                !query || fields.length > 0 || entity.name.toLocaleLowerCase().includes(query)
        );
    const zoom = (next: number) =>
        setScale(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(next * 100) / 100)));
    const fit = () => {
        const { width, height } = layoutEntities(data.model);
        const box = map.current;
        if (box && width && height) {
            // The map runs under the docked panels; fit what they leave open.
            const px = (value: string) => parseFloat(value) || 0;
            const room = getComputedStyle(box);
            const openWidth =
                box.clientWidth - px(room.scrollPaddingLeft) - px(room.scrollPaddingRight);
            const openHeight = box.clientHeight - px(room.scrollPaddingBottom);
            zoom(Math.min(1, openWidth / width, openHeight / height));
            box.scrollTo?.(0, 0);
        }
    };
    const placed = data.model.some((entity) => entity.position);
    const tabCounts: Record<Tab, number> = {
        fields: data.fields.length,
        rules: data.rules.length
    };
    // The field that names records leads the table, the rest follow in the entity's order.
    const columns = [
        ...data.fields.filter((field) => field.id === data.label),
        ...data.fields.filter((field) => field.id !== data.label)
    ];
    const notices = (
        <>
            {message && (
                <p role="status" className={styles.message}>
                    {message}
                </p>
            )}
            {data.problems.length > 0 && (
                <section aria-label="Data diagnostics" className={styles.attention}>
                    <details>
                        <summary>
                            <TriangleAlert aria-hidden size={14} />
                            Needs attention ({data.problems.length})
                        </summary>
                        <ul>
                            {data.problems.slice(0, MAX_LISTED_PROBLEMS).map((problem, index) => (
                                <li key={index}>{problem}</li>
                            ))}
                        </ul>
                        {data.hasLeftovers && (
                            <button
                                disabled={data.disabled}
                                onClick={() => edit({ kind: 'removeLeftovers' })}
                            >
                                Remove leftovers
                            </button>
                        )}
                    </details>
                </section>
            )}
        </>
    );
    const issueCount = Object.values(data.fieldProblems).reduce((sum, count) => sum + count, 0);
    const jumpToFirstIssue = () => {
        const badCell = panel.current?.querySelector<HTMLElement>(
            'th[data-problem], td[data-problem] input, td[data-problem] select'
        );
        badCell?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
        badCell?.focus();
    };
    const records = entity && (
        <>
            <div className={styles.recordsBar}>
                <select
                    className={styles.recordsEntitySelect}
                    aria-label="Records entity"
                    value={entity.id}
                    onChange={(event) => choose(event.target.value)}
                >
                    {data.entities.map((item) => (
                        <option key={item.id} value={item.id}>
                            {item.name}
                        </option>
                    ))}
                </select>
                {issueCount > 0 && (
                    <button type="button" className={styles.issuesPill} onClick={jumpToFirstIssue}>
                        <TriangleAlert aria-hidden size={12} />
                        {issueCount} {issueCount === 1 ? 'issue' : 'issues'}
                    </button>
                )}
                <button
                    type="button"
                    className={styles.tinted}
                    disabled={
                        data.disabled ||
                        !data.fields.length ||
                        data.records.length >= MAX_RECORDS_PER_ENTITY
                    }
                    onClick={() => edit({ kind: 'addRecord', entityId: entity.id })}
                >
                    <Plus aria-hidden size={16} />
                    Add record
                </button>
            </div>
            {data.records.length >= MAX_RECORDS_PER_ENTITY && (
                <p className={styles.hint}>
                    An entity holds up to {MAX_RECORDS_PER_ENTITY.toLocaleString('en-US')} sample
                    records.
                </p>
            )}
            {!data.fields.length ? (
                <div className={styles.emptyState}>
                    <p>No fields yet. Add a field before entering record values.</p>
                    <button type="button" onClick={() => addFieldTo(entity.id)}>
                        Add a field
                    </button>
                </div>
            ) : (
                <>
                    <div className={styles.records}>
                        <table>
                            <caption className={styles.visuallyHidden}>
                                {entity.name} sample records
                            </caption>
                            <thead>
                                <tr>
                                    <th scope="col" className={styles.rowNumber}>
                                        <span className={styles.visuallyHidden}>Record</span>
                                    </th>
                                    {columns.map((field) => (
                                        <th key={field.id} scope="col" data-type={field.type}>
                                            <button
                                                type="button"
                                                className={styles.columnButton}
                                                onClick={() => selectField(entity.id, field.id)}
                                            >
                                                <TypeIcon type={field.type} />
                                                <span
                                                    title={field.required ? 'Required' : undefined}
                                                    className={
                                                        field.required
                                                            ? styles.requiredName
                                                            : undefined
                                                    }
                                                >
                                                    {field.name}
                                                </span>
                                            </button>
                                        </th>
                                    ))}
                                    <th scope="col" className={styles.addColumn}>
                                        <button
                                            type="button"
                                            className={styles.iconButton}
                                            aria-label="Add column"
                                            title="Add column"
                                            disabled={data.disabled}
                                            onClick={() => addFieldTo(entity.id)}
                                        >
                                            <Plus aria-hidden size={14} />
                                        </button>
                                    </th>
                                </tr>
                            </thead>
                            <tbody>
                                {data.records.map((record, index) => (
                                    <tr key={record.id}>
                                        <th
                                            scope="row"
                                            tabIndex={
                                                data.cellProblems[record.id]?.record
                                                    ? -1
                                                    : undefined
                                            }
                                            title={record.id}
                                            className={styles.rowNumber}
                                            data-problem={
                                                data.cellProblems[record.id]?.record
                                                    ? true
                                                    : undefined
                                            }
                                        >
                                            {index + 1}
                                            {data.cellProblems[record.id]?.record && (
                                                <small>{data.cellProblems[record.id].record}</small>
                                            )}
                                        </th>
                                        {columns.map((field) => (
                                            <td
                                                key={field.id}
                                                data-type={field.type}
                                                data-problem={
                                                    data.cellProblems[record.id]?.[field.id]
                                                        ? true
                                                        : undefined
                                                }
                                            >
                                                <ValueEditor
                                                    value={record.values[field.id]}
                                                    type={field.type}
                                                    choices={data.choices[field.id]}
                                                    label={`${field.name}, record ${index + 1}`}
                                                    disabled={data.disabled}
                                                    save={(value) =>
                                                        edit({
                                                            kind: 'setValue',
                                                            recordId: record.id,
                                                            fieldId: field.id,
                                                            value
                                                        })
                                                    }
                                                />
                                                <small>
                                                    {data.cellProblems[record.id]?.[field.id]}
                                                </small>
                                            </td>
                                        ))}
                                        <td className={styles.rowActions}>
                                            <button
                                                className={styles.iconButton}
                                                aria-label={`Delete record ${index + 1}`}
                                                title={`Delete record ${index + 1}`}
                                                disabled={data.disabled}
                                                onClick={() =>
                                                    edit({ kind: 'deleteRecord', id: record.id })
                                                }
                                            >
                                                <Trash2 aria-hidden size={14} />
                                            </button>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                        {!data.records.length && (
                            <p className={styles.tableEmpty}>
                                No sample records yet. Use Add record, then type values into the
                                cells; Enter saves.
                            </p>
                        )}
                    </div>
                </>
            )}
            <p className={styles.hint}>
                To repeat a component over these records, select an instance and use Inspector →
                Repeat with data.
            </p>
        </>
    );
    const focusedField = selectedField
        ? data.fields.find((field) => field.id === selectedField)
        : undefined;
    const shownFields = focusedField ? [focusedField] : data.fields;
    const fieldsPanel = entity && (
        <>
            {selectedField ? (
                <div className={styles.fieldBackRow}>
                    <button
                        type="button"
                        className={styles.plain}
                        onClick={() => setSelectedField(undefined)}
                    >
                        <ArrowLeft aria-hidden size={14} />
                        All fields
                    </button>
                    <button
                        type="button"
                        className={styles.plain}
                        disabled={data.disabled}
                        onClick={() => addFieldTo(entity.id)}
                    >
                        <Plus aria-hidden size={14} />
                        New field
                    </button>
                </div>
            ) : (
                <form
                    className={styles.newField}
                    aria-label="New field"
                    onSubmit={(event) => {
                        event.preventDefault();
                        const result = edit({
                            kind: 'addField',
                            entityId: entity.id,
                            name: fieldName,
                            type,
                            required,
                            ...(type === 'choice' && { options: optionLines(options) }),
                            ...(type === 'reference' && { targetEntityId: addTarget })
                        });
                        if (result.applied) {
                            setFieldName('');
                            setOptions('');
                        }
                    }}
                >
                    <label>
                        Field name
                        <input
                            ref={newField}
                            value={fieldName}
                            disabled={data.disabled}
                            onChange={(event) => setFieldName(event.target.value)}
                            placeholder="Name"
                        />
                    </label>
                    <label>
                        Field type
                        <select
                            value={type}
                            disabled={data.disabled}
                            onChange={(event) => setType(event.target.value as DataType)}
                        >
                            {TYPES.map((type) => (
                                <option key={type} value={type}>
                                    {TYPE_NAMES[type]}
                                </option>
                            ))}
                        </select>
                    </label>
                    {type === 'choice' && (
                        <label className={styles.wide}>
                            Options, one per line
                            <textarea
                                value={options}
                                disabled={data.disabled}
                                rows={3}
                                onChange={(event) => setOptions(event.target.value)}
                                placeholder={'Active\nPaused'}
                            />
                        </label>
                    )}
                    {type === 'reference' && (
                        <EntitySelect
                            label="Refers to"
                            entities={data.entities}
                            value={addTarget}
                            disabled={data.disabled}
                            change={setTarget}
                        />
                    )}
                    <label className={styles.checkbox}>
                        <input
                            type="checkbox"
                            checked={required}
                            disabled={data.disabled}
                            onChange={(event) => setRequired(event.target.checked)}
                        />
                        Required
                    </label>
                    <button
                        className={styles.primary}
                        disabled={data.disabled || !fieldName.trim()}
                    >
                        <Plus aria-hidden size={16} />
                        Add field
                    </button>
                </form>
            )}
            {!focusedField && data.incoming.length > 0 && (
                <details className={styles.uses}>
                    <summary>Referenced by ({data.incoming.length})</summary>
                    {data.incoming.map((field) => (
                        <button
                            key={field.id}
                            type="button"
                            className={styles.useLink}
                            disabled={field.owner === undefined}
                            onClick={() => selectField(field.entityId, field.id)}
                        >
                            {field.owner ?? 'Unavailable entity'} → {field.name}
                        </button>
                    ))}
                </details>
            )}
            {shownFields.length > 0 && (
                <ul className={styles.group} aria-label="Fields">
                    {shownFields.map((field) => (
                        <li
                            className={styles.field}
                            key={field.id}
                            data-field-id={field.id}
                            data-selected={field.id === selectedField || undefined}
                            tabIndex={data.disabled ? -1 : undefined}
                        >
                            <div className={styles.fieldLine}>
                                <TypeIcon type={field.type} />
                                <ValueEditor
                                    variant="name"
                                    label={`Field ${field.name}`}
                                    value={field.name}
                                    disabled={data.disabled}
                                    save={(name) =>
                                        edit({
                                            kind: 'updateField',
                                            id: field.id,
                                            changes: { name: String(name) }
                                        })
                                    }
                                />
                                <button
                                    className={styles.iconButton}
                                    aria-label={`Delete ${field.name}…`}
                                    title={`Delete ${field.name}…`}
                                    disabled={data.disabled}
                                    onClick={() =>
                                        setDeletion({
                                            kind: 'deleteField',
                                            id: field.id,
                                            documentId: data.documentId
                                        })
                                    }
                                >
                                    <Trash2 aria-hidden size={14} />
                                </button>
                                <select
                                    className={styles.typeSelect}
                                    aria-label={`Type for ${field.name}`}
                                    value={field.type}
                                    disabled={data.disabled}
                                    onChange={(event) =>
                                        edit({
                                            kind: 'updateField',
                                            id: field.id,
                                            changes: { type: event.target.value as DataType }
                                        })
                                    }
                                >
                                    {TYPES.map((type) => (
                                        <option key={type} value={type}>
                                            {TYPE_NAMES[type]}
                                        </option>
                                    ))}
                                </select>
                                <label className={styles.checkbox}>
                                    <input
                                        type="checkbox"
                                        aria-label={`Require ${field.name}`}
                                        checked={field.required}
                                        disabled={data.disabled}
                                        onChange={(event) =>
                                            edit({
                                                kind: 'updateField',
                                                id: field.id,
                                                changes: { required: event.target.checked }
                                            })
                                        }
                                    />
                                    Required
                                </label>
                            </div>
                            {field.type === 'choice' && (
                                <OptionsEditor
                                    key={JSON.stringify(field.options ?? [])}
                                    label={`Options for ${field.name}`}
                                    options={field.options ?? []}
                                    disabled={data.disabled}
                                    save={(options) =>
                                        edit({
                                            kind: 'updateField',
                                            id: field.id,
                                            changes: { options }
                                        })
                                    }
                                />
                            )}
                            {field.type === 'reference' && (
                                <div className={styles.fieldDetail}>
                                    <EntitySelect
                                        label={`${field.name} refers to`}
                                        entities={data.entities}
                                        value={field.targetEntityId}
                                        disabled={data.disabled}
                                        change={(targetEntityId) =>
                                            edit({
                                                kind: 'updateField',
                                                id: field.id,
                                                changes: { targetEntityId }
                                            })
                                        }
                                    />
                                </div>
                            )}
                            <div className={styles.fieldDetail}>
                                <span>Default value</span>
                                <ValueEditor
                                    label={`Default value for ${field.name}`}
                                    type={field.type}
                                    value={field.defaultValue}
                                    choices={data.choices[field.id]}
                                    disabled={data.disabled}
                                    save={(defaultValue) =>
                                        edit({
                                            kind: 'updateField',
                                            id: field.id,
                                            changes: {
                                                defaultValue:
                                                    defaultValue === '' ? null : defaultValue
                                            }
                                        })
                                    }
                                />
                            </div>
                            <FieldUses
                                name={field.name}
                                uses={uses?.get(field.id)}
                                onInspectRule={inspectRule}
                            />
                            {confirmation('deleteField', field.id)}
                        </li>
                    ))}
                </ul>
            )}
            {!data.fields.length && (
                <p className={styles.hint}>
                    No fields yet. Add a field before entering record values.
                </p>
            )}
            {data.fields.some((field) => field.type === 'text') && (
                <label className={styles.setting}>
                    Name records by
                    <select
                        value={data.label}
                        disabled={data.disabled}
                        onChange={(event) =>
                            edit({
                                kind: 'setLabelField',
                                entityId: entity.id,
                                fieldId: event.target.value
                            })
                        }
                    >
                        {data.fields
                            .filter((field) => field.type === 'text')
                            .map((field) => (
                                <option key={field.id} value={field.id}>
                                    {field.name}
                                </option>
                            ))}
                    </select>
                </label>
            )}
        </>
    );

    const aiButton = aiAvailable && entity && (
        <button
            type="button"
            className={narrow ? styles.listAction : styles.autoLayout}
            aria-label="Edit with words"
            title="Edit with words"
            data-ai-toggle=""
            aria-pressed={aiOpen}
            disabled={!aiOpen && data.disabled}
            onClick={toggleAi}
        >
            <Sparkles aria-hidden size={narrow ? 14 : 16} />
        </button>
    );
    const explorerContent = (
        <nav
            className={`${styles.dataView} ${styles.explorerBody}`}
            aria-label="Entities"
            data-explorer-outline=""
        >
            {data.entities.length > 0 && (
                <input
                    type="search"
                    aria-label="Filter entities and fields"
                    placeholder="Filter"
                    value={filter}
                    onChange={(event) => setFilter(event.target.value)}
                />
            )}
            <div className={styles.listHeading}>
                {data.entities.length > 0 ? (
                    <>
                        <span>Entities</span>
                        <span className={styles.listCount}>{data.entities.length}</span>
                    </>
                ) : (
                    <span className={styles.listEmpty}>No entities yet</span>
                )}
                {narrow && aiButton}
                <button
                    type="button"
                    className={styles.listAction}
                    aria-label="Add entity"
                    title="Add entity"
                    disabled={data.disabled}
                    onClick={addEntity}
                >
                    <Plus aria-hidden size={14} />
                </button>
            </div>
            <ul
                className={styles.treeList}
                role="tree"
                aria-label="Entities"
                onKeyDown={handleOutlineKeys}
            >
                {shownEntities.map(({ entity: item, fields }) => {
                    const open = Boolean(query) || (expanded[item.id] ?? item.id === entityId);
                    const current = item.id === entityId;
                    const entityRules = data.rulesByEntity[item.id] ?? [];
                    const isRenamingEntity = renaming?.kind === 'entity' && renaming.id === item.id;

                    return (
                        <li
                            key={item.id}
                            role="treeitem"
                            aria-label={item.name}
                            aria-selected={current}
                            aria-expanded={open}
                        >
                            <div className={styles.treeRow} data-current={current || undefined}>
                                <button
                                    type="button"
                                    className={styles.twisty}
                                    tabIndex={-1}
                                    data-open={query ? undefined : open}
                                    aria-label={`${open ? 'Hide' : 'Show'} fields of ${item.name}`}
                                    aria-expanded={open}
                                    onClick={() => setExpanded({ ...expanded, [item.id]: !open })}
                                >
                                    {open ? (
                                        <ChevronDown aria-hidden size={12} />
                                    ) : (
                                        <ChevronRight aria-hidden size={12} />
                                    )}
                                </button>
                                <button
                                    type="button"
                                    className={styles.treeItem}
                                    data-explorer-row=""
                                    aria-current={current || undefined}
                                    onClick={() => choose(item.id)}
                                    onDoubleClick={() => {
                                        if (!data.disabled) {
                                            setRenaming({ kind: 'entity', id: item.id });
                                        }
                                    }}
                                >
                                    <Table2 aria-hidden size={14} />
                                    {isRenamingEntity ? (
                                        <InlineNameInput
                                            value={item.name}
                                            label={`Rename ${item.name}`}
                                            save={(name) =>
                                                edit({ kind: 'renameEntity', id: item.id, name })
                                            }
                                            close={() => setRenaming(undefined)}
                                        />
                                    ) : (
                                        <span>{item.name}</span>
                                    )}
                                    <small>{item.records}</small>
                                </button>
                            </div>
                            {open && (
                                <ul className={styles.treeList} role="group">
                                    {fields.map((field) => {
                                        const isRenamingField =
                                            renaming?.kind === 'field' && renaming.id === field.id;

                                        return (
                                            <li
                                                key={field.id}
                                                role="treeitem"
                                                aria-label={field.name}
                                                aria-selected={
                                                    current && field.id === selectedField
                                                }
                                            >
                                                <button
                                                    type="button"
                                                    {...dragProps(
                                                        item.id,
                                                        fields.map((each) => each.id),
                                                        field.id,
                                                        !data.disabled && !query && !isRenamingField
                                                    )}
                                                    className={styles.treeField}
                                                    data-explorer-row=""
                                                    aria-pressed={
                                                        current && field.id === selectedField
                                                    }
                                                    onClick={() => selectField(item.id, field.id)}
                                                    onDoubleClick={() => {
                                                        if (data.disabled) {
                                                            return;
                                                        }
                                                        setRenaming({
                                                            kind: 'field',
                                                            id: field.id
                                                        });
                                                    }}
                                                >
                                                    <TypeIcon type={field.type} />
                                                    {isRenamingField ? (
                                                        <InlineNameInput
                                                            value={field.name}
                                                            label={`Rename ${field.name}`}
                                                            save={(name) =>
                                                                edit({
                                                                    kind: 'updateField',
                                                                    id: field.id,
                                                                    changes: { name }
                                                                })
                                                            }
                                                            close={() => setRenaming(undefined)}
                                                        />
                                                    ) : (
                                                        <span
                                                            className={
                                                                field.required
                                                                    ? styles.requiredName
                                                                    : undefined
                                                            }
                                                        >
                                                            {field.name}
                                                        </span>
                                                    )}
                                                    {current && data.fieldProblems[field.id] ? (
                                                        <small data-problem>
                                                            ⚠ {data.fieldProblems[field.id]}
                                                        </small>
                                                    ) : (
                                                        field.id === item.labelFieldId && (
                                                            <small>names</small>
                                                        )
                                                    )}
                                                </button>
                                            </li>
                                        );
                                    })}
                                    {!query && (
                                        <li
                                            role="treeitem"
                                            aria-label={`Add field to ${item.name}`}
                                            aria-selected={false}
                                        >
                                            <button
                                                type="button"
                                                className={styles.treeField}
                                                data-explorer-row=""
                                                data-explorer-action=""
                                                aria-label={`Add field to ${item.name}`}
                                                disabled={data.disabled}
                                                onClick={() => addFieldTo(item.id)}
                                            >
                                                <Plus aria-hidden size={12} />
                                                <span className={styles.muted}>Add field</span>
                                            </button>
                                        </li>
                                    )}
                                    {!query && entityRules.length > 0 && (
                                        <li role="presentation" className={styles.treeSubheading}>
                                            Rules ({entityRules.length})
                                        </li>
                                    )}
                                    {(query ? [] : entityRules).map((rule) => (
                                        <li
                                            key={rule.id}
                                            role="treeitem"
                                            aria-label={rule.message}
                                            aria-selected={false}
                                        >
                                            <button
                                                type="button"
                                                className={styles.treeField}
                                                data-explorer-row=""
                                                onClick={() => {
                                                    choose(item.id, true);
                                                    setTab('rules');
                                                }}
                                            >
                                                <Check aria-hidden size={12} />
                                                <span>{rule.message}</span>
                                            </button>
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </li>
                    );
                })}
            </ul>
        </nav>
    );

    const inspectorContent = data.entity && (
        <div className={`${styles.dataView} ${styles.panelBody}`}>
            <div ref={header} className={styles.drawerHeader}>
                <ValueEditor
                    key={data.entity.id}
                    variant="title"
                    label="Entity name"
                    value={data.entity.name}
                    disabled={data.disabled}
                    save={(name) =>
                        edit({
                            kind: 'renameEntity',
                            id: data.entity!.id,
                            name: String(name)
                        })
                    }
                />
                <button
                    type="button"
                    className={styles.iconButton}
                    aria-label="Rename entity"
                    title="Rename entity"
                    disabled={data.disabled}
                    onClick={focusEntityName}
                >
                    <Pencil aria-hidden size={15} />
                </button>
                <button
                    type="button"
                    className={styles.iconButton}
                    aria-label="Delete entity…"
                    title="Delete entity…"
                    disabled={data.disabled}
                    onClick={() =>
                        setDeletion({
                            kind: 'deleteEntity',
                            id: data.entity!.id,
                            documentId: data.documentId
                        })
                    }
                >
                    <Trash2 aria-hidden size={15} />
                </button>
            </div>
            <div ref={tabList} className={styles.tabs} role="tablist" aria-label="Entity sections">
                {TABS.map((section) => (
                    <button
                        key={section}
                        type="button"
                        role="tab"
                        id={`${tabsId}-${section}`}
                        aria-selected={tab === section}
                        aria-controls={`${tabsId}-panel`}
                        tabIndex={tab === section ? 0 : -1}
                        onKeyDown={(event) => {
                            const at = TABS.indexOf(section);
                            const next =
                                event.key === 'ArrowRight'
                                    ? TABS[(at + 1) % TABS.length]
                                    : event.key === 'ArrowLeft'
                                      ? TABS[(at + TABS.length - 1) % TABS.length]
                                      : undefined;
                            if (next) {
                                event.preventDefault();
                                event.stopPropagation();
                                setTab(next);
                                tabList.current
                                    ?.querySelector<HTMLButtonElement>(
                                        `#${CSS.escape(`${tabsId}-${next}`)}`
                                    )
                                    ?.focus();
                            }
                        }}
                        onClick={() => setTab(section)}
                    >
                        {TAB_NAMES[section]}
                        <span className={styles.count}>{tabCounts[section]}</span>
                    </button>
                ))}
            </div>
            {confirmation('deleteEntity', data.entity.id)}
            {notices}
            <div
                className={styles.tabPanel}
                role="tabpanel"
                id={`${tabsId}-panel`}
                aria-labelledby={`${tabsId}-${tab}`}
            >
                {tab === 'fields' && fieldsPanel}
                {tab === 'rules' && (
                    <DataRules
                        key={data.entity.id}
                        rules={data.rules}
                        fields={data.fields}
                        choices={data.choices}
                        problems={data.brokenRules}
                        disabled={data.disabled}
                        add={(rule) =>
                            edit({
                                kind: 'addRule',
                                entityId: data.entity!.id,
                                rule
                            })
                        }
                        update={(id, rule) => edit({ kind: 'updateRule', id, rule })}
                        remove={(id) => edit({ kind: 'deleteRule', id })}
                    />
                )}
            </div>
        </div>
    );

    const emptyCard = !data.entities.length && (
        <div className={`${styles.dataView} ${styles.emptyCard}`}>
            {notices}
            <h3>No entities yet.</h3>
            <p>
                An entity is a kind of thing your prototype shows, like Customers or Orders. Use +
                to create one, then define its fields, default values, rules and sample records.
            </p>
            {aiAvailable && (narrow || !aiOpen) && (
                <div className={styles.emptyActions}>
                    <button
                        type="button"
                        className={styles.tinted}
                        data-ai-toggle=""
                        disabled={!aiOpen && data.disabled}
                        onClick={toggleAi}
                    >
                        <Sparkles aria-hidden size={14} />
                        {aiOpen ? 'Close AI chat' : 'Generate with AI'}
                    </button>
                </div>
            )}
        </div>
    );
    const recordsContent = records && (
        <div className={`${styles.dataView} ${styles.panelBody}`}>{records}</div>
    );

    if (narrow) {
        return (
            <section ref={panel} className={styles.stacked} aria-label="Data">
                {emptyCard}
                {aiOpen && (
                    <div className={styles.stackedPanel}>
                        <EditWithWords selectedFieldId={selectedField} />
                    </div>
                )}
                <div className={styles.stackedPanel}>{explorerContent}</div>
                {recordsContent && <div className={styles.stackedPanel}>{recordsContent}</div>}
                {inspectorContent && <div className={styles.stackedPanel}>{inspectorContent}</div>}
            </section>
        );
    }

    /** Whether a shown panel is docked at an edge of the map. */
    const covers = (edge: 'left' | 'right' | 'bottom') => {
        const dataCovers = (Object.keys(panels) as DataPanelId[]).some((id) => {
            const dock = panelLayout[id].dock;

            return panels[id] && (edge === 'bottom' ? dock === edge : dock?.endsWith(edge));
        });
        const aiCovers = aiOpen && edge !== 'bottom' && panelLayout.aiEdit.dock?.endsWith(edge);

        return dataCovers || aiCovers || undefined;
    };

    return (
        <section
            ref={panel}
            className={styles.dockedWorkspace}
            style={STATUS_BAR_STYLE}
            aria-label="Data"
        >
            {emptyCard ? (
                <div className={styles.emptyWorkspace}>{emptyCard}</div>
            ) : (
                <div
                    className={`${styles.dataView} ${styles.mapBackdrop}`}
                    data-left={covers('left')}
                    data-right={covers('right')}
                    data-bottom={covers('bottom')}
                    style={
                        {
                            '--records-height': `${panelLayout.dataRecords.size?.height ?? RECORDS_HEIGHT_PX}px`
                        } as CSSProperties
                    }
                >
                    {!panels.dataInspector && <div className={styles.notices}>{notices}</div>}
                    <DataMap
                        ref={map}
                        scale={scale}
                        disabled={data.disabled}
                        move={(id, position) => edit({ kind: 'moveEntity', id, position })}
                        entities={data.model}
                        selectedEntityId={entityId}
                        selectedFieldId={selectedField}
                        problems={data.fieldProblems}
                        selectEntity={choose}
                        selectField={selectField}
                        addField={addFieldTo}
                        renameEntity={(id, name) => edit({ kind: 'renameEntity', id, name })}
                        renameField={(id, name) =>
                            edit({ kind: 'updateField', id, changes: { name } })
                        }
                        reorderFields={(entityId, fieldIds) =>
                            edit({ kind: 'reorderFields', entityId, fieldIds })
                        }
                    />
                </div>
            )}
            <PanelLayout>
                <DockablePanel
                    id="aiEdit"
                    title="AI chat"
                    docking="vertical"
                    visible={aiOpen}
                    onClose={() => actions.closeAiEdit()}
                >
                    <EditWithWords selectedFieldId={selectedField} />
                </DockablePanel>
                <DockablePanel
                    id="dataExplorer"
                    title="Explorer"
                    docking="vertical"
                    visible={data.entities.length === 0 || panels.dataExplorer}
                    onClose={data.entities.length ? () => onClosePanel('dataExplorer') : undefined}
                >
                    {explorerContent}
                </DockablePanel>
                <DockablePanel
                    id="dataRecords"
                    title="Records"
                    docking="both"
                    visible={data.entities.length > 0 && panels.dataRecords}
                    onClose={() => onClosePanel('dataRecords')}
                >
                    {recordsContent}
                </DockablePanel>
                <DockablePanel
                    id="dataInspector"
                    title="Inspector"
                    docking="vertical"
                    visible={data.entities.length > 0 && panels.dataInspector}
                    onClose={() => onClosePanel('dataInspector')}
                >
                    {inspectorContent}
                </DockablePanel>
            </PanelLayout>
            {data.entities.length > 0 && (
                <div
                    className={styles.mapZoom}
                    style={
                        {
                            '--zoom-bottom': 'var(--panel-gap)'
                        } as CSSProperties
                    }
                >
                    {aiButton}
                    <button
                        type="button"
                        className={styles.autoLayout}
                        aria-label="Auto layout"
                        title="Auto layout"
                        disabled={data.disabled || !placed}
                        onClick={() => edit({ kind: 'arrangeEntities' })}
                    >
                        <LayoutGrid aria-hidden size={16} />
                    </button>
                    <ZoomControl
                        label="Map zoom"
                        style={STATIC_ZOOM_STYLE}
                        scale={scale}
                        min={MIN_ZOOM}
                        max={MAX_ZOOM}
                        presets={ZOOM_PRESETS}
                        onZoomIn={() => zoom(scale + ZOOM_STEP)}
                        onZoomOut={() => zoom(scale - ZOOM_STEP)}
                        onChange={zoom}
                        onFit={fit}
                    />
                </div>
            )}
        </section>
    );
}

function EntitySelect({
    label,
    entities,
    value,
    disabled,
    change
}: {
    label: string;
    entities: { id: string; name: string }[];
    value?: string;
    disabled: boolean;
    change: (id: string) => void;
}) {
    return (
        <label>
            {label}
            <select
                value={value ?? ''}
                disabled={disabled}
                onChange={(event) => change(event.target.value)}
            >
                {!entities.some((entity) => entity.id === value) && (
                    <option value={value ?? ''}>Deleted entity</option>
                )}
                {entities.map((entity) => (
                    <option key={entity.id} value={entity.id}>
                        {entity.name}
                    </option>
                ))}
            </select>
        </label>
    );
}

/** Saves the whole list when the field loses focus; a rejected list (duplicates, too long) keeps the draft. */
function OptionsEditor({
    label,
    options,
    disabled,
    save
}: {
    label: string;
    options: string[];
    disabled: boolean;
    save: (options: string[]) => DataEditResult;
}) {
    const initial = options.join('\n');
    const [draft, setDraft] = useState(initial);
    const [problem, setProblem] = useState('');

    return (
        <div className={styles.optionsEditor}>
            <label>
                {label}
                <textarea
                    value={draft}
                    rows={Math.min(6, Math.max(2, options.length))}
                    disabled={disabled}
                    onChange={(event) => setDraft(event.target.value)}
                    onBlur={() => {
                        if (draft !== initial) {
                            const result = save(optionLines(draft));
                            setProblem(result.applied ? '' : result.problem);
                        }
                    }}
                    onKeyDown={(event) => {
                        if (event.key === 'Escape' && draft !== initial) {
                            event.stopPropagation();
                            setDraft(initial);
                            setProblem('');
                        }
                    }}
                />
            </label>
            {problem && <small role="alert">{problem}</small>}
        </div>
    );
}
