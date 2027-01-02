import {
    MAX_CONDITION_TEXT,
    readConditionTree,
    conditionOperands,
    type Condition
} from './conditions.ts';

/** A named state value in the player: yes/no, text or a number. */
export type PreviewStateValue = string | number | boolean;

/** Changes the state at `key`: set to `value`, add `amount`, toggle a yes/no value or reset. */
export type PreviewStateChange =
    | { key: string; change: 'set'; value: PreviewStateValue }
    | { key: string; change: 'add'; amount: number }
    | { key: string; change: 'toggle' | 'reset' };

/** Changes a field of the player's current record (or a specific list row's `recordId`). */
export type PreviewRecordFieldChange = (
    | {
          entityId: string;
          fieldId: string;
          change: 'set';
          value: PreviewStateValue | null;
          recordId?: string;
      }
    | {
          entityId: string;
          fieldId: string;
          change: 'add';
          amount: number;
          recordId?: string;
      }
    | {
          entityId: string;
          fieldId: string;
          change: 'toggle' | 'reset';
          recordId?: string;
      }
) & {
    /** Destination screen opened only after the editor host confirms this record change succeeded. */
    thenNavigateTo?: string;
};

/** The complete sandbox contract. Contains no document records, user data or executable code. */
export interface PreviewNode {
    key: string;
    tag: 'g' | 'rect' | 'ellipse' | 'line' | 'polyline' | 'path' | 'text' | 'image';
    attrs: Record<string, string | number>;
    text?: string;
    /** SHA-256 key into the application's verified raster image table. */
    image?: string;
    children?: PreviewNode[];
    /** Shown while `condition` holds; its state operands name keys of `states`. */
    visibility?: { key: string; initial: boolean; condition?: Condition };
    /** A text node group that shows this state's value instead of its authored lines. */
    textState?: string;
    variantKey?: string;
    initialVariant?: string;
    variants?: Record<string, PreviewNode>;
    recordEntity?: string;
    records?: Record<string, PreviewNode>;
    control?: {
        role: 'text' | 'input' | 'button' | 'list' | 'image';
        label: string;
        value?: string;
        placeholder?: string;
        disabled?: boolean;
        navigateTo?: string;
        record?: { entityId: string; id: string };
        inputRecord?: { entityId: string; id: string };
        changeVariant?: { key: string; variantId: string };
        toggleVisibility?: string;
        changeState?: PreviewStateChange;
        changeRecordField?: PreviewRecordFieldChange;
        stateKey?: string;
        /** An input that shows and writes this text or number state. */
        valueState?: string;
        /** A label that reads this state's value, when it has one. */
        labelState?: string;
        x: number;
        y: number;
        width: number;
        height: number;
    };
}

/** Drawing projected from the graph, before image bytes have been prepared. */
export interface PreviewDrawing {
    /** Each named state's starting value, by key. */
    states?: Record<string, PreviewStateValue>;
    documentId: string;
    screens: {
        id: string;
        name: string;
        x: number;
        y: number;
        width: number;
        height: number;
        nodes: PreviewNode[];
        layouts?: { id: string; name: string }[];
        layoutChoice?: string | null;
    }[];
}

export interface PreviewApplication extends PreviewDrawing {
    /** What the prototype is called where it is played; links made before names have none. */
    name?: string;
    images: Record<string, string>;
}

const MAX_NAME = 200;

/** Bound on the drawing itself, measured as JSON without its image table. */
export const MAX_PREVIEW_BYTES = 8 * 1024 * 1024;
/** Bound on the image bytes one preview shows, measured as decoded files, not base64 text. */
export const MAX_PREVIEW_IMAGE_BYTES = 8 * 1024 * 1024;
/** Matches the editor's per-image limit (`MAX_IMAGE_BYTES`). */
const MAX_PREVIEW_IMAGE_FILE_BYTES = 5 * 1024 * 1024;
const IMAGE_URL = /^data:image\/(png|jpeg|gif|webp);base64,([a-z0-9+/]*={0,2})$/i;
/** Version 3 supports layout inspection and compatible input identities. Optional variant
 * artwork/actions extend the payload without invalidating existing shared snapshots; older
 * yes/no state fields (`booleans`, `toggleState`, `setState`, `stateKey`/`when`) are read into
 * today's typed states, so links shared before them still open. */
