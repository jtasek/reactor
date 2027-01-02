import type {
    AddEntity,
    AddRecords,
    NewDataRecord,
    AddFrame,
    UpdateFrame,
    AddGroup,
    AddShape,
    AddVariable,
    DeleteGroup,
    DeleteShapes,
    DeleteVariable,
    UpdateShape,
    UpdateVariable
} from 'src/app/operations';
import { readDataList, readEntity, readInteractions } from 'src/app/services/documentStorage';
import { readCopiedShape } from 'src/app/services/clipboardStorage';
import type { ActivationAction } from 'src/app/types';
import { isVariableType } from 'src/app/variables';
import { screenOperations } from 'src/app/screenAuthoring';
import { readScreenComposition } from './composition';

/** The operations a model may propose. */
export type ProposedOperation =
    | AddEntity
    | AddRecords
    | AddFrame
    | UpdateFrame
    | AddVariable
    | AddShape
    | AddGroup
    | UpdateVariable
    | DeleteVariable
    | UpdateShape
    | DeleteShapes
    | DeleteGroup;

function fields(value: unknown, what: string): Record<string, unknown> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error(`${what} is not an object.`);
    }

    return value as Record<string, unknown>;
}

function text(value: unknown, what: string) {
    if (typeof value !== 'string' || value.length === 0) {
        throw new Error(`${what} is not text.`);
    }

    return value;
}

function list(value: unknown, what: string, each: string) {
    if (!Array.isArray(value)) {
        throw new Error(`${what} are not a list.`);
    }

    return value.map((item) => text(item, each));
}

/** The graph spells out list mode. Saved bindings omit it for repeated rows. */
function bindingInput(value: unknown) {
    const binding = fields(value, 'Its data binding');

    return binding.mode === 'list' ? { ...binding, mode: undefined } : binding;
}

/** Values are checked against their fields when the batch is staged. */
function records(value: unknown): NewDataRecord[] {
    if (!Array.isArray(value) || value.length === 0) {
        throw new Error('Its records are not a list of one or more.');
    }

    return value.map((item) => {
        const record = fields(item, 'A record');
        const values = fields(record.values, 'Its values');

        return {
            ...(record.key === undefined ? {} : { key: text(record.key, 'Its key') }),
            values: Object.fromEntries(
                Object.entries(values).map(([field, value]) => {
                    if (
                        value !== null &&
                        typeof value !== 'string' &&
                        typeof value !== 'boolean' &&
                        !(typeof value === 'number' && Number.isFinite(value))
                    ) {
                        throw new Error(
                            `The value of ${field} is not text, a number or a boolean.`
                        );
                    }

                    return [field, value];
                })
            )
        };
    });
}

/** Check IDs against what the assistant could inspect. The batch also checks the live document. */
function checkActionScope(
    control: string,
    action: ActivationAction | null | undefined,
    context: object
) {
    const { graph, data, flow, shapes } = context as {
        graph?: { recordTargets: Record<string, string[]> };
        data?: Record<string, { fields: object }>;
        flow?: { screens: Record<string, { controls: object }> };
        shapes?: Record<string, { type: string }>;
    };
    const screens = flow?.screens ?? {};
    if (action?.type === 'recordField') {
        if (!graph?.recordTargets[control]?.includes(action.entityId)) {
            throw new Error('This control has no current record of that entity.');
        }
        if (!Object.hasOwn(data?.[action.entityId]?.fields ?? {}, action.fieldId)) {
            throw new Error('Choose a field of the current record.');
        }
        if (action.then && !Object.hasOwn(screens, action.then.screenId)) {
            throw new Error('Choose an available page to open after the change.');
        }
    } else if (
        shapes?.[control]?.type !== 'instance' &&
        !Object.values(screens).some(({ controls }) => Object.hasOwn(controls, control))
    ) {
        throw new Error('Choose a control in the current scope.');
    }
}

export function readOperation(value: unknown): ProposedOperation {
    return readScopedOperation(value);
}

