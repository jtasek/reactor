import type {
    DataEntity,
    DataField,
    DataRecord,
    DataType,
    DataValue,
    DataList,
    DataRule
} from '../dataTypes';
import { MAX_CONDITION_TEXT, readConditionTree, type Condition } from '../../shared/conditions';
import { extractScreenViews } from '../screenViewMigration';
import { BORDER_STYLES } from '../boxModel';
import { frameParents } from '../frameState';
import { readPackageIdentity } from '../packageIdentity';
import { readDimension, legacyTheme } from '../variableModes';
import type {
    Application,
    PrototypeValue,
    StateValue,
    Camera,
    Document,
    Shape,
    TextAlign,
    TextSizingMode,
    ImageFit,
    ConstraintAxis,
    Constraints,
    Path,
    PathPoint,
    Point,
    Size,
    Group,
    Layer,
    Component,
    Guide,
    Variable,
    VariableDimension,
    Frame
} from '../types';
import { createDocument } from '../factories';
import { orderAbove, resolveDrawOrderTies, validDrawOrder } from '../drawOrder';
import { isFillableShape, isHexColor, isStrokedShape } from '../utils';
import { buildVariable, isVariableType } from '../variables';
import { repairComponents } from '../componentRepair';
import { SCHEMA_VERSION } from '../../shared/schemaVersion';

export { SCHEMA_VERSION };
export const PERSISTENCE_KEY = 'reactor';
export const MIN_FRAME_SIZE = 1;
export const RUNTIME_FIELDS = new Set([
    'selectedFrameId',
    'frameStates',
    'frameLayout',
    'contextualGeometry',
    'screenViewGeometry',
    'bounds',
    'projectedSource',
    'layoutSize',
    'textLayout',
    'selected',
    'sourceOnlyShapesIds',
    'componentMembersIds',
    'containerStates',
    'hasHiddenItems',
    'shapeSelection'
]);
export const COLLECTIONS = [
    'shapes',
    'frames',
    'groups',
    'layers',
    'components',
    'guides',
    'variables',
    'dimensions',
    'prototypeBooleans',
    'dataEntities',
    'dataFields',
    'dataRecords',
    'dataRules'
] as const;

export type Collection = (typeof COLLECTIONS)[number];

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** A shape's durable fields: runtime-only state is omitted. */
type ShapeData = DistributiveOmit<Shape, 'selected' | 'bounds'>;
type MemberData = Group & { parentId?: string };
type LayerData = Layer;
type ComponentData = Omit<Component, 'sourceShapes'> & {
    sourceShapes?: Record<string, ShapeData | Shape>;
};
type GuideData = Guide;

/** A document's durable fields, without its entities and its per-device camera. */
export type DocumentFields = Pick<
    Document,
    | 'id'
    | 'author'
    | 'createdBy'
    | 'modifiedBy'
    | 'name'
    | 'description'
    | 'template'
    | 'locked'
    | 'grid'
    | 'tags'
    | 'tagTones'
> & {
    created: string;
    modified: string;
    deleted?: string;
};

/** The durable form of each kind of entity a document holds. */
export interface SavedEntities {
    prototypeBooleans: PrototypeValue;
    dataEntities: DataEntity;
    dataFields: DataField;
    dataRecords: DataRecord;
    dataRules: DataRule;
    frames: Frame;
    shapes: ShapeData;
    groups: MemberData;
    layers: LayerData;
    components: ComponentData;
    guides: GuideData;
    variables: Variable;
    dimensions: VariableDimension;
}

type DocumentData = DocumentFields &
    Pick<Document, 'camera'> & { [C in Collection]: Record<string, SavedEntities[C]> };

/** Whether an entity exists, for dropping references to ones that do not. */
export type Exists = (
    collection: 'shapes' | 'components' | 'variables' | 'frames' | 'layers',
    id: string
) => boolean;
export interface PersistedState {
    version: number;
    currentDocumentId: string;
    documents: Record<string, DocumentData>;
}

export function record(value: unknown): Record<string, unknown> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error('Expected an object');
    }

    return value as Record<string, unknown>;
}

export function text(value: unknown): string {
    if (typeof value !== 'string') {
        throw new Error('Expected text');
    }

    return value;
}

function id(value: unknown): string {
    const result = text(value);

    if (!result || ['__proto__', 'constructor', 'prototype'].includes(result)) {
        throw new Error('Invalid ID');
    }

    return result;
}

export function number(value: unknown, minimum = -Infinity): number {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < minimum) {
        throw new Error('Invalid number');
    }

    return value;
}

function color(value: unknown): string {
    const result = text(value);

    if (!isHexColor(result)) {
        throw new Error('Invalid color');
    }

    return result;
}

/** A number from 0 to 1. */
function fraction(value: unknown): number {
    const result = number(value, 0);

    if (result > 1) {
        throw new Error('Invalid fraction');
    }

    return result;
}

function positive(value: unknown): number {
    const result = number(value, 0);

    if (result === 0) {
        throw new Error('Expected positive number');
    }

    return result;
}

function bool(value: unknown): boolean {
    if (typeof value !== 'boolean') {
        throw new Error('Expected boolean');
    }

    return value;
}

function date(value: unknown): string {
    const result = value instanceof Date ? value : new Date(text(value));

    if (!Number.isFinite(result.getTime())) {
        throw new Error('Invalid date');
    }

    return result.toISOString();
}

function point(value: unknown): Point {
    const p = record(value);

    return { x: number(p.x), y: number(p.y) };
}

function pathPoint(value: unknown): PathPoint {
    const p = record(value);

    return {
        ...point(p),
        ...(p.in !== undefined && { in: point(p.in) }),
        ...(p.out !== undefined && { out: point(p.out) })
    };
}

function size(value: unknown): Size {
    const s = record(value);

    return { width: number(s.width, 0), height: number(s.height, 0) };
}

/** Picked tag tones by name, checked where they are shown; none when absent. */
function tones(value: unknown): Record<string, string> {
    if (value === undefined) {
        return {};
    }

    return Object.fromEntries(
        Object.entries(record(value)).filter(
            (entry): entry is [string, string] => typeof entry[1] === 'string'
        )
    );
}

export function list<T>(value: unknown, read: (item: unknown) => T): T[] {
    if (!Array.isArray(value)) {
        throw new Error('Expected array');
    }

    return value.map(read);
}

function table<T extends { id: string }>(
    value: unknown,
    read: (item: unknown) => T
): Record<string, T> {
    return Object.fromEntries(
        Object.entries(record(value)).map(([key, item]) => {
            const result = read(item);

            if (id(key) !== result.id) {
                throw new Error('Table key does not match ID');
            }

            return [key, result];
        })
    );
}

function entity(value: unknown) {
    const e = record(value);

    return { id: id(e.id), name: text(e.name), locked: bool(e.locked), visible: bool(e.visible) };
}