export const PREVIEW_PROTOCOL_VERSION = 3;
export const MAX_PREVIEW_NODES = 5000;
const MAX_DEPTH = 32;
const TAGS = new Set(['g', 'rect', 'ellipse', 'line', 'polyline', 'path', 'text', 'image']);
const NUMBERS = new Set([
    'x',
    'y',
    'width',
    'height',
    'rx',
    'ry',
    'r',
    'cx',
    'cy',
    'x1',
    'y1',
    'x2',
    'y2',
    'opacity',
    'stroke-width',
    'font-size',
    'font-weight',
    'letter-spacing'
]);
const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
const object = (value: unknown): Record<string, unknown> => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error('Invalid preview data.');
    }

    return value as Record<string, unknown>;
};
const string = (value: unknown): value is string => typeof value === 'string';
function attribute(key: string, value: unknown) {
    if (NUMBERS.has(key)) {
        return finite(value);
    }
    if (!string(value)) {
        return false;
    }
    switch (key) {
        case 'fill':
        case 'stroke':
            return (
                /^(#[0-9a-f]{6}|none|currentColor)$/i.test(value) ||
                (key === 'stroke' && value === 'var(--shape-stroke-color)')
            );
        case 'transform':
            return /^(?:(?:translate|rotate|scale)\([-+\d.eE ,]+\)\s*)+$/.test(value);
        case 'points':
            return /^[-+\d.eE ,]*$/.test(value);
        case 'd':
            return /^[MLCZ\d.eE +-]*$/.test(value);
        case 'stroke-dasharray':
            return /^[\d.]+(?: [\d.]+)*$/.test(value);
        case 'preserveAspectRatio':
            return value === 'xMidYMid meet' || value === 'xMidYMid slice' || value === 'none';
        case 'text-anchor':
            return value === 'start' || value === 'middle' || value === 'end';
        case 'font-family':
            return /^[\w\s,'"-]{1,200}$/.test(value);
        default:
            return false;
    }
}

/** Decoded size of a raster data URL, or undefined when it is not one. */
function imageBytes(url: unknown) {
    const data = string(url) ? IMAGE_URL.exec(url)?.[2] : undefined;
    if (data === undefined || data.length % 4 !== 0) {
        return undefined;
    }

    return (data.length / 4) * 3 - (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0);
}

/** Validates an image table entry by entry. Each data URL needs checking only once:
 * the editor checks it when it is prepared, the runtime when it first arrives. */
export function readPreviewImages(value: unknown): Record<string, string> {
    return Object.fromEntries(
        Object.entries(object(value ?? {})).map(([hash, url]) => {
            const bytes = imageBytes(url);
            if (!/^[a-f0-9]{64}$/.test(hash) || bytes === undefined) {
                throw new Error('Invalid preview image resource.');
            }
            if (bytes > MAX_PREVIEW_IMAGE_FILE_BYTES) {
                throw new Error(
                    'A preview image is larger than 5 MiB. Replace it with a smaller one.'
                );
            }

            return [hash, url as string];
        })
    );
}

const readRecordFieldChange = (value: unknown): PreviewRecordFieldChange => {
    const change = object(value);
    if (!string(change.entityId) || !string(change.fieldId)) {
        throw new Error('Invalid record field action.');
    }
    if (change.recordId !== undefined && !string(change.recordId)) {
        throw new Error('Invalid record field action.');
    }
    if (
        change.thenNavigateTo !== undefined &&
        (!string(change.thenNavigateTo) || !change.thenNavigateTo)
    ) {
        throw new Error('Invalid record field continuation.');
    }
    const recordId = change.recordId;
    const thenNavigateTo = change.thenNavigateTo;
    const extra = {
        ...(recordId ? { recordId } : {}),
        ...(thenNavigateTo ? { thenNavigateTo } : {})
    };
    if (change.change === 'set') {
        if (
            change.value !== null &&
            typeof change.value !== 'boolean' &&
            typeof change.value !== 'string' &&
            !(typeof change.value === 'number' && Number.isFinite(change.value))
        ) {
            throw new Error('Invalid record field value.');
        }

        return {
            entityId: change.entityId,
            fieldId: change.fieldId,
            change: 'set',
            value: change.value,
            ...extra
        };
    }
    if (change.change === 'add') {
        if (!finite(change.amount)) {
            throw new Error('Invalid record field amount.');
        }

        return {
            entityId: change.entityId,
            fieldId: change.fieldId,
            change: 'add',
            amount: change.amount,
            ...extra
        };
    }
    if (change.change === 'toggle' || change.change === 'reset') {
        return {
            entityId: change.entityId,
            fieldId: change.fieldId,
            change: change.change,
            ...extra
        };
    }

    throw new Error('Invalid record field action.');
};

/** Both ends validate before rendering. DOM construction never accepts arbitrary tags or attributes.
 * Images in `value.images` are validated here; `known` holds images validated earlier, which a
 * drawing may refer to without sending them again. The result's table has only the images it uses. */
export function readPreview(
    value: unknown,
    known: Readonly<Record<string, string>> = {}
): PreviewApplication {
    const app = object(value);
    const sent = readPreviewImages(app.images);
    if (
        new TextEncoder().encode(JSON.stringify({ ...app, images: undefined })).byteLength >
        MAX_PREVIEW_BYTES
    ) {
        throw new Error('Prototype exceeds the 8 MiB limit.');
    }
    if (!string(app.documentId) || !Array.isArray(app.screens) || !app.screens.length) {
        throw new Error(
            'Choose Page in a frame’s Type field and keep it visible on Canvas to preview.'
        );
    }
    const available = (hash: string) =>
        Object.hasOwn(sent, hash)
            ? sent[hash]
            : Object.hasOwn(known, hash)
              ? known[hash]
              : undefined;
    const images: Record<string, string> = {};
    const keys = new Set<string>();
    const screenIds = new Set<string>();
    const nodes: PreviewNode[] = [];
    const readNode = (value: unknown, depth: number): PreviewNode => {
        const node = object(value);
        if (
            depth > MAX_DEPTH ||
            nodes.length >= MAX_PREVIEW_NODES ||
            !string(node.key) ||
            keys.has(node.key) ||
            !string(node.tag) ||
            !TAGS.has(node.tag)
        ) {
            throw new Error('Invalid or excessively complex preview content.');
        }
        keys.add(node.key);
        const attrs = object(node.attrs);
        if (
            !Object.entries(attrs).every(([key, value]) => attribute(key, value)) ||
            (node.text !== undefined && !string(node.text))
        ) {
            throw new Error('Invalid preview drawing attributes.');
        }
        const result: PreviewNode = {
            key: node.key,
            tag: node.tag as PreviewNode['tag'],
            attrs: attrs as PreviewNode['attrs']
        };
        nodes.push(result);
        if (node.tag === 'image') {
            const url = string(node.image) ? available(node.image) : undefined;
            if (url === undefined) {
                throw new Error('A preview image resource is missing.');
            }
            result.image = node.image as string;
            images[result.image] = url;
        } else if (node.image !== undefined) {
            throw new Error('Only image elements may reference raster resources.');
        }
        if (node.text !== undefined) {
            result.text = node.text as string;
        }
        if (node.children !== undefined) {
            if (!Array.isArray(node.children)) {
                throw new Error('Invalid preview children.');
            }
            result.children = node.children.map((child) => readNode(child, depth + 1));
        }
        if (node.visibility !== undefined) {
            const visibility = object(node.visibility);
            if (
                !string(visibility.key) ||
                typeof visibility.initial !== 'boolean' ||
                (visibility.stateKey !== undefined && !string(visibility.stateKey)) ||
                (visibility.when !== undefined && typeof visibility.when !== 'boolean')
            ) {
                throw new Error('Invalid prototype visibility.');
            }
            const condition =
                visibility.condition !== undefined
                    ? readConditionTree(visibility.condition, stateKey, STATE_OPERANDS)
                    : visibility.stateKey !== undefined
                      ? ({
                            kind: 'equals',
                            left: { kind: 'state', stateId: visibility.stateKey as string },
                            right: { kind: 'value', value: (visibility.when as boolean) ?? true }
                        } satisfies Condition)
                      : undefined;
            result.visibility = {
                key: visibility.key,
                initial: visibility.initial,
                ...(condition ? { condition } : {})
            };
        }
        if (node.textState !== undefined) {
            result.textState = stateKey(node.textState);
        }
        if (node.variants !== undefined) {
            if (!string(node.variantKey)) {
                throw new Error('Invalid variant identity.');
            }
            if (
                !string(node.initialVariant) ||
                !Object.hasOwn(object(node.variants), node.initialVariant)
            ) {
                throw new Error('Invalid initial variant.');
            }
            result.initialVariant = node.initialVariant;
            result.variantKey = node.variantKey;
            result.variants = Object.fromEntries(
                Object.entries(object(node.variants)).map(([id, variant]) => {
                    if (!string(id)) {
                        throw new Error('Invalid variant ID.');
                    }

                    return [id, readNode(variant, depth + 1)];
                })
            );
        }
        if (node.records !== undefined) {
            if (!string(node.recordEntity) || !node.recordEntity) {
                throw new Error('Invalid record binding entity.');
            }
            result.recordEntity = node.recordEntity;
            result.records = Object.fromEntries(
                Object.entries(object(node.records)).map(([id, record]) => {
                    if (!id) {
                        throw new Error('Invalid record identity.');
                    }

                    return [id, readNode(record, depth + 1)];
                })
            );
        } else if (node.recordEntity !== undefined) {
            throw new Error('Missing record artwork.');
        }
        if (node.control !== undefined) {
            const c = object(node.control);
            if (
                !['text', 'input', 'button', 'list', 'image'].includes(String(c.role)) ||
                !string(c.label) ||
                !['x', 'y', 'width', 'height'].every((key) => finite(c[key])) ||
                (c.width as number) < 0 ||
                (c.height as number) < 0 ||
                [
                    'value',
                    'placeholder',
                    'navigateTo',
                    'stateKey',
                    'toggleVisibility',
                    'toggleState',
                    'valueState',
                    'labelState'
                ].some((key) => c[key] !== undefined && !string(c[key])) ||
                (c.disabled !== undefined && typeof c.disabled !== 'boolean')
            ) {
                throw new Error('Invalid preview control.');
            }
            if (
                [c.setState, c.toggleState, c.changeState].filter((item) => item !== undefined)
                    .length > 1 ||
                ((c.setState !== undefined ||
                    (c.changeState !== undefined && object(c.changeState).change !== 'toggle')) &&
                    c.toggleVisibility !== undefined)
            ) {
                throw new Error('Conflicting state actions.');
            }
            if (c.valueState !== undefined && c.role !== 'input') {
                throw new Error('Only inputs may write a state.');
            }
            const changeState =
                c.changeState !== undefined
                    ? readStateChange(c.changeState)
                    : c.setState !== undefined
                      ? readSetState(c.setState)
                      : c.toggleState !== undefined
                        ? { key: c.toggleState as string, change: 'toggle' as const }
                        : undefined;
            const changeVariant =
                c.changeVariant === undefined ? undefined : object(c.changeVariant);
            if (
                c.changeRecordField !== undefined &&
                (c.navigateTo !== undefined ||
                    c.toggleVisibility !== undefined ||
                    changeVariant ||
                    changeState)
            ) {
                throw new Error('Conflicting immediate and record actions.');
            }
            if (changeVariant && (!string(changeVariant.key) || !string(changeVariant.variantId))) {
                throw new Error('Invalid variant action.');
            }
            result.control = {
                role: c.role,
                label: c.label,
                value: c.value,
                placeholder: c.placeholder,
                disabled: c.disabled,
                navigateTo: c.navigateTo,
                ...(c.inputRecord === undefined
                    ? {}
                    : { inputRecord: readInputRecord(c.inputRecord, c.role) }),
                ...(c.record === undefined
                    ? {}
                    : { record: readNavigationRecord(c.record, c.navigateTo) }),
                ...(changeState ? { changeState } : {}),
                ...(c.changeRecordField === undefined
                    ? {}
                    : { changeRecordField: readRecordFieldChange(c.changeRecordField) }),
                ...(c.valueState === undefined ? {} : { valueState: c.valueState as string }),
                ...(c.labelState === undefined ? {} : { labelState: c.labelState as string }),
                ...(c.toggleVisibility === undefined
                    ? {}
                    : { toggleVisibility: c.toggleVisibility as string }),
                ...(changeVariant
                    ? {
                          changeVariant: {
                              key: changeVariant.key as string,
                              variantId: changeVariant.variantId as string
                          }
                      }
                    : {}),
                ...(c.stateKey === undefined ? {} : { stateKey: c.stateKey }),
                x: c.x,
                y: c.y,
                width: c.width,
                height: c.height
            } as PreviewNode['control'];
        }

        return result;
    };
    const screens = app.screens.map((value) => {
        const screen = object(value);
        if (
            !string(screen.id) ||
            screenIds.has(screen.id) ||
            !string(screen.name) ||
            !['x', 'y', 'width', 'height'].every((key) => finite(screen[key])) ||
            (screen.width as number) <= 0 ||
            (screen.height as number) <= 0 ||
            !Array.isArray(screen.nodes)
        ) {
            throw new Error('Invalid preview screen.');
        }
        if (
            screen.layoutChoice !== undefined &&
            screen.layoutChoice !== null &&
            !string(screen.layoutChoice)
        ) {
            throw new Error('Invalid layout choice.');
        }
        if (
            screen.layouts !== undefined &&
            (!Array.isArray(screen.layouts) ||
                screen.layouts.some((entry) => {
                    const layout = object(entry);

                    return !string(layout.id) || !string(layout.name);
                }))
        ) {
            throw new Error('Invalid layout choices.');
        }
        screenIds.add(screen.id);
        // Keys need only be unique within a screen; a document instance belongs to one root.
        keys.clear();

        return {
            id: screen.id,
            name: screen.name,
            x: screen.x as number,
            y: screen.y as number,
            width: screen.width as number,
            height: screen.height as number,
            nodes: screen.nodes.map((node) => readNode(node, 0)),
            ...(screen.layouts === undefined
                ? {}
                : {
                      layouts: (screen.layouts as { id: string; name: string }[]).map(
                          ({ id, name }) => ({ id, name })
                      )
                  }),
            ...(screen.layoutChoice === undefined
                ? {}
                : { layoutChoice: screen.layoutChoice as string | null })
        };
    });
    if (
        nodes.some((node) => {
            const target =
                node.control?.navigateTo ?? node.control?.changeRecordField?.thenNavigateTo;

            return Boolean(target && !screenIds.has(target));
        })
    ) {
        throw new Error('A button refers to a missing or hidden page. Choose another target.');
    }

    const imageTotal = Object.values(images).reduce((total, url) => total + imageBytes(url)!, 0);
    if (imageTotal > MAX_PREVIEW_IMAGE_BYTES) {
        throw new Error('Prototype images exceed the 8 MiB limit. Remove or reduce some images.');
    }

    const rawStates = object(app.states ?? app.booleans ?? {});
    const states: Record<string, PreviewStateValue> = {};
    for (const [key, value] of Object.entries(rawStates)) {
        stateKey(key);
        if (
            typeof value !== 'boolean' &&
            !finite(value) &&
            !(string(value) && value.length <= MAX_CONDITION_TEXT)
        ) {
            throw new Error('Invalid prototype state.');
        }
        states[key] = value as PreviewStateValue;
    }
    const has = (key: string) => Object.hasOwn(states, key);
    if (
        nodes.some(
            (node) =>
                (node.visibility?.condition &&
                    conditionOperands(node.visibility.condition).some(
                        (operand) => operand.kind === 'state' && !has(operand.stateId)
                    )) ||
                (node.textState !== undefined && !has(node.textState)) ||
                (node.control?.labelState !== undefined && !has(node.control.labelState)) ||
                (node.control?.valueState !== undefined &&
                    (!has(node.control.valueState) ||
                        typeof states[node.control.valueState] === 'boolean')) ||
                (node.control?.changeState !== undefined &&
                    (!has(node.control.changeState.key) ||
                        (node.control.changeState.change === 'toggle' &&
                            typeof states[node.control.changeState.key] !== 'boolean') ||
                        (node.control.changeState.change === 'set' &&
                            typeof states[node.control.changeState.key] !==
                                typeof node.control.changeState.value) ||
                        (node.control.changeState.change === 'add' &&
                            typeof states[node.control.changeState.key] !== 'number')))
        )
    ) {
        throw new Error('Unavailable prototype state.');
    }
    const visibilityKeys = new Set<string>();
    for (const node of nodes) {
        if (node.visibility) {
            if (visibilityKeys.has(node.visibility.key)) {
                throw new Error('Duplicate visibility identity.');
            }
            visibilityKeys.add(node.visibility.key);
        }
    }
    if (
        nodes.some(
            (node) =>
                node.control?.toggleVisibility !== undefined &&
                !visibilityKeys.has(node.control.toggleVisibility)
        )
    ) {
        throw new Error('Unavailable visibility target.');
    }
    const targets = new Map<string, Record<string, PreviewNode>>();
    for (const node of nodes) {
        if (node.variantKey && node.variants) {
            if (targets.has(node.variantKey)) {
                throw new Error('Duplicate variant identity.');
            }
            targets.set(node.variantKey, node.variants);
        }
    }
    for (const node of nodes) {
        const action = node.control?.changeVariant;
        if (action && !Object.hasOwn(targets.get(action.key) ?? {}, action.variantId)) {
            throw new Error('Unavailable variant action target.');
        }
    }

    return {
        ...(string(app.name) ? { name: app.name.slice(0, MAX_NAME) } : {}),
        documentId: app.documentId,
        screens,
        images,
        ...(app.states === undefined && app.booleans === undefined
            ? {}
            : { states: states as Record<string, PreviewStateValue> })
    };
}

const STATE_OPERANDS = new Set(['state', 'value'] as const);

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function stateKey(value: unknown): string {
    if (!string(value) || !value || FORBIDDEN_KEYS.has(value)) {
        throw new Error('Invalid prototype state key.');
    }

    return value;
}

/** Snapshots before typed states stored a yes/no assignment as its own action. */
function readSetState(value: unknown): PreviewStateChange {
    const action = object(value);
    if (!string(action.key) || typeof action.value !== 'boolean') {
        throw new Error('Invalid set-state action.');
    }

    return { key: action.key, change: 'set', value: action.value };
}

function readStateChange(value: unknown): PreviewStateChange {
    const action = object(value);
    const key = stateKey(action.key);
    if (action.change === 'toggle' || action.change === 'reset') {
        return { key, change: action.change };
    }
    if (action.change === 'add') {
        if (!finite(action.amount)) {
            throw new Error('Invalid state action.');
        }

        return { key, change: 'add', amount: action.amount };
    }
    if (
        action.change !== 'set' ||
        (typeof action.value !== 'boolean' &&
            !finite(action.value) &&
            !(string(action.value) && action.value.length <= MAX_CONDITION_TEXT))
    ) {
        throw new Error('Invalid state action.');
    }

    return { key, change: 'set', value: action.value as PreviewStateValue };
}

function readNavigationRecord(value: unknown, target: unknown): { entityId: string; id: string } {
    const record = object(value);
    if (
        !string(target) ||
        !target ||
        !string(record.entityId) ||
        !record.entityId ||
        !string(record.id) ||
        !record.id
    ) {
        throw new Error('Invalid navigation record.');
    }

    return { entityId: record.entityId, id: record.id };
}

function readInputRecord(value: unknown, role: unknown): { entityId: string; id: string } {
    if (role !== 'input') {
        throw new Error('Only inputs may have record input identity.');
    }

    return readNavigationRecord(value, 'input');
}