/** Reads one proposed tool call as an operation `applyOperations` takes. */
export function readScopedOperation(value: unknown, context?: object): ProposedOperation {
    const operation = fields(value, 'The operation');

    switch (operation.op) {
        case 'addEntity': {
            if (!Array.isArray(operation.fields)) {
                throw new Error('Its fields are not a list.');
            }

            return {
                op: 'addEntity',
                key: text(operation.key, 'Its key'),
                name: text(operation.name, 'Its name'),
                fields: operation.fields.map((value) => {
                    const field = fields(value, 'A field');
                    const type = text(field.type, 'Its type');
                    if (
                        !['text', 'number', 'boolean', 'date', 'choice', 'reference'].includes(type)
                    ) {
                        throw new Error(`${type} is not a type of field.`);
                    }

                    return {
                        key: text(field.key, 'Its key'),
                        name: text(field.name, 'Its name'),
                        type: type as AddEntity['fields'][number]['type'],
                        required: field.required === true,
                        ...(field.options === undefined
                            ? {}
                            : { options: list(field.options, 'Its options', 'An option') }),
                        ...(field.targetEntity === undefined
                            ? {}
                            : { targetEntity: text(field.targetEntity, 'Its target entity') })
                    };
                }),
                ...(operation.labelField === undefined
                    ? {}
                    : { labelField: text(operation.labelField, 'Its label field') }),
                ...(operation.records === undefined ? {} : { records: records(operation.records) })
            };
        }
        case 'addRecords':
            return {
                op: 'addRecords',
                entity: text(operation.entity, 'Its entity'),
                records: records(operation.records)
            };
        case 'addFrame': {
            const frame = fields(operation.frame, 'Its frame');
            const key = text(operation.key, 'Its key');
            const input = readEntity('frames', {
                visible: true,
                locked: false,
                ...frame,
                id: key
            });

            const { id, ...frameInput } = input;

            return { op: 'addFrame', key: id, frame: frameInput };
        }
        case 'updateFrame':
            return {
                op: 'updateFrame',
                frame: text(operation.frame, 'Its frame'),
                changes: fields(operation.changes, 'Its changes')
            };
        case 'addVariable': {
            const type = text(operation.type, 'Its type');

            if (!isVariableType(type)) {
                throw new Error(`${type} is not a type of variable.`);
            }

            return {
                op: 'addVariable',
                key: text(operation.key, 'Its key'),
                name: text(operation.name, 'Its name'),
                type,
                value: operation.value,
                ...(operation.dimensionId === undefined
                    ? {}
                    : { dimensionId: text(operation.dimensionId, 'Its dimension') }),
                ...(operation.modeValues === undefined
                    ? {}
                    : {
                          modeValues: Object.fromEntries(
                              Object.entries(fields(operation.modeValues, 'Its mode values')).map(
                                  ([id, value]) => [
                                      id,
                                      typeof value === 'number' && Number.isFinite(value)
                                          ? value
                                          : text(value, 'A mode value')
                                  ]
                              )
                          )
                      }),
                ...(operation.darkValue === undefined
                    ? {}
                    : { darkValue: text(operation.darkValue, 'Its Dark value') }),
                ...(operation.alias === undefined
                    ? {}
                    : { alias: text(operation.alias, 'Its source') })
            };
        }
        case 'addShape': {
            const shape = fields(operation.shape, 'Its shape');

            if ('interactions' in shape) {
                throw new Error('Use setAction on an existing control to change its action.');
            }
            if (shape.type === 'image') {
                throw new Error('An image cannot be added this way.');
            }

            const input = readCopiedShape({
                name: '',
                ...shape,
                ...(shape.dataList === undefined ? {} : { dataList: bindingInput(shape.dataList) })
            });

            if (shape.parentFrameId !== undefined) {
                input.parentFrameId = text(shape.parentFrameId, 'Its parent frame');
            }

            // Named by the store, as a tool names what it draws.
            if (shape.name === undefined) {
                delete input.name;
            }

            return { op: 'addShape', key: text(operation.key, 'Its key'), shape: input };
        }
        case 'addGroup':
            return {
                op: 'addGroup',
                name: text(operation.name, 'Its name'),
                rotation:
                    typeof operation.rotation === 'number' && Number.isFinite(operation.rotation)
                        ? operation.rotation
                        : 0,
                shapes: list(operation.shapes, 'Its shapes', 'A shape')
            };
        case 'updateVariable':
            return {
                op: 'updateVariable',
                variable: text(operation.variable, 'Its variable'),
                ...(operation.name === undefined ? {} : { name: text(operation.name, 'Its name') }),
                ...(operation.value === undefined ? {} : { value: operation.value }),
                ...(operation.dimensionId === undefined
                    ? {}
                    : {
                          dimensionId:
                              operation.dimensionId === null
                                  ? null
                                  : text(operation.dimensionId, 'Its dimension')
                      }),
                ...(operation.modeValues === undefined
                    ? {}
                    : {
                          modeValues: Object.fromEntries(
                              Object.entries(fields(operation.modeValues, 'Its mode values')).map(
                                  ([id, value]) => [
                                      id,
                                      value === null ||
                                      (typeof value === 'number' && Number.isFinite(value))
                                          ? value
                                          : text(value, 'A mode value')
                                  ]
                              )
                          )
                      }),
                ...(operation.darkValue === undefined
                    ? {}
                    : {
                          darkValue:
                              operation.darkValue === null
                                  ? null
                                  : text(operation.darkValue, 'Its Dark value')
                      }),
                ...(operation.alias === undefined
                    ? {}
                    : {
                          alias:
                              operation.alias === null ? null : text(operation.alias, 'Its source')
                      })
            };
        case 'deleteVariable':
            return { op: 'deleteVariable', variable: text(operation.variable, 'Its variable') };
        case 'updateShape': {
            const changes = { ...fields(operation.changes, 'Its changes') };

            if ('interactions' in changes) {
                throw new Error('Use setAction to change a control’s action.');
            }
            if (changes.bindings !== undefined) {
                Object.values(fields(changes.bindings, 'Its bindings')).forEach((variable) =>
                    text(variable, 'A variable')
                );
            }

            if (changes.dataList !== undefined && changes.dataList !== null) {
                changes.dataList = readDataList(bindingInput(changes.dataList));
            }

            // Checked against the shape it changes, which the document holds.
            return { op: 'updateShape', shape: text(operation.shape, 'Its shape'), changes };
        }
        case 'setAction': {
            const { control, action } = operation;
            if (
                action === undefined ||
                Object.keys(operation).some(
                    (key) => key !== 'op' && key !== 'control' && key !== 'action'
                )
            ) {
                throw new Error('setAction needs only a control and an explicit action or null.');
            }
            const shape = text(control, 'Its control');
            const interactions = readInteractions({ activate: action });
            const { activate } = interactions;
            if (
                activate &&
                Object.keys(fields(action, 'Its action')).some(
                    (key) => !Object.hasOwn(activate, key)
                )
            ) {
                throw new Error(
                    'Unexpected field in the action. Only a record change can have a next page.'
                );
            }
            if (context) {
                checkActionScope(shape, activate, context);
            }

            return { op: 'updateShape', shape, changes: { interactions } };
        }
        case 'deleteShapes':
            return { op: 'deleteShapes', shapes: list(operation.shapes, 'Its shapes', 'A shape') };
        case 'deleteGroup':
            return { op: 'deleteGroup', group: text(operation.group, 'Its group') };
        default:
            throw new Error(`${String(operation.op)} is not an operation.`);
    }
}

