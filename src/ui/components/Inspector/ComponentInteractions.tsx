import React, { useEffect, useRef, useState, type FC } from 'react';
import {
    ArrowLeftRight,
    ArrowUpRight,
    Ban,
    Braces,
    Database,
    Eye,
    FileText,
    Info,
    ToggleLeft,
    type LucideIcon
} from 'lucide-react';
import { useActions, useAppState } from 'src/app/hooks';
import { useRoleEditor } from 'src/app/roleHooks';
import type { DataValue } from 'src/app/dataTypes';
import type {
    ActivationAction,
    InteractionSettings,
    RecordFieldAction,
    StateAction
} from 'src/app/types';
import { stateType, withNextPage } from 'src/app/prototypeState';
import { dateInputProps } from 'src/ui/dateInputProps';
import { Icon } from '../Icon';
import {
    PrototypeState,
    PrototypeVisibility,
    StateBindings,
    StateValueInput
} from './PrototypeState';
import { InspectorTable, PropertyGroup } from './PropertyGroup';
import styles from './styles.css';

/** Saves when it loses focus or on Enter: a year being typed is a date too, such as 0002. */
const DateValueInput: FC<{
    value: string;
    label: string;
    disabled: boolean;
    onCommit: (value: string) => void;
}> = ({ value, label, disabled, onCommit }) => {
    const [draft, setDraft] = useState(value);

    return (
        <input
            {...dateInputProps(draft)}
            aria-label={label}
            value={draft}
            disabled={disabled}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
                if (event.key === 'Enter') {
                    event.currentTarget.blur();
                }
            }}
            onBlur={(event) => {
                if (event.target.validity.badInput) {
                    event.target.value = value;
                } else if (draft !== value) {
                    onCommit(draft);
                }
                // A saved value arrives as a new one; a refused or unfinished one goes back.
                setDraft(value);
            }}
        />
    );
};