function readLayer(value: unknown): LayerData {
    const l = record(value);

    return {
        ...entity(value),
        order: validDrawOrder(l.order) ?? '',
        ...(l.color === undefined ? {} : { color: color(l.color) }),
        ...(l.opacity === undefined ? {} : { opacity: fraction(l.opacity) })
    };
}

function readOrderedLayer(value: unknown): LayerData {
    const layer = readLayer(value);

    if (!layer.order) {
        throw new Error('Expected a layer order');
    }

    return layer;
}

function readLayers(value: unknown): Record<string, LayerData> {
    const unordered: LayerData[] = [];
    const layers = table(value, (item) => {
        const layer = readLayer(item);

        if (!layer.order) {
            unordered.push(layer);
        }

        return layer;
    });
    const ordered = Object.values(layers).filter(({ order }) => order);
    let above = ordered.reduce<string | null>(
        (highest, { order }) => (highest === null || order > highest ? order : highest),
        null
    );

    unordered.forEach((layer) => {
        above = orderAbove(above);
        layer.order = above;
    });

    resolveDrawOrderTies(Object.values(layers));

    return layers;
}

function readMember(value: unknown): MemberData {
    const m = record(value);

    return {
        ...entity(value),
        shapesIds: list(m.shapesIds, id),
        ...(m.parentId === undefined ? {} : { parentId: id(m.parentId) }),
        ...(m.rotation === undefined ? {} : { rotation: number(m.rotation) })
    };
}

function readResponsiveVariants(value: unknown): NonNullable<Component['responsiveVariants']> {
    const settings = record(value);
    if (settings.source !== 'screen' && settings.source !== 'parent') {
        throw new Error('Invalid responsive variant width source');
    }
    const rules = list(settings.rules, (entry) => {
        const rule = record(entry);

        return { minWidth: number(rule.minWidth, 0), variantId: id(rule.variantId) };
    });
    if (new Set(rules.map((rule) => rule.minWidth)).size !== rules.length) {
        throw new Error('Duplicate responsive variant thresholds');
    }

    return { source: settings.source, rules };
}

function readComponent(value: unknown): ComponentData {
    const c = record(value);

    return {
        ...readMember(value),
        ...(c.responsiveVariants === undefined
            ? {}
            : { responsiveVariants: readResponsiveVariants(c.responsiveVariants) }),
        ...(c.variantIds === undefined ? {} : { variantIds: list(c.variantIds, id) }),
        ...readRoleAndInteractions(c),
        ...(c.sourceOnly === undefined ? {} : { sourceOnly: bool(c.sourceOnly) }),
        ...(c.sourceShapes === undefined
            ? {}
            : { sourceShapes: table(c.sourceShapes, readOrderedShape) }),
        ...(c.library === undefined
            ? {}
            : {
                  library: {
                      documentId: id(record(c.library).documentId),
                      hash: text(record(c.library).hash)
                  }
              }),
        ...(c.props === undefined
            ? {}
            : {
                  props: list(c.props, (entry) => {
                      const prop = record(entry);

                      return {
                          id: id(prop.id),
                          label: text(prop.label),
                          shapeId: id(prop.shapeId),
                          key: id(prop.key)
                      };
                  })
              })
    };
}

function readShape(value: unknown): ShapeData {
    const s = record(value);
    const base = {
        ...entity(value),
        order: validDrawOrder(s.order) ?? '',
        rotation: s.rotation === undefined ? 0 : number(s.rotation),
        ...(s.description === undefined ? {} : { description: text(s.description) }),
        ...(s.layerId === undefined ? {} : { layerId: id(s.layerId) }),
        ...(s.parentFrameId === undefined ? {} : { parentFrameId: id(s.parentFrameId) }),
        ...(s.sizing === undefined ? {} : { sizing: readSizing(s.sizing) }),
        ...(s.layoutOrder === undefined ? {} : { layoutOrder: number(s.layoutOrder) }),
        ...(s.bindings === undefined ? {} : { bindings: readBindings(s.bindings) }),
        ...(s.margin === undefined ? {} : { margin: readSides(s.margin) }),
        ...(s.constraints === undefined ? {} : { constraints: readConstraints(s.constraints) })
    };

    const geometry = readShapeGeometry(value);

    return { ...base, ...geometry, ...readShapeStyle(value, geometry) };
}

/** The variable each property follows, by property key. */
export function readBindings(value: unknown): Record<string, string> {
    return Object.fromEntries(
        Object.entries(record(value)).map(([key, variableId]) => [id(key), id(variableId)])
    );
}

/**
 * Reads how a shape of `shape`'s type is drawn beyond its geometry, leaving out what
 * does not apply to it. Throws when any of it is invalid.
 */
export function readShapeStyle(
    value: unknown,
    shape: Pick<Shape, 'type'> & Partial<Pick<Path, 'closed'>>
) {
    const s = record(value);

    return {
        ...(s.opacity === undefined ? {} : { opacity: fraction(s.opacity) }),
        ...(s.fill === undefined || !isFillableShape(shape) ? {} : { fill: color(s.fill) }),
        ...(s.stroke === undefined || !isStrokedShape(shape) ? {} : { stroke: color(s.stroke) }),
        ...(s.borderWidth === undefined || !isStrokedShape(shape)
            ? {}
            : { borderWidth: number(s.borderWidth, 0) }),
        ...(s.borderStyle === undefined || !isStrokedShape(shape)
            ? {}
            : { borderStyle: readBorderStyle(s.borderStyle) })
    };
}

/**
 * Reads what a shape draws: its type and geometry, and an image's source or a
 * text's value and size. Throws when any of it is invalid.
 */