/** A screen authoring tool expands to ordinary operations before validation or acceptance. */
export function readOperations(
    value: unknown,
    reservedKeys: Iterable<string> = [],
    context?: object
): ProposedOperation[] {
    const operation = fields(value, 'The operation');
    if (operation.op === 'composeScreen') {
        return readScreenComposition(value, context ?? {}, reservedKeys);
    }
    if (operation.op !== 'addScreen') {
        return [readScopedOperation(value, context)];
    }
    const key = text(operation.key, 'Its key');
    const screen = fields(operation.screen, 'Its screen');
    const shapes = operation.shapes;
    const maxShapes = 100;
    if (!Array.isArray(shapes) || shapes.length === 0 || shapes.length > maxShapes) {
        throw new Error(`A screen needs between 1 and ${maxShapes} artwork records.`);
    }

    const frame = readOperation({
        op: 'addFrame',
        key,
        frame: { ...screen, kind: 'screen' }
    }) as AddFrame;
    const artwork = shapes.map((value) => {
        const item = fields(value, 'Its artwork record');
        const shape = fields(item.shape, 'Its artwork shape');
        if (shape.parentFrameId !== undefined && shape.parentFrameId !== key) {
            throw new Error('Included artwork must belong to this screen, not another frame.');
        }

        return readOperation({
            op: 'addShape',
            key: item.key,
            shape: { ...shape, parentFrameId: key }
        }) as AddShape;
    });

    return screenOperations(frame, artwork, reservedKeys);
}
