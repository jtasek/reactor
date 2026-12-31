import React, { useEffect, useRef, useState } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { useActions, useAppState } from 'src/app/hooks';
import { isReadOnly } from 'src/app/documentAccess';
import { isShapeLocked } from 'src/app/utils';
import {
    dataListProblems,
    DEFAULT_LIST_GAP,
    listFieldOptions,
    resolveListField
} from 'src/app/dataLists';
import { dataRecords } from 'src/app/data';
import type { DataList as ListBinding } from 'src/app/dataTypes';
import { InspectorTable, PropertyGroup } from './PropertyGroup';
import { instanceComponent } from 'src/app/componentSource';
import styles from './styles.css';

/** A component instance supplies the item artwork; bindings never alter its source. */
export function DataList({ instanceId }: { instanceId: string }) {
    const { editData, clearBindingFocus, inspectDataField } = useActions();
    const target = useRef<HTMLSelectElement>(null);
    const focusProperty = useAppState((state) => {
        const request = state.ui.inspector.bindingFocus;

        return request?.kind === 'read' &&
            request.documentId === state.currentDocumentId &&
            request.instanceId === instanceId
            ? request.propertyId
            : undefined;
    });
    useEffect(() => {
        if (focusProperty) {
            const select = target.current;
            select?.scrollIntoView({ block: 'center' });
            (select?.disabled ? select.closest('tr') : select)?.focus({ preventScroll: true });
            clearBindingFocus();
        }
    }, [focusProperty, clearBindingFocus]);
    const [problem, setProblem] = useState('');
    const data = useAppState((state) => {
        const document = state.currentDocument;
        const instance = document.shapes[instanceId];
        if (instance?.type !== 'instance') {
            return null;
        }
        // The selected variant's properties, the same ones Prototype maps.
        const component = instanceComponent(document, instance);
        const list = instance.dataList;
        const props = component?.props ?? [];
        const propIds = new Set([
            ...props.map((prop) => prop.id),
            ...Object.keys(list?.fields ?? {})
        ]);

        return {
            documentId: document.id,
            template: component?.name ?? 'Missing component',
            list: list ? { ...list, fields: { ...list.fields } } : undefined,
            entities: Object.values(document.dataEntities).map(({ id, name }) => ({ id, name })),
            count: list ? dataRecords(document, list.entityId).length : 0,
            properties: [...propIds].map((id) => {
                const ref = list?.fields[id];
                const resolved =
                    list && ref ? resolveListField(document, list.entityId, ref) : undefined;

                return {
                    id,
                    label:
                        props.find((prop) => prop.id === id)?.label ?? `Unavailable property ${id}`,
                    fields: list ? listFieldOptions(document, instance, list.entityId, id) : [],
                    target: resolved
                        ? {
                              entityId: resolved.field.entityId,
                              fieldId: resolved.field.id,
                              name: resolved.field.name
                          }
                        : undefined
                };
            }),
            problems: list ? dataListProblems(document, instance, list) : [],
            disabled:
                !component ||
                document.locked ||
                isReadOnly(state) ||
                isShapeLocked(document, instanceId) ||
                state.events.pointer.gesture.kind !== 'idle' ||
                Boolean(state.resetDocumentId)
        };
    });
    if (!data) {
        return null;
    }
    const update = (list: ListBinding | null) => {
        const result = editData({ kind: 'setList', documentId: data.documentId, instanceId, list });
        setProblem(result.applied ? '' : result.problem);
    };

    return (
        <section aria-label="Data binding" className={styles.dataList}>
            <InspectorTable>
                <PropertyGroup name="Data binding">
                    <tr>
                        <th scope="row">
                            <label htmlFor="list-entity">Entity</label>
                        </th>
                        <td>
                            <select
                                id="list-entity"
                                value={data.list?.entityId ?? ''}
                                disabled={data.disabled}
                                onChange={(event) =>
                                    update(
                                        event.target.value
                                            ? {
                                                  mode: data.list?.mode,
                                                  entityId: event.target.value,
                                                  fields: {},
                                                  gap: data.list?.gap ?? DEFAULT_LIST_GAP
                                              }
                                            : null
                                    )
                                }
                            >
                                <option value="">No data binding</option>
                                {data.list &&
                                    !data.entities.some(
                                        (entity) => entity.id === data.list!.entityId
                                    ) && (
                                        <option value={data.list.entityId}>
                                            Unavailable entity
                                        </option>
                                    )}
                                {data.entities.map((entity) => (
                                    <option key={entity.id} value={entity.id}>
                                        {entity.name}
                                    </option>
                                ))}
                            </select>
                        </td>
                    </tr>
                    {data.list && (
                        <>
                            <tr>
                                <th scope="row">
                                    <label htmlFor="list-mode">Show</label>
                                </th>
                                <td>
                                    <select
                                        id="list-mode"
                                        value={data.list.mode ?? 'list'}
                                        disabled={data.disabled}
                                        onChange={(event) =>
                                            update({
                                                ...data.list!,
                                                mode:
                                                    event.target.value === 'record'
                                                        ? 'record'
                                                        : undefined
                                            })
                                        }
                                    >
                                        <option value="list">Repeated list</option>
                                        <option value="record">Selected record</option>
                                    </select>
                                </td>
                            </tr>
                            <tr>
                                <th scope="row">Component</th>
                                <td>{data.template}</td>
                            </tr>
                            {data.list.mode !== 'record' && (
                                <tr>
                                    <th scope="row">
                                        <label htmlFor="list-gap">Item gap</label>
                                    </th>
                                    <td>
                                        <input
                                            id="list-gap"
                                            key={data.list.gap}
                                            type="number"
                                            min="0"
                                            defaultValue={data.list.gap}
                                            disabled={data.disabled}
                                            onBlur={(event) => {
                                                const gap = Number(event.target.value);
                                                if (
                                                    !event.target.value.trim() ||
                                                    !Number.isFinite(gap) ||
                                                    gap < 0
                                                ) {
                                                    event.target.value = String(data.list!.gap);
                                                    setProblem(
                                                        'Item gap must be a non-negative number.'
                                                    );

                                                    return;
                                                }
                                                if (gap !== data.list!.gap) {
                                                    update({ ...data.list!, gap });
                                                }
                                            }}
                                            onKeyDown={(event) => {
                                                if (event.key === 'Enter') {
                                                    event.currentTarget.blur();
                                                }
                                            }}
                                        />
                                    </td>
                                </tr>
                            )}
                            {data.properties.map((prop) => {
                                const value = data.list!.fields[prop.id] ?? '';

                                return (
                                    <tr key={prop.id} tabIndex={data.disabled ? -1 : undefined}>
                                        <th scope="row">
                                            <label htmlFor={`list-${prop.id}`}>{prop.label}</label>
                                        </th>
                                        <td>
                                            <div className={styles.fieldLinkRow}>
                                                <select
                                                    ref={
                                                        prop.id === focusProperty
                                                            ? target
                                                            : undefined
                                                    }
                                                    id={`list-${prop.id}`}
                                                    aria-label={`Data field for ${prop.label}`}
                                                    value={value}
                                                    disabled={data.disabled}
                                                    onChange={(event) => {
                                                        const fields = { ...data.list!.fields };
                                                        if (event.target.value) {
                                                            fields[prop.id] = event.target.value;
                                                        } else {
                                                            delete fields[prop.id];
                                                        }
                                                        update({ ...data.list!, fields });
                                                    }}
                                                >
                                                    <option value="">Use template value</option>
                                                    {value &&
                                                        !prop.fields.some(
                                                            (field) => field.id === value
                                                        ) && (
                                                            <option value={value}>
                                                                Unavailable or incompatible field
                                                            </option>
                                                        )}
                                                    {prop.fields.map((field) => (
                                                        <option key={field.id} value={field.id}>
                                                            {field.name}
                                                        </option>
                                                    ))}
                                                </select>
                                                {prop.target && (
                                                    <button
                                                        type="button"
                                                        className={styles.fieldJump}
                                                        aria-label={`Go to ${prop.target.name} in Data`}
                                                        title={`Go to ${prop.target.name} in Data`}
                                                        onClick={() =>
                                                            inspectDataField({
                                                                documentId: data.documentId,
                                                                entityId: prop.target!.entityId,
                                                                fieldId: prop.target!.fieldId
                                                            })
                                                        }
                                                    >
                                                        <ArrowUpRight aria-hidden size={14} />
                                                    </button>
                                                )}
                                            </div>
                                        </td>
                                    </tr>
                                );
                            })}
                        </>
                    )}
                </PropertyGroup>
            </InspectorTable>
            {!data.entities.length && <p>Add an entity and sample records in Data first.</p>}
            {data.list && (
                <p>
                    {data.list.mode === 'record'
                        ? 'Shows the record opened from a list in Prototype. Without a selected record, shows the component values.'
                        : `${data.count} items in Prototype. Set an Activate action to open a detail page with the clicked record.`}
                </p>
            )}
            {data.list && !data.properties.length && (
                <p>Expose component properties to connect fields.</p>
            )}
            {[...data.problems, ...(problem ? [problem] : [])].map((text, index) => (
                <p role="status" key={index}>
                    {text}
                </p>
            ))}
        </section>
    );
}
