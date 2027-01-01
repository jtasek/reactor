import type {
    Frame,
    Component,
    ShapeInput,
    VariableType,
    VariableDimension,
    PackageIdentity
} from './types';
import type { DataList, DataType, DataValue } from './dataTypes';

/** Who made a batch: the person using this copy, or an AI request they accepted. */
export type Provenance = { kind: 'person' } | { kind: 'ai'; model: string; requestId: string };

/**
 * A reference is an ID the document has, or the key of a record an earlier
 * operation of the same batch adds. Templates are text: their `${...}` parts may
 * hold any variable key of the batch, and a part holding none stays as written.
 */
export interface AddVariable {
    op: 'addVariable';
    source?: PackageIdentity;
    key: string;
    name: string;
    type: VariableType;
    value: unknown;
    /** Legacy input, retained for older recordings and clipboard payloads. */
    darkValue?: string;
    dimensionId?: string;
    dimension?: VariableDimension;
    modeValues?: Record<string, string | number>;
    alias?: string;
}

/** Adds a component copied from a library, which keeps its ID. */
export interface AddComponent {
    op: 'addComponent';
    component: Component;
}

/** Adds a shape on top of the others; its bindings, overrides and component are references. */
export interface AddShape {
    op: 'addShape';
    key: string;
    shape: ShapeInput;
}

export interface AddGroup {
    op: 'addGroup';
    name: string;
    rotation: number;
    shapes: string[];
}

/**
 * Changes a variable the document has: its name, its value, or both. A text
 * variable's value is a template, as when added.
 */
export interface UpdateVariable {
    op: 'updateVariable';
    source?: PackageIdentity;
    variable: string;
    name?: string;
    value?: unknown;
    /** Legacy input. */
    darkValue?: string | null;
    dimensionId?: string | null;
    modeValues?: Record<string, string | number | null>;
    /** A source reference, or null to keep the resolved value as a literal. */
    alias?: string | null;
}

/** Deletes a variable; what followed it keeps its value, as deleting it in the editor does. */
export interface DeleteVariable {
    op: 'deleteVariable';
    variable: string;
}

/**
 * Changes fields of a shape the document has, each as `addShape` takes it; a
 * property explicitly set stops following its variable, even for the same value,
 * unless `changes.bindings` explicitly binds it again. Its type cannot change.
 */
type ShapeChanges = ShapeInput extends infer S
    ? S extends ShapeInput
        ? Partial<Omit<S, 'parentFrameId' | 'interaction' | 'margin' | 'constraints'>> & {
              parentFrameId?: string | null;
              /** Null takes the margin away. */
              margin?: import('./types').Sides | null;
              /** Null clears the constraints. */
              constraints?: import('./types').Constraints | null;
              interaction?: import('./types').RoleSettings | null;
              /** An instance's repeated list; null removes it. */
              dataList?: DataList | null;
          }
        : never
    : never;

export interface UpdateShape {
    op: 'updateShape';
    shape: string;
    changes: ShapeChanges;
}

/** Deletes shapes the document has, and the groups this empties. */
export interface DeleteShapes {
    op: 'deleteShapes';
    shapes: string[];
}

/** Deletes a group the document has, keeping its shapes. */
export interface DeleteGroup {
    op: 'deleteGroup';
    group: string;
}

/**
 * Operations that change or delete a record name one the document has, not a
 * key, and each record changes in one operation of a batch at most. Nothing else
 * of the batch may refer to a record it deletes.
 */
/** Package imports may explicitly add or replace a dimension. */
export interface SetDimension {
    op: 'setDimension';
    dimension: VariableDimension;
}

export interface AddFrame {
    op: 'addFrame';
    key: string;
    frame: Omit<Frame, 'id'>;
}
export interface UpdateFrame {
    op: 'updateFrame';
    frame: string;
    changes: Partial<
        Pick<
            Frame,
            | 'kind'
            | 'name'
            | 'position'
            | 'size'
            | 'layoutOrder'
            | 'sizing'
            | 'modeOverrides'
            | 'bindings'
        >
    > & {
        /** `null` takes the margin away. */
        margin?: Frame['margin'] | null;
        fill?: Frame['fill'] | null;
        stroke?: Frame['stroke'] | null;
        borderWidth?: Frame['borderWidth'] | null;
        cornerRadius?: Frame['cornerRadius'] | null;
        clipContent?: Frame['clipContent'] | null;
        constraints?: Frame['constraints'] | null;
        parentFrameId?: string | null;
        stack?: Frame['stack'] | null;
        layoutId?: string | null;
        layoutMode?: 'auto' | null;
        responsiveLayouts?: Frame['responsiveLayouts'] | null;
        /** `true` on a Screen makes it the prototype's start; `null` clears it. */
        start?: true | null;
    };
}
export interface DeleteFrame {
    op: 'deleteFrame';
    frame: string;
}

/** A field `addEntity` adds. Its key is local to the entity. */
export interface NewDataField {
    key: string;
    name: string;
    type: DataType;
    required?: boolean;
    options?: string[];
    /** A reference field's entity: an ID, this entity's key, or the key of an earlier one. */
    targetEntity?: string;
}

/**
 * A sample record. Values are by field ID, or by field key for an entity the batch adds; a
 * reference value is a record ID or the key of a record this or an earlier operation adds.
 */
export interface NewDataRecord {
    key?: string;
    values: Record<string, DataValue>;
}

/** Adds an entity with its fields and sample records; every record must pass validation. */
export interface AddEntity {
    op: 'addEntity';
    key: string;
    name: string;
    fields: NewDataField[];
    /** The key of the text field that names its records. */
    labelField?: string;
    records?: NewDataRecord[];
}

/** Adds sample records to an entity the document has or an earlier operation adds. */
export interface AddRecords {
    op: 'addRecords';
    entity: string;
    records: NewDataRecord[];
}

export type Operation =
    | AddEntity
    | AddRecords
    | AddFrame
    | UpdateFrame
    | DeleteFrame
    | SetDimension
    | AddVariable
    | AddComponent
    | AddShape
    | AddGroup
    | UpdateVariable
    | DeleteVariable
    | UpdateShape
    | DeleteShapes
    | DeleteGroup;

export interface Batch {
    documentId: string;
    by: Provenance;
    operations: Operation[];
    /**
     * Opaque document-session revision captured at inspection. When supplied,
     * applying or checking the batch fails if the document changed since.
     */
    revision?: string;
    /**
     * Paste only: keep values copied instances saved for properties an imported
     * component no longer exposes. Authored batches cannot add unknown properties.
     */
    retainOverrides?: boolean;
}

export interface StageOptions {
    retainOverrides?: boolean;
}

/** Whether a batch would apply, or why not: the operation, by its place in the batch, and the problem. */
export type OperationsCheck =
    | { valid: true }
    | { valid: false; operation?: number; problem: string };

/** The IDs of the records a batch added, by key, or why none of it was applied. */
export type BatchResult =
    | { applied: true; ids: Record<string, string> }
    | { applied: false; problem: string };