/** Actions belong to the component or instance, independently of its semantic role. */
export const ComponentInteractions: FC<{
    componentId?: string;
    instanceId?: string;
    actionOnly?: boolean;
}> = ({ componentId, instanceId, actionOnly = false }) => {
    const data = useRoleEditor(componentId, instanceId);
    const { editInteractions, clearBindingFocus, inspectDataField } = useActions();
    const activateTarget = useRef<HTMLSelectElement>(null);
    const focusWrite = useAppState((state) => {
        const request = state.ui.inspector.bindingFocus;

        return Boolean(
            instanceId &&
            request?.kind === 'write' &&
            request.documentId === state.currentDocumentId &&
            request.instanceId === instanceId
        );
    });
    useEffect(() => {
        if (focusWrite) {
            const select = activateTarget.current;
            select?.scrollIntoView({ block: 'center' });
            (select?.disabled ? select.closest('tr') : select)?.focus({ preventScroll: true });
            clearBindingFocus();
        }
    }, [focusWrite, clearBindingFocus]);
    const [refusal, setRefusal] = useState<string>();
    if (!data) {
        return null;
    }
    const update = (settings: InteractionSettings) =>
        setRefusal(
            editInteractions({
                target: instanceId ? 'instance' : 'component',
                id: instanceId ?? componentId!,
                settings
            })
        );
    const stateAction = data.activation?.type === 'state' ? data.activation : undefined;
    const actedState = stateAction && data.states.find((value) => value.id === stateAction.stateId);
    const recordAction = data.activation?.type === 'recordField' ? data.activation : undefined;
    const actedEntity =
        recordAction && data.recordEntities.find((entity) => entity.id === recordAction.entityId);
    const actedField =
        actedEntity && actedEntity.fields.find((field) => field.id === recordAction.fieldId);
    // A field whose type changed no longer offers the change the action makes.
    const recordOffered =
        actedField &&
        (recordAction?.change === 'reset' ||
            (recordAction?.change === 'add'
                ? actedField.type === 'number'
                : recordAction?.change === 'set' && typeof recordAction.value !== 'boolean'
                  ? actedField.type !== 'boolean'
                  : actedField.type === 'boolean'));
    const stateOffered =
        actedState &&
        (stateAction?.change === 'reset' ||
            (stateAction?.change === 'add'
                ? stateType(actedState) === 'number'
                : stateAction?.change === 'set' && typeof stateAction.value !== 'boolean'
                  ? stateType(actedState) !== 'boolean'
                  : stateType(actedState) === 'boolean'));
    const followed = new Set(data.followed ? [data.followed.stateId] : []);
    const visibilityAction =
        data.activation?.type === 'toggleVisibility' ? data.activation : undefined;
    const variantAction = data.activation?.type === 'changeVariant' ? data.activation : undefined;
    const target = data.activation?.screenId;
    const sourceTarget = data.sourceActivation?.screenId;
    const unavailable = target && !data.screens.some((screen) => screen.id === target);
    const trigger = data.settings.role === 'input' ? 'On Enter' : 'On activation';
    const kind: ActionKind | undefined = data.actionInherited
        ? undefined
        : recordAction
          ? 'record'
          : stateAction
            ? stateAction.change === 'toggle'
                ? 'toggle'
                : 'set'
            : visibilityAction
              ? 'visibility'
              : variantAction
                ? 'variant'
                : target
                  ? 'page'
                  : 'none';
    const toggleable = data.states.find(
        (value) => stateType(value) === 'boolean' && !followed.has(value.id)
    );
    const firstState = data.states[0];
    const firstVariant = data.variantTargets.find((item) => item.variants.length > 0);
    const firstRecordEntity = data.recordEntities.find((entity) => entity.fields.length > 0);
    const firstRecordField = firstRecordEntity?.fields[0];
    // Each kind starts at its first target; the pop-up below picks another.
    const defaults: Record<ActionKind, InteractionSettings['activate'] | undefined> = {
        none: null,
        page: data.screens[0] && { type: 'navigate', screenId: data.screens[0].id },
        visibility: data.visibilityTargets[0] && {
            type: 'toggleVisibility',
            instanceId: data.visibilityTargets[0].id
        },
        variant: firstVariant && {
            type: 'changeVariant',
            instanceId: firstVariant.id,
            variantId: firstVariant.variants[0].id
        },
        toggle:
            instanceId && toggleable
                ? { type: 'state', change: 'toggle', stateId: toggleable.id }
                : undefined,
        set:
            instanceId && firstState
                ? {
                      type: 'state',
                      change: 'set',
                      stateId: firstState.id,
                      value: stateType(firstState) === 'boolean' ? true : firstState.initial
                  }
                : undefined,
        record:
            instanceId && firstRecordEntity && firstRecordField
                ? defaultRecordFieldAction(firstRecordEntity.id, firstRecordField)
                : undefined
    };
    const kinds = ACTION_KINDS.filter(
        (item) => instanceId || (item.id !== 'toggle' && item.id !== 'set' && item.id !== 'record')
    );
    const actionDisabled = data.disabled || data.actionFamily !== undefined;

    return (
        <section
            aria-label="Interactions"
            className={styles.interactions}
            data-action-only={actionOnly}
        >
            {!actionOnly && (
                <details className={styles.inspectorHelp}>
                    <summary title="About prototype behavior">
                        <Icon icon={{ component: Info, size: 16 }} />
                        <span className={styles.visuallyHidden}>About prototype behavior</span>
                    </summary>
                    <p>
                        Roles connect exposed properties to controls. Actions run in Preview and
                        Prototype; canvas clicks select and edit.
                    </p>
                    {data.settings.role === 'input' && (
                        <p>
                            Input actions run on Enter. Use the same input identity and Value
                            property across a page’s designs to keep typed input. Each identity must
                            be unique within a design.
                        </p>
                    )}
                    {instanceId && (
                        <p>
                            From source follows the component. Choose it again to restore
                            inheritance.
                        </p>
                    )}
                </details>
            )}
            <InspectorTable>
                <PropertyGroup name="Interactions">
                    <tr tabIndex={actionDisabled ? -1 : undefined}>
                        <td colSpan={2}>
                            <div className={styles.interactionField}>
                                <label htmlFor="activate-target" className={styles.caption}>
                                    {trigger}
                                    {' · '}
                                    <b>
                                        {kind
                                            ? ACTION_KINDS.find((item) => item.id === kind)!.name
                                            : 'From source'}
                                    </b>
                                </label>
                                <div
                                    role="group"
                                    aria-label={`${trigger}: kind of action`}
                                    className={`${styles.segments} ${styles.iconSwitch}`}
                                >
                                    {kinds.map((item) => (
                                        <button
                                            key={item.id}
                                            type="button"
                                            aria-label={item.name}
                                            title={item.name}
                                            aria-pressed={kind === item.id}
                                            disabled={
                                                actionDisabled ||
                                                (kind !== item.id &&
                                                    defaults[item.id] === undefined)
                                            }
                                            onClick={() => {
                                                if (kind !== item.id) {
                                                    update({ activate: defaults[item.id] });
                                                }
                                            }}
                                        >
                                            <Icon icon={{ component: item.icon, size: 16 }} />
                                        </button>
                                    ))}
                                </div>
                                <div className={styles.fieldLinkRow}>
                                    <select
                                        ref={activateTarget}
                                        id="activate-target"
                                        aria-label={`${trigger}: action`}
                                        disabled={actionDisabled}
                                        value={
                                            data.actionInherited
                                                ? 'inherit'
                                                : recordAction
                                                  ? recordFieldChoice(recordAction)
                                                  : stateAction
                                                    ? stateChoice(stateAction)
                                                    : visibilityAction
                                                      ? visibilityChoice(
                                                            visibilityAction.instanceId
                                                        )
                                                      : variantAction
                                                        ? variantChoice(
                                                              variantAction.instanceId,
                                                              variantAction.variantId
                                                          )
                                                        : target
                                                          ? JSON.stringify(target)
                                                          : 'none'
                                        }
                                        onChange={(event) => {
                                            const choice = event.target.value;
                                            if (choice === 'inherit') {
                                                update({});

                                                return;
                                            }
                                            const parsed =
                                                choice === 'none' ? null : JSON.parse(choice);
                                            // Setting a text or number state starts at its initial value.
                                            const state =
                                                parsed?.type === 'state' &&
                                                parsed.change === 'set' &&
                                                parsed.value === undefined
                                                    ? data.states.find(
                                                          (value) => value.id === parsed.stateId
                                                      )
                                                    : undefined;
                                            const recordField =
                                                parsed?.type === 'recordField' &&
                                                parsed.change === 'set' &&
                                                parsed.value === undefined
                                                    ? data.recordEntities
                                                          .find(
                                                              (entity) =>
                                                                  entity.id === parsed.entityId
                                                          )
                                                          ?.fields.find(
                                                              (field) => field.id === parsed.fieldId
                                                          )
                                                    : undefined;
                                            const activate: ActivationAction | null =
                                                parsed === null
                                                    ? null
                                                    : typeof parsed === 'string'
                                                      ? { type: 'navigate', screenId: parsed }
                                                      : parsed.change === 'add' &&
                                                          parsed.amount === undefined
                                                        ? { ...parsed, amount: 1 }
                                                        : state
                                                          ? { ...parsed, value: state.initial }
                                                          : recordField
                                                            ? {
                                                                  ...parsed,
                                                                  value: recordField.initial()
                                                              }
                                                            : parsed;
                                            update({
                                                // Another change of the record still leads on.
                                                activate:
                                                    activate?.type === 'recordField'
                                                        ? withNextPage(
                                                              activate,
                                                              recordAction?.then?.screenId
                                                          )
                                                        : activate
                                            });
                                        }}
                                    >
                                        {instanceId && (
                                            <option value="inherit">
                                                Source:{' '}
                                                {data.sourceActivation?.type === 'toggleVisibility'
                                                    ? 'Toggle visibility'
                                                    : data.sourceActivation?.type === 'state'
                                                      ? 'Change state'
                                                      : data.sourceActivation?.type ===
                                                          'recordField'
                                                        ? 'Change record'
                                                        : data.sourceActivation?.type ===
                                                            'changeVariant'
                                                          ? 'Change variant'
                                                          : sourceTarget
                                                            ? (data.screens.find(
                                                                  (screen) =>
                                                                      screen.id === sourceTarget
                                                              )?.name ?? 'Unavailable page')
                                                            : 'No action'}
                                            </option>
                                        )}
                                        <option value="none">No action</option>
                                        {recordAction && !recordOffered && (
                                            <option value={recordFieldChoice(recordAction)}>
                                                {actedField
                                                    ? 'Unavailable record change'
                                                    : 'Missing record field'}
                                            </option>
                                        )}
                                        {instanceId &&
                                            data.recordEntities.map((entity) => (
                                                <optgroup
                                                    key={entity.id}
                                                    label={`Record: ${entity.name}`}
                                                >
                                                    {entity.fields.flatMap((field) => [
                                                        ...(field.type === 'boolean'
                                                            ? [
                                                                  <option
                                                                      key={`${field.id}-toggle`}
                                                                      value={recordFieldChoice({
                                                                          type: 'recordField',
                                                                          change: 'toggle',
                                                                          entityId: entity.id,
                                                                          fieldId: field.id
                                                                      })}
                                                                  >
                                                                      Toggle {field.name}
                                                                  </option>,
                                                                  ...[true, false].map((value) => (
                                                                      <option
                                                                          key={`${field.id}-${value}`}
                                                                          value={recordFieldChoice({
                                                                              type: 'recordField',
                                                                              change: 'set',
                                                                              entityId: entity.id,
                                                                              fieldId: field.id,
                                                                              value
                                                                          })}
                                                                      >
                                                                          Set {field.name} to{' '}
                                                                          {String(value)}
                                                                      </option>
                                                                  ))
                                                              ]
                                                            : [
                                                                  <option
                                                                      key={`${field.id}-set`}
                                                                      value={JSON.stringify({
                                                                          type: 'recordField',
                                                                          change: 'set',
                                                                          entityId: entity.id,
                                                                          fieldId: field.id
                                                                      })}
                                                                  >
                                                                      Set {field.name} to…
                                                                  </option>,
                                                                  ...(field.type === 'number'
                                                                      ? [
                                                                            <option
                                                                                key={`${field.id}-add`}
                                                                                value={JSON.stringify(
                                                                                    {
                                                                                        type: 'recordField',
                                                                                        change: 'add',
                                                                                        entityId:
                                                                                            entity.id,
                                                                                        fieldId:
                                                                                            field.id
                                                                                    }
                                                                                )}
                                                                            >
                                                                                Add to {field.name}…
                                                                            </option>
                                                                        ]
                                                                      : [])
                                                              ]),
                                                        <option
                                                            key={`${field.id}-reset`}
                                                            value={recordFieldChoice({
                                                                type: 'recordField',
                                                                change: 'reset',
                                                                entityId: entity.id,
                                                                fieldId: field.id
                                                            })}
                                                        >
                                                            Reset {field.name}
                                                        </option>
                                                    ])}
                                                </optgroup>
                                            ))}
                                        {stateAction && !stateOffered && (
                                            <option value={stateChoice(stateAction)}>
                                                {actedState
                                                    ? 'Incompatible state'
                                                    : 'Missing state'}
                                            </option>
                                        )}
                                        {instanceId &&
                                            data.states.some(
                                                (value) =>
                                                    stateType(value) === 'boolean' &&
                                                    !followed.has(value.id)
                                            ) && (
                                                <optgroup label="Toggle state">
                                                    {data.states
                                                        // Toggling the state it follows would hide this control.
                                                        .filter(
                                                            (value) =>
                                                                stateType(value) === 'boolean' &&
                                                                !followed.has(value.id)
                                                        )
                                                        .map((value) => (
                                                            <option
                                                                key={value.id}
                                                                value={stateChoice({
                                                                    type: 'state',
                                                                    change: 'toggle',
                                                                    stateId: value.id
                                                                })}
                                                            >
                                                                Toggle state: {value.name}
                                                            </option>
                                                        ))}
                                                </optgroup>
                                            )}
                                        {instanceId &&
                                            data.states.map((state) => (
                                                <optgroup
                                                    key={state.id}
                                                    label={`Set ${state.name}`}
                                                >
                                                    {stateType(state) === 'boolean' ? (
                                                        [true, false].map((value) => (
                                                            <option
                                                                key={String(value)}
                                                                value={stateChoice({
                                                                    type: 'state',
                                                                    change: 'set',
                                                                    stateId: state.id,
                                                                    value
                                                                })}
                                                            >
                                                                Set {state.name} to {String(value)}
                                                            </option>
                                                        ))
                                                    ) : (
                                                        <>
                                                            <option
                                                                value={JSON.stringify({
                                                                    type: 'state',
                                                                    change: 'set',
                                                                    stateId: state.id
                                                                })}
                                                            >
                                                                Set {state.name} to…
                                                            </option>
                                                            {stateType(state) === 'number' && (
                                                                <option
                                                                    value={JSON.stringify({
                                                                        type: 'state',
                                                                        change: 'add',
                                                                        stateId: state.id
                                                                    })}
                                                                >
                                                                    Add to {state.name}…
                                                                </option>
                                                            )}
                                                        </>
                                                    )}
                                                    <option
                                                        value={stateChoice({
                                                            type: 'state',
                                                            change: 'reset',
                                                            stateId: state.id
                                                        })}
                                                    >
                                                        Reset {state.name}
                                                    </option>
                                                </optgroup>
                                            ))}
                                        {variantAction &&
                                            !data.variantTargets.some(
                                                (item) =>
                                                    item.id === variantAction.instanceId &&
                                                    item.variants.some(
                                                        (variant) =>
                                                            variant.id === variantAction.variantId
                                                    )
                                            ) && (
                                                <option
                                                    value={variantChoice(
                                                        variantAction.instanceId,
                                                        variantAction.variantId
                                                    )}
                                                >
                                                    Unavailable variant
                                                </option>
                                            )}
                                        {visibilityAction &&
                                            !data.visibilityTargets.some(
                                                (item) => item.id === visibilityAction.instanceId
                                            ) && (
                                                <option
                                                    value={visibilityChoice(
                                                        visibilityAction.instanceId
                                                    )}
                                                >
                                                    Unavailable visibility target
                                                </option>
                                            )}
                                        {data.visibilityTargets.length > 0 && (
                                            <optgroup label="Toggle visibility">
                                                {data.visibilityTargets.map((item) => (
                                                    <option
                                                        key={item.id}
                                                        value={visibilityChoice(item.id)}
                                                    >
                                                        Toggle {item.name}
                                                    </option>
                                                ))}
                                            </optgroup>
                                        )}
                                        {data.variantTargets.map((item) => (
                                            <optgroup key={item.id} label={`Change ${item.name}`}>
                                                {item.variants.map((variant) => (
                                                    <option
                                                        key={variant.id}
                                                        value={variantChoice(item.id, variant.id)}
                                                    >
                                                        {item.name} → {variant.name}
                                                    </option>
                                                ))}
                                            </optgroup>
                                        ))}
                                        {unavailable && (
                                            <option value={JSON.stringify(target)}>
                                                Unavailable page
                                            </option>
                                        )}
                                        {data.screens.map((screen) => (
                                            <option
                                                key={screen.id}
                                                value={JSON.stringify(screen.id)}
                                            >
                                                Navigate to {screen.name}
                                            </option>
                                        ))}
                                    </select>
                                    {actedEntity && actedField && (
                                        <button
                                            type="button"
                                            className={styles.fieldJump}
                                            aria-label={`Go to ${actedField.name} in Data`}
                                            title={`Go to ${actedField.name} in Data`}
                                            onClick={() =>
                                                inspectDataField({
                                                    documentId: data.documentId,
                                                    entityId: actedEntity.id,
                                                    fieldId: actedField.id
                                                })
                                            }
                                        >
                                            <ArrowUpRight aria-hidden size={14} />
                                        </button>
                                    )}
                                </div>
                                {(refusal ?? data.recordProblem) && (
                                    <small role="status" className={styles.note}>
                                        {refusal
                                            ? `Not changed. ${refusal}`
                                            : `This action does nothing. ${data.recordProblem}`}
                                    </small>
                                )}
                            </div>
                            {recordAction?.change === 'set' &&
                                actedField &&
                                actedField.type !== 'boolean' &&
                                !data.actionInherited && (
                                    <div className={styles.interactionField}>
                                        <label>
                                            {`Set ${actedField.name} to`}
                                            {actedField.choices ? (
                                                <select
                                                    aria-label={`Value to set ${actedField.name} to`}
                                                    value={
                                                        typeof recordAction.value === 'string'
                                                            ? recordAction.value
                                                            : ''
                                                    }
                                                    disabled={data.disabled}
                                                    onChange={(event) =>
                                                        update({
                                                            activate: {
                                                                ...recordAction,
                                                                value: event.target.value || null
                                                            }
                                                        })
                                                    }
                                                >
                                                    <option value="">Not set</option>
                                                    {actedField.choices.map((choice) => (
                                                        <option
                                                            key={choice.value}
                                                            value={choice.value}
                                                        >
                                                            {choice.label}
                                                        </option>
                                                    ))}
                                                </select>
                                            ) : actedField.type === 'date' ? (
                                                <DateValueInput
                                                    key={String(recordAction.value)}
                                                    value={
                                                        typeof recordAction.value === 'string'
                                                            ? recordAction.value
                                                            : ''
                                                    }
                                                    label={`Value to set ${actedField.name} to`}
                                                    disabled={data.disabled}
                                                    onCommit={(value) =>
                                                        update({
                                                            activate: {
                                                                ...recordAction,
                                                                value: value || null
                                                            }
                                                        })
                                                    }
                                                />
                                            ) : (
                                                <StateValueInput
                                                    type={
                                                        actedField.type === 'number'
                                                            ? 'number'
                                                            : 'text'
                                                    }
                                                    value={
                                                        actedField.type === 'number'
                                                            ? typeof recordAction.value === 'number'
                                                                ? recordAction.value
                                                                : 0
                                                            : typeof recordAction.value === 'string'
                                                              ? recordAction.value
                                                              : ''
                                                    }
                                                    label={`Value to set ${actedField.name} to`}
                                                    disabled={data.disabled}
                                                    onCommit={(value) =>
                                                        update({
                                                            activate: { ...recordAction, value }
                                                        })
                                                    }
                                                />
                                            )}
                                        </label>
                                    </div>
                                )}
                            {recordAction?.change === 'add' &&
                                actedField &&
                                actedField.type === 'number' &&
                                !data.actionInherited && (
                                    <div className={styles.interactionField}>
                                        <label>
                                            {`Add to ${actedField.name}`}
                                            <StateValueInput
                                                type="number"
                                                value={recordAction.amount}
                                                label={`Amount to add to ${actedField.name}`}
                                                disabled={data.disabled}
                                                onCommit={(value) => {
                                                    if (typeof value === 'number') {
                                                        update({
                                                            activate: {
                                                                ...recordAction,
                                                                amount: value
                                                            }
                                                        });
                                                    }
                                                }}
                                            />
                                        </label>
                                    </div>
                                )}
                            {recordAction && !data.actionInherited && instanceId && (
                                <div className={styles.interactionField}>
                                    <label>
                                        On success
                                        <select
                                            aria-label="On success"
                                            value={recordAction.then?.screenId ?? ''}
                                            disabled={data.disabled}
                                            onChange={(event) =>
                                                update({
                                                    activate: withNextPage(
                                                        recordAction,
                                                        event.target.value
                                                    )
                                                })
                                            }
                                        >
                                            <option value="">Stay on this page</option>
                                            {recordAction.then &&
                                                !data.screens.some(
                                                    (screen) =>
                                                        screen.id === recordAction.then?.screenId
                                                ) && (
                                                    <option value={recordAction.then.screenId}>
                                                        Unavailable page
                                                    </option>
                                                )}
                                            {data.screens.map((screen) => (
                                                <option key={screen.id} value={screen.id}>
                                                    Navigate to {screen.name}
                                                </option>
                                            ))}
                                        </select>
                                    </label>
                                </div>
                            )}
                            {stateAction?.change === 'add' &&
                                actedState &&
                                stateType(actedState) === 'number' &&
                                !data.actionInherited && (
                                    <div className={styles.interactionField}>
                                        <label>
                                            {`Add to ${actedState.name}`}
                                            <StateValueInput
                                                type="number"
                                                value={stateAction.amount}
                                                label={`Amount to add to ${actedState.name}`}
                                                disabled={data.disabled}
                                                onCommit={(value) => {
                                                    if (typeof value === 'number') {
                                                        update({
                                                            activate: {
                                                                ...stateAction,
                                                                amount: value
                                                            }
                                                        });
                                                    }
                                                }}
                                            />
                                        </label>
                                    </div>
                                )}
                            {stateAction?.change === 'set' &&
                                actedState &&
                                stateType(actedState) !== 'boolean' &&
                                !data.actionInherited && (
                                    <div className={styles.interactionField}>
                                        <label>
                                            {`Set ${actedState.name} to`}
                                            <StateValueInput
                                                type={stateType(actedState)}
                                                value={stateAction.value}
                                                label={`Value to set ${actedState.name} to`}
                                                disabled={data.disabled}
                                                onCommit={(value) =>
                                                    update({ activate: { ...stateAction, value } })
                                                }
                                            />
                                        </label>
                                    </div>
                                )}
                        </td>
                    </tr>
                    {!actionOnly && instanceId && data.prototypeVisible !== undefined && (
                        <tr>
                            <td colSpan={2}>
                                <PrototypeVisibility
                                    instanceId={instanceId}
                                    visible={data.prototypeVisible}
                                    condition={data.visibleWhen}
                                    text={data.visibilityText}
                                    problems={data.visibilityProblems}
                                    values={data.states}
                                    blocked={data.blockedStateIds}
                                    disabled={data.disabled}
                                />
                            </td>
                        </tr>
                    )}
                    {!actionOnly &&
                        instanceId &&
                        data.states.length > 0 &&
                        data.stateProperties.length > 0 && (
                            <tr>
                                <td colSpan={2}>
                                    <StateBindings
                                        instanceId={instanceId}
                                        properties={data.stateProperties}
                                        values={data.states}
                                        disabled={data.disabled}
                                    />
                                </td>
                            </tr>
                        )}
                    {(data.actionFamily !== undefined || unavailable) && (
                        <tr className={styles.footnote}>
                            <td colSpan={2}>
                                <small className={styles.frameHint}>
                                    {data.actionFamily !== undefined &&
                                        `Action managed by ${data.actionFamily}. `}
                                    {unavailable &&
                                        'Choose an available page to restore navigation.'}
                                </small>
                            </td>
                        </tr>
                    )}
                </PropertyGroup>
            </InspectorTable>
            {!actionOnly && instanceId && data.prototypeVisible !== undefined && (
                <PrototypeState values={data.states} disabled={data.disabled} />
            )}
        </section>
    );
};