export function readShapeGeometry(value: unknown) {
    const s = record(value);

    // Lines are placed by their endpoints; paths use position + local points.
    switch (s.type) {
        case 'rectangle':
            return {
                type: s.type,
                position: point(s.position),
                size: size(s.size),
                ...(s.cornerRadius === undefined ? {} : { cornerRadius: number(s.cornerRadius, 0) })
            };
        case 'image':
            return {
                type: s.type,
                position: point(s.position),
                size: size(s.size),
                source: text(s.source),
                ...(s.fit === undefined ? {} : { fit: readImageFit(s.fit) }),
                ...(s.cornerRadius === undefined ? {} : { cornerRadius: number(s.cornerRadius, 0) })
            };
        case 'ellipse':
            return {
                type: s.type,
                position: point(s.position),
                size: size(s.size)
            };

        case 'line':
            return {
                type: s.type,
                start: point(s.start),
                end: point(s.end),
                ...(s.arrow === true && { arrow: true as const })
            };
        case 'path':
            return {
                type: s.type,
                position: point(s.position),
                points: list(s.points, pathPoint),
                ...(s.closed === true && { closed: true as const })
            };
        case 'text':
            if (
                s.sizingMode !== undefined &&
                s.sizingMode !== 'auto-width' &&
                s.sizingMode !== 'auto-height' &&
                s.sizingMode !== 'fixed'
            ) {
                throw new Error('Invalid text sizing mode');
            }

            return {
                type: s.type,
                position: point(s.position),
                value: text(s.value ?? s.text),
                ...(s.template === undefined ? {} : { template: text(s.template) }),
                ...(s.fontSize === undefined ? {} : { fontSize: positive(s.fontSize) }),
                ...(s.fontWeight === undefined ? {} : { fontWeight: readFontWeight(s.fontWeight) }),
                ...(s.textAlign === undefined ? {} : { textAlign: readTextAlign(s.textAlign) }),
                ...(s.lineHeight === undefined ? {} : { lineHeight: positive(s.lineHeight) }),
                ...(s.letterSpacing === undefined
                    ? {}
                    : { letterSpacing: number(s.letterSpacing) }),
                ...(s.fontFamily === undefined ? {} : { fontFamily: readFontFamily(s.fontFamily) }),
                ...(s.wrapWidth === undefined ? {} : { wrapWidth: number(s.wrapWidth, 0) }),
                ...(s.sizingMode === undefined
                    ? {}
                    : { sizingMode: s.sizingMode as TextSizingMode })
            };
        case 'instance':
            if (s.variantMode !== undefined && s.variantMode !== 'auto') {
                throw new Error('Invalid variant selection mode');
            }

            return {
                type: s.type,
                ...(s.variantMode === 'auto' ? { variantMode: 'auto' as const } : {}),
                ...(s.variantId === undefined ? {} : { variantId: id(s.variantId) }),
                ...readVisibleWhen(s),
                ...(s.stateBindings === undefined
                    ? {}
                    : {
                          stateBindings: Object.fromEntries(
                              Object.entries(record(s.stateBindings)).map(([key, value]) => [
                                  id(key),
                                  id(value)
                              ])
                          )
                      }),
                prototypeVisible:
                    s.prototypeVisible === undefined ? undefined : bool(s.prototypeVisible),
                modeOverrides: readBindings(s.modeOverrides ?? {}),
                ...readRoleAndInteractions(s),
                ...(s.dataList === undefined ? {} : { dataList: readDataList(s.dataList) }),
                componentId: id(s.componentId),
                position: point(s.position),
                ...(s.size === undefined ? {} : { size: size(s.size) }),
                overrides: Object.fromEntries(
                    Object.entries(record(s.overrides ?? {})).map(([key, value]) => {
                        if (value && typeof value === 'object' && !Array.isArray(value)) {
                            return [id(key), { variableId: id(record(value).variableId) }];
                        }
                        if (
                            typeof value !== 'string' &&
                            typeof value !== 'number' &&
                            typeof value !== 'boolean'
                        ) {
                            throw new Error('Invalid component override');
                        }
                        return [id(key), value];
                    })
                )
            };
        default:
            if (typeof s.type !== 'string') {
                throw new Error('Expected a shape type');
            }
            throw new UnreadableContent(`${s.type} shapes are no longer supported`);
    }
}

/**
 * Reads a copied group: its name, rotation and the positions of its shapes among
 * `shapeCount` copied shapes, two or more, each in no other group of `taken`.
 */
function readVariable(value: unknown): Variable {
    const v = record(value);
    const type = text(v.type);
    const variable = isVariableType(type)
        ? buildVariable(id(v.id), text(v.name), type, record(v.values).default)
        : undefined;

    if (!variable) {
        throw new Error('Invalid variable');
    }

    if (v.source !== undefined) variable.source = readPackageIdentity(v.source);
    const values = record(v.values);
    const overrides = Object.entries(values).filter(([key]) => key !== 'default');
    if (overrides.length || v.dimensionId !== undefined) {
        if (variable.type === 'boolean') {
            throw new Error('Only color, number and text modes are supported');
        }

        if (variable.type === 'color') {
            variable.values = {
                default: variable.values.default,
                ...Object.fromEntries(overrides.map(([key, value]) => [id(key), color(value)]))
            };
        } else if (variable.type === 'number') {
            variable.values = {
                default: variable.values.default,
                ...Object.fromEntries(overrides.map(([key, value]) => [id(key), number(value)]))
            };
        } else {
            variable.values = {
                default: variable.values.default,
                ...Object.fromEntries(overrides.map(([key, value]) => [id(key), text(value)]))
            };
        }
        if (v.dimensionId !== undefined) {
            variable.dimensionId = id(v.dimensionId);
        } else if (variable.type === 'color' && values.dark !== undefined) {
            variable.dimensionId = 'theme';
        }
        // A merge can leave values whose dimension another copy removed: read the base alone.
        else {
            Object.keys(variable.values)
                .filter((key) => key !== 'default')
                .forEach((key) => delete variable.values[key]);
        }
    }
    return v.alias === undefined ? variable : { ...variable, alias: id(v.alias) };
}

function readGuide(value: unknown): GuideData {
    const r = record(value);

    if (r.orientation !== 'horizontal' && r.orientation !== 'vertical') {
        throw new Error('Invalid orientation');
    }

    return { ...entity(value), orientation: r.orientation, position: point(r.position) };
}

/** Like `readShape`, but a missing or invalid draw order makes the shape invalid. */
function readOrderedShape(value: unknown): ShapeData {
    const shape = readShape(value);

    if (!shape.order) {
        throw new Error('Invalid draw order');
    }

    return shape;
}

function readRoleAndInteractions(value: Record<string, unknown>) {
    const interaction =
        value.interaction === undefined ? undefined : readRoleSettings(value.interaction);

    return {
        ...(interaction ? { interaction } : {}),
        interactions: value.interactions === undefined ? {} : readInteractions(value.interactions)
    };
}

function readStateValue(value: unknown): StateValue {
    if (typeof value === 'string' && value.length > MAX_CONDITION_TEXT) {
        throw new Error('A state value has up to 1,000 characters.');
    }
    if (
        typeof value !== 'string' &&
        typeof value !== 'boolean' &&
        !(typeof value === 'number' && Number.isFinite(value))
    ) {
        throw new Error('Invalid state value');
    }

    return value;
}

export function readInteractions(value: unknown): import('../types').InteractionSettings {
    const { activate, ...rest } = record(value);
    const {
        type,
        screenId,
        instanceId,
        variantId,
        stateId,
        entityId,
        fieldId,
        value: stateValue
    } = record(activate ?? {});
    if (
        Object.keys(rest).length ||
        (activate != null &&
            ![
                'navigate',
                'changeVariant',
                'toggleVisibility',
                'state',
                'toggleState',
                'setState',
                'recordField'
            ].includes(type as string))
    ) {
        throw new Error('Invalid interactions');
    }

    // Older documents stored a yes/no state's actions as their own types.
    if (type === 'setState') {
        return {
            activate: {
                type: 'state',
                change: 'set',
                stateId: id(stateId),
                value: bool(stateValue)
            }
        };
    }
    if (type === 'toggleState') {
        return { activate: { type: 'state', change: 'toggle', stateId: id(stateId) } };
    }
    if (type === 'state') {
        const data = record(activate);
        const change = data.change;
        if (change === 'set') {
            return {
                activate: {
                    type,
                    change,
                    stateId: id(stateId),
                    value: readStateValue(stateValue)
                }
            };
        }
        if (change === 'add') {
            return {
                activate: {
                    type,
                    change,
                    stateId: id(stateId),
                    amount: number(data.amount)
                }
            };
        }
        if (change !== 'toggle' && change !== 'reset') {
            throw new Error('Invalid state action');
        }

        return { activate: { type, change, stateId: id(stateId) } };
    }
    if (type === 'recordField') {
        const data = record(activate);
        const change = data.change;
        let then: { type: 'navigate'; screenId: string } | undefined;
        if (data.then !== undefined) {
            const { type: thenType, screenId: thenScreenId, ...extra } = record(data.then);
            if (thenType !== 'navigate' || Object.keys(extra).length > 0) {
                throw new Error('Invalid next action');
            }
            then = { type: 'navigate', screenId: id(thenScreenId) };
        }
        if (change === 'set') {
            return {
                activate: {
                    type,
                    change,
                    entityId: id(entityId),
                    fieldId: id(fieldId),
                    value: stateValue === null ? null : readStateValue(stateValue),
                    ...(then ? { then } : {})
                }
            };
        }
        if (change === 'add') {
            return {
                activate: {
                    type,
                    change,
                    entityId: id(entityId),
                    fieldId: id(fieldId),
                    amount: number(data.amount),
                    ...(then ? { then } : {})
                }
            };
        }
        if (change !== 'toggle' && change !== 'reset') {
            throw new Error('Invalid record field action');
        }

        return {
            activate: {
                type,
                change,
                entityId: id(entityId),
                fieldId: id(fieldId),
                ...(then ? { then } : {})
            }
        };
    }

    return activate === undefined
        ? {}
        : {
              activate:
                  activate &&
                  (type === 'navigate'
                      ? { type, screenId: id(screenId) }
                      : ({
                            type,
                            instanceId: id(instanceId),
                            ...(type === 'changeVariant' ? { variantId: id(variantId) } : {})
                        } as import('../types').ActivationAction))
          };
}

export function readRoleSettings(value: unknown): import('../types').RoleSettings {
    const settings = record(value);
    if (
        typeof settings.role !== 'string' ||
        !['none', 'text', 'input', 'button', 'list', 'image'].includes(settings.role)
    ) {
        throw new Error('Invalid component role');
    }

    return {
        role: settings.role as import('../types').RoleSettings['role'],
        ...(settings.controlId === undefined ? {} : { controlId: id(settings.controlId) }),
        props: Object.fromEntries(
            Object.entries(record(settings.props)).map(([key, value]) => [id(key), id(value)])
        )
    };
}

export function readSizing(value: unknown): import('../types').Sizing {
    return Object.fromEntries(
        Object.entries(record(value)).map(([axis, value]) => {
            const rule = record(value);

            if (
                !['width', 'height'].includes(axis) ||
                !['fixed', 'hug', 'fill'].includes(String(rule.mode)) ||
                Object.keys(rule).some((key) => !['mode', 'min', 'max'].includes(key))
            ) {
                throw new Error('Invalid sizing rule');
            }

            return [
                axis,
                {
                    mode: rule.mode,
                    ...(rule.min === undefined ? {} : { min: number(rule.min, 0) }),
                    ...(rule.max === undefined ? {} : { max: number(rule.max, 0) })
                }
            ];
        })
    );
}

export function readStack(value: unknown): import('../types').StackRules {
    const rules = record(value);

    if (
        !['row', 'column'].includes(String(rules.direction)) ||
        !['start', 'center', 'end'].includes(String(rules.align))
    ) {
        throw new Error('Invalid stack direction or alignment');
    }

    return {
        direction: rules.direction as 'row' | 'column',
        align: rules.align as 'start' | 'center' | 'end',
        gap: number(rules.gap, 0),
        padding: number(rules.padding, 0),
        ...(rules.paddingSides === undefined ? {} : { paddingSides: readSides(rules.paddingSides) })
    };
}

/** A length for each side of a box, none of them negative. */
export function readSides(value: unknown): import('../types').Sides {
    const sides = record(value);

    return {
        top: number(sides.top, 0),
        right: number(sides.right, 0),
        bottom: number(sides.bottom, 0),
        left: number(sides.left, 0)
    };
}

const CONSTRAINT_AXES: readonly ConstraintAxis[] = ['start', 'end', 'center', 'scale', 'both'];
const TEXT_ALIGNS: readonly TextAlign[] = ['left', 'center', 'right'];
const IMAGE_FITS: readonly ImageFit[] = ['cover', 'contain', 'fill'];

export function readConstraints(value: unknown): Constraints {
    const c = record(value);

    if (
        !CONSTRAINT_AXES.includes(c.horizontal as ConstraintAxis) ||
        !CONSTRAINT_AXES.includes(c.vertical as ConstraintAxis) ||
        Object.keys(c).some((key) => key !== 'horizontal' && key !== 'vertical')
    ) {
        throw new Error('Invalid constraints');
    }

    return {
        horizontal: c.horizontal as ConstraintAxis,
        vertical: c.vertical as ConstraintAxis
    };
}

function readTextAlign(value: unknown): TextAlign {
    if (!TEXT_ALIGNS.includes(value as TextAlign)) {
        throw new Error('Invalid text alignment');
    }

    return value as TextAlign;
}

function readImageFit(value: unknown): ImageFit {
    if (!IMAGE_FITS.includes(value as ImageFit)) {
        throw new Error('Invalid image fit');
    }

    return value as ImageFit;
}