type ActionKind = 'none' | 'page' | 'visibility' | 'variant' | 'toggle' | 'set' | 'record';

const ACTION_KINDS: { id: ActionKind; name: string; icon: LucideIcon }[] = [
    { id: 'none', name: 'No action', icon: Ban },
    { id: 'page', name: 'Go to page', icon: FileText },
    { id: 'visibility', name: 'Show or hide', icon: Eye },
    { id: 'variant', name: 'Change variant', icon: ArrowLeftRight },
    { id: 'toggle', name: 'Toggle state', icon: ToggleLeft },
    { id: 'set', name: 'Set state', icon: Braces },
    { id: 'record', name: 'Change record', icon: Database }
];

function defaultRecordFieldAction(
    entityId: string,
    field: { id: string; type: string; initial: () => DataValue }
): RecordFieldAction {
    if (field.type === 'boolean') {
        return { type: 'recordField', change: 'toggle', entityId, fieldId: field.id };
    }

    return {
        type: 'recordField',
        change: 'set',
        entityId,
        fieldId: field.id,
        value: field.initial()
    };
}

function recordFieldChoice(action: RecordFieldAction) {
    return JSON.stringify({
        type: action.type,
        change: action.change,
        entityId: action.entityId,
        fieldId: action.fieldId,
        ...(action.change === 'set' && typeof action.value === 'boolean'
            ? { value: action.value }
            : {})
    });
}

/** One spelling per action, whatever order a stored action's keys are in. */
function variantChoice(instanceId: string, variantId: string) {
    return JSON.stringify({ type: 'changeVariant', instanceId, variantId });
}

function visibilityChoice(instanceId: string) {
    return JSON.stringify({ type: 'toggleVisibility', instanceId });
}

/** Setting a text or number state is one choice, whatever value it sets. */
function stateChoice(action: StateAction) {
    return JSON.stringify({
        type: action.type,
        change: action.change,
        stateId: action.stateId,
        ...(action.change === 'set' && typeof action.value === 'boolean'
            ? { value: action.value }
            : {})
    });
}