const SAFE_FONT_FAMILY = /^[\w\s,'"-]{1,200}$/;

function readFontFamily(value: unknown): string {
    const family = text(value).trim();

    if (!SAFE_FONT_FAMILY.test(family)) {
        throw new Error('Invalid font family');
    }

    return family;
}

function readBorderStyle(value: unknown): import('../types').BorderStyle {
    if (!BORDER_STYLES.includes(value as import('../types').BorderStyle)) {
        throw new Error('Invalid border style');
    }

    return value as import('../types').BorderStyle;
}

function readFrame(value: unknown): Frame {
    const f = record(value);
    const name = text(f.name).trim();
    const bindings = readBindings(f.bindings ?? {});

    if (Object.keys(bindings).some((key) => !['width', 'height', 'gap', 'padding'].includes(key))) {
        throw new Error('Invalid frame variable binding');
    }

    if (!name) {
        throw new Error('Expected a frame name');
    }

    if (f.kind !== undefined && f.kind !== 'frame' && f.kind !== 'screen' && f.kind !== 'view') {
        throw new Error('Expected frame, screen or view identity');
    }

    if (
        (f.screenLayout !== undefined &&
            (f.screenLayout !== true || f.kind === 'screen' || f.kind === 'view')) ||
        ((f.layoutId !== undefined || f.layoutMode !== undefined) && f.kind !== 'view') ||
        (f.layoutMode !== undefined && f.layoutMode !== 'auto') ||
        // Only a screen holds rules; an empty set left on another frame is ignored.
        (f.kind !== 'screen' && Object.keys(readLayoutRules(f.responsiveLayouts)).length > 0)
    ) {
        throw new Error('Invalid screen layout fields');
    }

    if ((f.kind === 'view') !== (f.screenId !== undefined)) {
        throw new Error('A screen view needs a screen reference');
    }

    if (
        f.kind === 'view' &&
        (f.parentFrameId !== undefined ||
            Object.keys(bindings).length > 0 ||
            f.stack !== undefined ||
            f.sizing !== undefined ||
            f.layoutOrder !== undefined ||
            f.margin !== undefined ||
            f.constraints !== undefined)
    ) {
        throw new Error('A screen view cannot hold layout children');
    }

    return {
        ...entity(value),
        name,
        bindings,
        modeOverrides: readBindings(f.modeOverrides ?? {}),
        kind: f.kind ?? 'frame',
        ...(f.kind === 'screen' && f.definitionOnly === true
            ? { definitionOnly: true as const }
            : {}),
        ...(f.kind === 'screen' && f.start === true ? { start: true as const } : {}),
        ...(f.screenId === undefined ? {} : { screenId: id(f.screenId) }),
        ...(f.screenLayout === true ? { screenLayout: true as const } : {}),
        ...(f.layoutId === undefined ? {} : { layoutId: id(f.layoutId) }),
        ...(f.layoutMode === 'auto' ? { layoutMode: 'auto' as const } : {}),
        ...(f.kind === 'screen' ? { responsiveLayouts: readLayoutRules(f.responsiveLayouts) } : {}),
        ...(f.parentFrameId === undefined ? {} : { parentFrameId: id(f.parentFrameId) }),
        ...(f.stack === undefined ? {} : { stack: readStack(f.stack) }),
        ...(f.margin === undefined ? {} : { margin: readSides(f.margin) }),
        ...(f.fill === undefined ? {} : { fill: color(f.fill) }),
        ...(f.stroke === undefined ? {} : { stroke: color(f.stroke) }),
        ...(f.borderWidth === undefined ? {} : { borderWidth: number(f.borderWidth, 0) }),
        ...(f.cornerRadius === undefined ? {} : { cornerRadius: number(f.cornerRadius, 0) }),
        ...(f.clipContent === undefined ? {} : { clipContent: bool(f.clipContent) }),
        ...(f.constraints === undefined ? {} : { constraints: readConstraints(f.constraints) }),
        ...(f.sizing === undefined ? {} : { sizing: readSizing(f.sizing) }),
        ...(f.layoutOrder === undefined ? {} : { layoutOrder: number(f.layoutOrder) }),
        position: point(f.position),
        size: {
            width: number(record(f.size).width, MIN_FRAME_SIZE),
            height: number(record(f.size).height, MIN_FRAME_SIZE)
        }
    };
}

function readLayoutRule(value: unknown) {
    const rule = record(value);

    return { minWidth: number(rule.minWidth, 0), layoutId: id(rule.layoutId) };
}

/** Rules by rule ID. A list, as early v22 saves held, gets IDs from its positions. */
function readLayoutRules(value: unknown): Record<string, import('../types').ResponsiveLayoutRule> {
    if (value === undefined) {
        return {};
    }
    if (Array.isArray(value)) {
        return Object.fromEntries(
            list(value, readLayoutRule).map((rule, index) => [`rule-${index}`, rule])
        );
    }

    return Object.fromEntries(
        Object.entries(record(value)).map(([key, rule]) => [id(key), readLayoutRule(rule)])
    );
}

export function readDataList(value: unknown): DataList {
    const data = record(value);
    const mode = data.mode;
    if (mode !== undefined && mode !== 'record') {
        throw new Error('Invalid data binding mode');
    }

    return {
        entityId: id(data.entityId),
        fields: readBindings(data.fields),
        gap: number(data.gap, 0),
        ...(mode && { mode })
    };
}

function readName(data: Record<string, unknown>) {
    const name = text(data.name).trim();
    if (!name || name.length > 200) {
        throw new Error('Name must have 1–200 characters');
    }

    return { id: id(data.id), name };
}

/** Map positions stay within this distance of the origin, so a card can always be found. */
export const MAX_MAP_COORDINATE = 100_000;

export function readMapPosition(value: unknown): { x: number; y: number } {
    const data = record(value);
    const coordinate = (item: unknown) => {
        const result = number(item, -MAX_MAP_COORDINATE);
        if (result > MAX_MAP_COORDINATE) {
            throw new Error('Invalid number');
        }

        return Math.round(result);
    };

    return { x: coordinate(data.x), y: coordinate(data.y) };
}

function readDataEntity(value: unknown): DataEntity {
    const data = record(value);

    return {
        ...readName(data),
        ...(data.labelFieldId === undefined ? {} : { labelFieldId: id(data.labelFieldId) }),
        ...(data.mapPosition === undefined
            ? {}
            : { mapPosition: readMapPosition(data.mapPosition) })
    };
}

const DATA_TYPES = new Set(['text', 'number', 'boolean', 'date', 'choice', 'reference']);
export const MAX_CHOICE_OPTIONS = 100;

/** Options are trimmed, distinct and 1–200 characters; an empty list is a diagnostic. */
export function readChoiceOptions(value: unknown): string[] {
    if (!Array.isArray(value) || value.length > MAX_CHOICE_OPTIONS) {
        throw new Error(`A choice field has up to ${MAX_CHOICE_OPTIONS} options`);
    }
    const options = value.map((option) => text(option).trim());
    if (options.some((option) => !option || option.length > 200)) {
        throw new Error('Options must have 1–200 characters');
    }
    if (new Set(options).size !== options.length) {
        throw new Error('Options must be different from each other');
    }

    return options;
}

function readDataField(value: unknown): DataField {
    const data = record(value);
    if (typeof data.type !== 'string' || !DATA_TYPES.has(data.type)) {
        throw new Error('Invalid field type');
    }

    const defaultValue =
        data.defaultValue === undefined || data.defaultValue === null
            ? undefined
            : readDataValue(data.defaultValue);

    return {
        ...readName(data),
        entityId: id(data.entityId),
        type: data.type as DataType,
        required: bool(data.required),
        order: data.order === undefined ? 0 : number(data.order),
        ...(defaultValue === undefined ? {} : { defaultValue }),
        ...(data.options === undefined ? {} : { options: readChoiceOptions(data.options) }),
        ...(data.targetEntityId === undefined ? {} : { targetEntityId: id(data.targetEntityId) })
    };
}

function readDataRecord(value: unknown): DataRecord {
    const data = record(value);
    const values = Object.fromEntries(
        Object.entries(record(data.values)).map(([key, value]) => [id(key), readDataValue(value)])
    );

    return {
        id: id(data.id),
        entityId: id(data.entityId),
        order: data.order === undefined ? 0 : number(data.order),
        values
    };
}

function readDataValue(value: unknown): DataValue {
    if (
        value !== null &&
        typeof value !== 'string' &&
        typeof value !== 'boolean' &&
        !(typeof value === 'number' && Number.isFinite(value))
    ) {
        throw new Error('Invalid record value');
    }

    return value as DataValue;
}

/** A typed condition tree, bounded in depth and size; unknown kinds are refused. */
export function readCondition(value: unknown): Condition {
    return readConditionTree(value, id);
}

function readDataRule(value: unknown): DataRule {
    const data = record(value);
    const message = text(data.message).trim();
    if (!message || message.length > 200) {
        throw new Error('A rule message has 1–200 characters');
    }

    return {
        id: id(data.id),
        entityId: id(data.entityId),
        ...(data.when === undefined ? {} : { when: readCondition(data.when) }),
        check: readCondition(data.check),
        message,
        ...(data.fieldId === undefined ? {} : { fieldId: id(data.fieldId) }),
        order: data.order === undefined ? 0 : number(data.order)
    };
}

function readPrototypeValue(value: unknown): PrototypeValue {
    const item = record(value);
    const name = text(item.name).trim();
    if (!name || name.length > 100) {
        throw new Error('State name must contain 1–100 characters.');
    }
    if (item.type === 'text') {
        const initial = text(item.initial);
        if (initial.length > MAX_CONDITION_TEXT) {
            throw new Error('A text state starts with up to 1,000 characters.');
        }

        return { id: id(item.id), name, type: 'text', initial };
    }
    if (item.type === 'number') {
        return { id: id(item.id), name, type: 'number', initial: number(item.initial) };
    }
    if (item.type !== undefined && item.type !== 'boolean') {
        throw new Error('Invalid state type');
    }

    return { id: id(item.id), name, initial: bool(item.initial) };
}

/**
 * Before conditions, a binding named one state and the yes/no value that shows the instance;
 * it reads as that comparison. A legacy value without its state meant nothing and is dropped.
 */
function readVisibleWhen(s: Record<string, unknown>): { prototypeVisibleWhen?: Condition } {
    if (s.prototypeVisibleWhen !== undefined) {
        return {
            prototypeVisibleWhen: readConditionTree(s.prototypeVisibleWhen, id, STATE_OPERANDS)
        };
    }
    if (s.prototypeVisibilityStateId === undefined) {
        return {};
    }

    return {
        prototypeVisibleWhen: {
            kind: 'equals',
            left: { kind: 'state', stateId: id(s.prototypeVisibilityStateId) },
            right: {
                kind: 'value',
                value:
                    s.prototypeVisibilityWhen === undefined ? true : bool(s.prototypeVisibilityWhen)
            }
        }
    };
}

const STATE_OPERANDS = new Set(['state', 'value'] as const);

const entityReaders: { [C in Collection]: (value: unknown) => SavedEntities[C] } = {
    frames: readFrame,
    shapes: readOrderedShape,
    groups: readMember,
    layers: readOrderedLayer,
    components: readComponent,
    guides: readGuide,
    prototypeBooleans: readPrototypeValue,
    dataEntities: readDataEntity,
    dataFields: readDataField,
    dataRecords: readDataRecord,
    dataRules: readDataRule,
    dimensions: readDimension,
    variables: readVariable
};

/** Reads one entity's durable form, throwing when it is invalid. */
export function readEntity<C extends Collection>(collection: C, value: unknown): SavedEntities[C] {
    return entityReaders[collection](value);
}

const withoutMissingMembers = <T extends MemberData>(member: T, exists: Exists): T => {
    const shapesIds = [...new Set(member.shapesIds)].filter((shapeId) => exists('shapes', shapeId));

    return shapesIds.length === member.shapesIds.length ? member : { ...member, shapesIds };
};

const withoutMissingFrame = <T extends { parentFrameId?: string }>(item: T, exists: Exists): T => {
    if (item.parentFrameId === undefined || exists('frames', item.parentFrameId)) {
        return item;
    }

    const copy = { ...item };
    delete copy.parentFrameId;

    return copy;
};

const withoutMissingShapeRefs = (shape: ShapeData, exists: Exists): ShapeData => {
    const missingFrame =
        shape.parentFrameId !== undefined && !exists('frames', shape.parentFrameId);
    const missingLayer = shape.layerId !== undefined && !exists('layers', shape.layerId);

    if (!missingFrame && !missingLayer) {
        return shape;
    }

    const copy = { ...shape };

    if (missingFrame) {
        delete copy.parentFrameId;
    }
    if (missingLayer) {
        delete copy.layerId;
    }

    return copy;
};

const referenceRepairs: {
    [C in Collection]: (entity: SavedEntities[C], exists: Exists) => SavedEntities[C];
} = {
    prototypeBooleans: (state) => state,
    dataEntities: (entity) => entity,
    dataFields: (field) => field,
    dataRecords: (record) => record,
    dataRules: (rule) => rule,
    shapes: withoutMissingShapeRefs,
    frames: withoutMissingFrame,
    groups: withoutMissingMembers,
    layers: (layer) => layer,
    components: (component, exists) => {
        const sourceShapes = component.sourceShapes;
        const kept = sourceShapes
            ? component.shapesIds.filter((id) => Object.hasOwn(sourceShapes, id))
            : undefined;
        const members =
            kept === undefined
                ? withoutMissingMembers(component, exists)
                : kept.length === component.shapesIds.length
                  ? component
                  : { ...component, shapesIds: kept };
        const props = members.props?.filter((prop) => members.shapesIds.includes(prop.shapeId));
        const parentKept = members.parentId === undefined || exists('components', members.parentId);

        if (parentKept && props?.length === members.props?.length) {
            return members;
        }

        return parentKept ? { ...members, props } : { ...members, props, parentId: undefined };
    },
    guides: (guide) => guide,
    dimensions: (dimension) => dimension,
    variables: (variable, exists) => {
        if (variable.alias === undefined || exists('variables', variable.alias)) {
            return variable;
        }
        const copy = { ...variable };
        delete copy.alias;
        return copy;
    }
};

/**
 * Drops an entity's references to shapes, components and variables that do not exist, as
 * deleting them would: memberships and parents go. A member listed twice, as two copies
 * adding it at once leave it, is kept once. Returns the same entity when nothing was dropped.
 */
export function withoutDanglingReferences<C extends Collection>(
    collection: C,
    entity: SavedEntities[C],
    exists: Exists
): SavedEntities[C] {
    return referenceRepairs[collection](entity, exists);
}

function repairReferences<C extends Collection>(
    collection: C,
    items: Record<string, SavedEntities[C]>,
    exists: Exists,
    onRepair: () => void
): Record<string, SavedEntities[C]> {
    const repaired = Object.entries(items).map(
        ([key, item]) => [key, item, withoutDanglingReferences(collection, item, exists)] as const
    );

    if (repaired.every(([, item, result]) => result === item)) {
        return items;
    }

    onRepair();

    return Object.fromEntries(repaired.map(([key, , result]) => [key, result]));
}

function readFields(d: Record<string, unknown>): DocumentFields {
    const grid = record(d.grid);

    return {
        id: id(d.id),
        author: text(d.author),
        name: text(d.name),
        locked: bool(d.locked),
        created: date(d.created),
        modified: date(d.modified),
        createdBy: text(d.createdBy),
        modifiedBy: text(d.modifiedBy),
        ...(d.deleted === undefined ? {} : { deleted: date(d.deleted) }),
        ...(d.description === undefined ? {} : { description: text(d.description) }),
        ...(d.template === true ? { template: true } : {}),
        tags: list(d.tags, text),
        tagTones: tones(d.tagTones),
        grid: {
            width: positive(grid.width),
            height: positive(grid.height),
            factor: positive(grid.factor),
            visible: bool(grid.visible)
        }
    };
}

/** Reads a document's durable fields, throwing when they are invalid. */
export function readDocumentFields(value: unknown): DocumentFields {
    return readFields(record(value));
}

/** Whether a saved shape can be read. */
export function isReadableShape(value: unknown): boolean {
    try {
        readShape(value);

        return true;
    } catch {
        return false;
    }
}

function readShapes(value: unknown, onRepair: () => void): Record<string, ShapeData> {
    const unordered: ShapeData[] = [];
    const read = (item: unknown): ShapeData => {
        const shape = readShape(item);

        if (!shape.order) {
            unordered.push(shape);
        }

        return shape;
    };
    const shapes = table(value, read);
    const ordered = Object.values(shapes).filter(({ order }) => order);
    const tied = new Set(ordered.map(({ order }) => order)).size < ordered.length;

    if (!tied && unordered.length === 0) {
        return shapes;
    }

    onRepair();

    if (tied) {
        resolveDrawOrderTies(ordered);
    }

    let top = ordered.reduce<string | null>(
        (highest, { order }) => (highest === null || order > highest ? order : highest),
        null
    );

    unordered.forEach((shape) => {
        top = orderAbove(top);
        shape.order = top;
    });

    return shapes;
}

/** A camera as saved, throwing when it is invalid. */
export function readCamera(value: unknown): Camera {
    const camera = record(value);

    return { scale: positive(camera.scale), position: point(camera.position) };
}

/** What a device shows: the current document, and each document's camera. */
export interface View {
    previewModes?: Record<string, Record<string, string>>;
    /** Legacy local preference, migrated when documents are available. */
    previewTheme?: 'light' | 'dark';
    currentDocumentId?: string;
    cameras: Record<string, Camera>;
}

/** What `read` returns, or undefined when it finds the value invalid. */
export const orUndefined = <T>(read: () => T): T | undefined => {
    try {
        return read();
    } catch {
        return undefined;
    }
};

/** A saved view, leaving out what is invalid in it. */
export function readView(value: unknown): View {
    const view = orUndefined(() => record(value)) ?? {};
    const cameras = Object.entries(orUndefined(() => record(view.cameras)) ?? {}).flatMap(
        ([documentId, camera]) => {
            const entry = orUndefined(() => [id(documentId), readCamera(camera)] as const);

            return entry ? [entry] : [];
        }
    );

    return {
        previewModes:
            view.previewModes === undefined
                ? undefined
                : Object.fromEntries(
                      Object.entries(orUndefined(() => record(view.previewModes)) ?? {}).map(
                          ([documentId, modes]) => [
                              documentId,
                              Object.fromEntries(
                                  Object.entries(orUndefined(() => record(modes)) ?? {}).filter(
                                      (entry): entry is [string, string] =>
                                          typeof entry[1] === 'string'
                                  )
                              )
                          ]
                      )
                  ),
        previewTheme: view.previewTheme === 'dark' ? 'dark' : undefined,
        currentDocumentId: orUndefined(() => id(view.currentDocumentId)),
        cameras: Object.fromEntries(cameras)
    };
}

function readDocument(value: unknown, onRepair = () => {}, legacyScreens = false): DocumentData {
    const d = record(value);
    const shapes = readShapes(d.shapes, onRepair);
    const frames = d.frames === undefined ? {} : table(d.frames, readFrame);
    if (legacyScreens && d.frames !== undefined) {
        const parents = frameParents(frames);
        const rawFrames = record(d.frames);

        Object.values(frames).forEach((frame) => {
            if (record(rawFrames[frame.id]).kind === undefined) {
                frame.kind = parents.get(frame.id) ? 'frame' : 'screen';
            }
        });
    }

    extractScreenViews(frames);

    const components = table(d.components, readComponent);
    const variables = d.variables === undefined ? {} : table(d.variables, readVariable);
    const dimensions =
        d.dimensions === undefined
            ? Object.values(variables).some(
                  (variable) => variable.type === 'color' && variable.dimensionId === 'theme'
              )
                ? { theme: legacyTheme() }
                : {}
            : table(d.dimensions, readDimension);
    const layers = readLayers(d.layers);
    const exists: Exists = (collection, entityId) =>
        collection === 'frames'
            ? Object.hasOwn(frames, entityId) && frames[entityId].kind !== 'view'
            : Object.hasOwn({ shapes, components, variables, layers }[collection], entityId);
    const repair = <C extends Collection>(collection: C, items: Record<string, SavedEntities[C]>) =>
        repairReferences(collection, items, exists, onRepair);

    return {
        ...readFields(d),
        camera: readCamera(d.camera),
        shapes: repair('shapes', shapes),
        frames: repair('frames', frames),
        groups: repair('groups', table(d.groups, readMember)),
        layers,
        components: repair('components', components),
        guides: table(d.guides, readGuide),
        prototypeBooleans:
            d.prototypeBooleans === undefined ? {} : table(d.prototypeBooleans, readPrototypeValue),
        dataEntities: d.dataEntities === undefined ? {} : table(d.dataEntities, readDataEntity),
        dataFields: d.dataFields === undefined ? {} : table(d.dataFields, readDataField),
        dataRecords: d.dataRecords === undefined ? {} : table(d.dataRecords, readDataRecord),
        dataRules: d.dataRules === undefined ? {} : table(d.dataRules, readDataRule),
        dimensions,
        variables: repair('variables', variables)
    };
}

export function serializePersistedState(
    state: Pick<Application, 'currentDocumentId' | 'documents'>
): PersistedState {
    return {
        version: SCHEMA_VERSION,
        currentDocumentId: state.currentDocumentId,
        documents: table(state.documents, readDocument)
    };
}

/**
 * Before v3, group and layer visibility never hid their shapes, and new groups
 * and layers were created hidden. Showing them keeps those documents looking as
 * they did now that hiding a group or layer hides its shapes.
 */
function showContainers(document: DocumentData): DocumentData {
    const show = <T extends { visible: boolean }>(items: Record<string, T>) =>
        Object.fromEntries(
            Object.entries(items).map(([key, item]) => [key, { ...item, visible: true }])
        );

    return { ...document, groups: show(document.groups), layers: show(document.layers) };
}

/** Saved content this version cannot read, with a reason meant for people. */
class UnreadableContent extends Error {}

/** A saved document that loading leaves out, under its key in the save, and why. */
export interface UnreadableDocument {
    key: string;
    name: string;
    reason: string;
}

const documentName = (value: unknown) => {
    const name = value && typeof value === 'object' && 'name' in value ? value.name : undefined;

    return typeof name === 'string' && name ? name : 'Untitled';
};

/**
 * v1 stored derived fields and used an incorrect default document map key; v1
 * and v2 group and layer visibility is migrated by `showContainers`. Shapes saved
 * before v4 have no draw order, so `readShapes` gives them one in saved order.
 * `onRepair` runs when loading changes saved content: shapes that get new orders
 * (all shapes saved before v4, and v4 shapes with missing, invalid or tied
 * orders) and references to missing shapes or components that are dropped.
 * A document that cannot be read is left out and passed to `onUnreadable`; the
 * save is null when it is not a save, is newer than this version, or holds nothing.
 */
export function migratePersistedState(
    raw: unknown,
    onRepair = () => {},
    onUnreadable: (document: UnreadableDocument) => void = () => {}
): PersistedState | null {
    try {
        const data = record(raw);
        const version = number(data.version, 1);

        if (!Number.isInteger(version) || version > SCHEMA_VERSION) {
            return null;
        }

        const entries = Object.entries(record(data.documents));
        const documents: Record<string, DocumentData> = {};
        let currentDocumentId = text(data.currentDocumentId);
        let skipped = false;

        for (const [key, value] of entries) {
            try {
                const read = readDocument(value, onRepair, version < 12);
                const document = version === 1 || version === 2 ? showContainers(read) : read;

                if (version !== 1 && key !== document.id) {
                    throw new UnreadableContent('saved under another ID');
                }

                if (Object.hasOwn(documents, document.id)) {
                    throw new UnreadableContent('duplicate ID');
                }

                documents[document.id] = document;

                if (key === data.currentDocumentId) {
                    currentDocumentId = document.id;
                }
            } catch (error) {
                skipped = true;
                onUnreadable({
                    key,
                    name: documentName(value),
                    reason: error instanceof UnreadableContent ? error.message : 'damaged'
                });
            }
        }

        if (!Object.hasOwn(documents, currentDocumentId)) {
            currentDocumentId = Object.keys(documents)[0] ?? '';
        }

        if (!currentDocumentId && !skipped) {
            return null;
        }

        return { version: SCHEMA_VERSION, currentDocumentId, documents };
    } catch {
        return null;
    }
}

export function hydrateShape(shape: ShapeData): Shape {
    return {
        ...shape,
        selected: false
    };
}

export const hydrateGroup = (group: MemberData): Group => ({
    ...group,
    shapesIds: [...group.shapesIds]
});

export const hydrateLayer = (layer: LayerData): Layer => structuredClone(layer);

export const hydrateComponent = (component: ComponentData): Component => ({
    ...hydrateGroup(component),
    sourceShapes: component.sourceShapes
        ? Object.fromEntries(
              Object.entries(component.sourceShapes).map(([id, shape]) => [
                  id,
                  hydrateShape(readOrderedShape(shape))
              ])
          )
        : undefined
});

export const hydrateGuide = (guide: GuideData): Guide => structuredClone(guide);

const hydrateVariable = (variable: Variable): Variable => structuredClone(variable);

const entityHydrators: {
    [C in Collection]: (entity: SavedEntities[C]) => Document[C][string];
} = {
    prototypeBooleans: (state) => structuredClone(state),
    dataEntities: (entity) => structuredClone(entity),
    dataFields: (field) => structuredClone(field),
    dataRecords: (dataRecord) => structuredClone(dataRecord),
    dataRules: (rule) => structuredClone(rule),
    frames: (frame) => structuredClone(frame),
    shapes: hydrateShape,
    groups: hydrateGroup,
    layers: hydrateLayer,
    components: hydrateComponent,
    guides: hydrateGuide,
    dimensions: (dimension) => structuredClone(dimension),
    variables: hydrateVariable
};

/** One entity as the store holds it, from its durable form. */
export function hydrateEntity<C extends Collection>(
    collection: C,
    entity: SavedEntities[C]
): Document[C][string] {
    return entityHydrators[collection](entity);
}

export const hydrateDocumentFields = ({ deleted, ...fields }: DocumentFields) => ({
    ...fields,
    created: new Date(fields.created),
    modified: new Date(fields.modified),
    ...(deleted === undefined ? {} : { deleted: new Date(deleted) })
});

function hydrateTable<T, R>(items: Record<string, T>, hydrate: (item: T) => R) {
    return Object.fromEntries(Object.entries(items).map(([key, item]) => [key, hydrate(item)]));
}

export function hydrateDocument(data: DocumentData): Document {
    data = readDocument(data);

    const document = createDocument({
        ...data,
        deleted: undefined,
        ...hydrateDocumentFields(data),
        shapes: hydrateTable(data.shapes, hydrateShape),
        groups: hydrateTable(data.groups, hydrateGroup),
        layers: hydrateTable(data.layers, hydrateLayer),
        components: hydrateTable(data.components, hydrateComponent),
        guides: hydrateTable(data.guides, hydrateGuide),
        variables: hydrateTable(data.variables, hydrateVariable)
    });
    repairComponents(document);

    return document;
}

export function restoreDocuments(data: PersistedState): Record<string, Document> {
    return Object.fromEntries(
        Object.entries(data.documents).map(([key, document]) => [key, hydrateDocument(document)])
    );
}

/** IDs inside a document are document-scoped, so cloning preserves internal references. */
export function copyDocument(document: Document, newId: string): Document {
    return hydrateDocument({ ...readDocument(document), id: newId });
}

function readFontWeight(value: unknown): number {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 100 || value > 900) {
        throw new Error('Invalid font weight');
    }

    return value;
}
