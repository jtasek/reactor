import type { DocumentSizeConfiguration } from './services/documentSizeConfiguration';
import type { ViewportPreset } from './services/viewportPresets';
import type { AccessibilityRules } from '../preview/accessibilityRules';
import type { ErrorReportConfiguration } from './services/errorReport';
import type { ContainerStates } from './containerState';
import type { projectScreenViews } from './screenProjection';
import type { DataEntity, DataField, DataRecord, DataRule, DataValue } from './dataTypes';
import type { EditorSession } from './session';
import type { Condition } from '../shared/conditions';
import type { FrameLayout } from './frameLayout';
import type { FrameState } from './frameState';
import type { DocumentAccess } from './documentAccess';
import { Context } from './index';
import type { GroupFrame } from './membership';
import type { LucideIcon } from 'lucide-react';
import type { ScreenViewAddress } from '../events/types';

export type Orientation = 'horizontal' | 'vertical';

export type Point = {
    x: number;
    y: number;
};

export type Vector = {
    x: number;
    y: number;
};

export type Box = {
    bottomRight: Point;
    height: number;
    topLeft: Point;
    width: number;
};

export type Side = 'left' | 'right' | 'top' | 'bottom';

export type ResizeHandlerType =
    | 'bottomLeft'
    | 'bottomRight'
    | 'middleBottom'
    | 'middleLeft'
    | 'middleRight'
    | 'middleTop'
    | 'topLeft'
    | 'topRight';

/** A corner of a box. */
export type Corner = Extract<
    ResizeHandlerType,
    'topLeft' | 'topRight' | 'bottomRight' | 'bottomLeft'
>;

export type Size = {
    height: number;
    width: number;
};

export interface AxisSizing {
    mode: 'fixed' | 'hug' | 'fill';
    min?: number;
    max?: number;
}

/** Authored rules; calculated sizes stay in the local layout projection. */
export type Sizing = Partial<Record<keyof Size, AxisSizing>>;

export interface HashTable<T> {
    [key: string]: T;
}

export interface Guide {
    id: string;
    locked: boolean;
    name: string;
    orientation: Orientation;
    position: Point;
    visible: boolean;
}

/** Local artwork color context; never changes document geometry. */
export type VariableContext = Readonly<Record<string, string>>;

export interface PackageIdentity {
    packageId: string;
    tokenId: string;
}

export interface VariableDimension {
    source?: PackageIdentity;
    id: string;
    name: string;
    order: number;
    defaultModeId: string;
    /** Absent means manual selection; thresholds are opt-in and independent per dimension. */
    selection?: 'width';
    modes: Record<string, { id: string; name: string; order: number; minWidth?: number }>;
}

/** What a variable holds; a property may use a variable of its own kind. */
export type VariableType = 'color' | 'number' | 'text' | 'boolean';

type VariableOf<T extends VariableType, V> = {
    source?: PackageIdentity;
    id: string;
    name: string;
    type: T;
    /** Base value; colors and numbers may also supply overrides keyed by mode ID. */
    values: { default: V };
    /** Same-type source by ID; default is retained as the fallback while following it. */
    alias?: string;
};

/** A named value kept in a document, written into the shape properties bound to it. */
export type Variable =
    | (VariableOf<'color', string> & {
          dimensionId?: string;
          values: { default: string; [modeId: string]: string };
      })
    | (VariableOf<'number', number> & {
          dimensionId?: string;
          values: { default: number; [modeId: string]: number };
      })
    | (VariableOf<'text', string> & {
          dimensionId?: string;
          values: { default: string; [modeId: string]: string };
      })
    | VariableOf<'boolean', boolean>;

export interface Grid {
    width: number;
    visible: boolean;
    factor: number;
    height: number;
}

/** A length for each side of a box, in canvas units: see `src/app/boxModel.ts`. */
export interface Sides {
    top: number;
    right: number;
    bottom: number;
    left: number;
}

/** How a border's line is drawn. */
export type BorderStyle = 'solid' | 'dashed' | 'dotted';

/** How a shape or frame is pinned along one axis inside its parent frame. */
export type ConstraintAxis = 'start' | 'end' | 'center' | 'scale' | 'both';

/** Non-stack pinning rules inside a parent frame. */
export interface Constraints {
    horizontal: ConstraintAxis;
    vertical: ConstraintAxis;
}

/** How an image fits inside its bounds. */
export type ImageFit = 'cover' | 'contain' | 'fill';

/** Horizontal text alignment. */
export type TextAlign = 'left' | 'center' | 'right';

/** Fields every shape carries, whatever its geometry. */
export interface ShapeBase {
    /** The variable each property follows, by property key, while it holds its value. */
    bindings?: Record<string, string>;
    bounds?: Box;
    description?: string;
    /** The color it is filled with (or text color for text shapes), as `#rrggbb`; unfilled when unset. */
    fill?: string;
    id: string;
    locked: boolean;
    name: string;
    /** How opaque it is drawn, from 0, clear, to 1, the default. */
    opacity?: number;
    order: string;
    /** Logical overlay layer membership; orthogonal to z-order, frames, and groups. */
    layerId?: string;
    /** Explicit membership; geometry stays in canvas coordinates. */
    parentFrameId?: string;
    layoutOrder?: number;
    sizing?: Sizing;
    rotation?: number;
    selected: boolean;
    /** The color its outline is drawn in, as `#rrggbb`; the default outline when unset. */
    stroke?: string;
    /** How thick its outline is drawn; `DEFAULT_BORDER_WIDTH` when unset. */
    borderWidth?: number;
    /** Solid when unset. */
    borderStyle?: BorderStyle;
    /** Space kept clear around it; a stack adds it to its gap and padding. */
    margin?: Sides;
    /** Non-stack pinning rules inside a parent frame. */
    constraints?: Constraints;
    visible: boolean;
}

export interface Rectangle extends ShapeBase {
    type: 'rectangle';
    position: Point;
    size: Size;
    /** How round its corners are; drawn at most half its shorter side. */
    cornerRadius?: number;
}

export interface Image extends ShapeBase {
    type: 'image';
    position: Point;
    size: Size;
    source: string;
    /** How the image fits inside its bounds; defaults to `'contain'`. */
    fit?: ImageFit;
    /** How round its corners are; drawn at most half its shorter side. */
    cornerRadius?: number;
}

export interface Ellipse extends ShapeBase {
    type: 'ellipse';
    position: Point;
    size: Size;
}

export interface Line extends ShapeBase {
    type: 'line';
    start: Point;
    end: Point;
    /** An arrowhead at `end`. */
    arrow?: true;
}

/** A point of a path, with the handles that bend the curve into and out of it. */
export interface PathPoint extends Point {
    in?: Point;
    out?: Point;
}

/**
 * Straight between points without handles, curved where a handle bends it.
 * `points` and their `in`/`out` handles are in local coordinates relative to `position`.
 */
export interface Path extends ShapeBase {
    type: 'path';
    position: Point;
    points: PathPoint[];
    /** Joins the last point back to the first, enclosing an area a fill colors. */
    closed?: true;
}

/** How a text shape sizes itself horizontally and vertically. */
export type TextSizingMode = 'auto-width' | 'auto-height' | 'fixed';

/** `position` is the left end of the text baseline. */
export interface Text extends ShapeBase {
    type: 'text';
    position: Point;
    /** What `value` is made from while it holds the text it makes: see `resolveTemplate`. */
    template?: string;
    value: string;
    fontSize?: number;
    fontWeight?: number;
    /** Horizontal text alignment; defaults to `'left'`. */
    textAlign?: TextAlign;
    /** Line height as a positive multiplier of `fontSize`; defaults to 1.2. */
    lineHeight?: number;
    /** Extra tracking between characters in canvas units. */
    letterSpacing?: number;
    /** CSS font family stack; defaults to `Roboto, sans-serif`. */
    fontFamily?: string;
    /** Optional wrapping limit in canvas units; zero/absent keeps single-line behavior. */
    wrapWidth?: number;
    /** Explicit sizing mode; absent infers auto-height when `wrapWidth > 0`, else auto-width. */
    sizingMode?: TextSizingMode;
    /** Local measured lines, never serialized or shared. */
    textLayout?: { lines: string[]; lineHeight: number };
}

/** A live reference to a component's source shapes. */
export interface InstanceShape extends ShapeBase {
    /** Binds sample records or the selected navigation record in Prototype, not the canvas. */
    dataList?: import('./dataTypes').DataList;
    /** Explicit alternate source within the component family. */
    variantId?: string;
    /** Opt-in automatic selection; absent preserves the explicit/default source. */
    variantMode?: 'auto';
    /** Local resolved source for this instance path, never serialized or shared. */
    layoutSize?: Size;
    projectedSource?: import('./componentSource').ComponentSource;
    /** Authored mode IDs by dimension; an absent entry inherits. */
    modeOverrides?: VariableContext;
    /** Absent inherits the source; none explicitly removes its semantic role. */
    interaction?: RoleSettings;
    /** Independent actions. Empty instance settings inherit; null Activate explicitly does nothing. */
    interactions?: InteractionSettings;
    /** Local prototype visibility starts here; canvas visibility remains independent. */
    prototypeVisible?: boolean;
    /**
     * In the prototype, shown while this condition over named state values holds. Without one,
     * or while it names a missing state, `prototypeVisible` decides.
     */
    prototypeVisibleWhen?: Condition;
    /**
     * Exposed property ID → named state ID. In the prototype the property shows the state's value,
     * and an input's value property also writes what is typed into it. The canvas stays authored.
     */
    stateBindings?: Record<string, string>;
    type: 'instance';
    componentId: string;
    position: Point;
    /** Optional overridden size; absent uses the component source's intrinsic bounds. */
    size?: Size;
    overrides: Record<string, PropertyValue | { variableId: string }>;
}

export interface NavigateAction {
    type: 'navigate';
    screenId: string;
}

export interface ChangeVariantAction {
    type: 'changeVariant';
    instanceId: string;
    variantId: string;
    screenId?: never;
}

export interface ToggleVisibilityAction {
    type: 'toggleVisibility';
    instanceId: string;
    screenId?: never;
}

export type StateValue = string | number | boolean;

/**
 * Changes a named state value: `set` to a value of its type, `toggle` a yes/no value, `reset` to
 * its initial value. Older `toggleState` and `setState` actions are read into this shape.
 */
export type StateAction =
    | {
          type: 'state';
          change: 'set';
          stateId: string;
          value: StateValue;
          amount?: never;
          screenId?: never;
      }
    | {
          type: 'state';
          change: 'add';
          stateId: string;
          amount: number;
          value?: never;
          screenId?: never;
      }
    | {
          type: 'state';
          change: 'toggle' | 'reset';
          stateId: string;
          value?: never;
          amount?: never;
          screenId?: never;
      };

/**
 * A named value of the player session, with the value it starts with. Without `type` it is a
 * yes/no value, as every value was before text and number values.
 */
export type PrototypeValue =
    | { id: string; name: string; type?: undefined; initial: boolean }
    | { id: string; name: string; type: 'text'; initial: string }
    | { id: string; name: string; type: 'number'; initial: number };

/**
 * Changes a field of the player's current record in session memory: `set` to a value of its
 * type, `add` to a number, `toggle` a yes/no field, or `reset` back to the authored value.
 * Optionally navigates to another page only after validation succeeds (`then`).
 */
export type RecordFieldAction = (
    | {
          type: 'recordField';
          change: 'set';
          entityId: string;
          fieldId: string;
          value: DataValue;
          amount?: never;
          screenId?: never;
      }
    | {
          type: 'recordField';
          change: 'add';
          entityId: string;
          fieldId: string;
          amount: number;
          value?: never;
          screenId?: never;
      }
    | {
          type: 'recordField';
          change: 'toggle' | 'reset';
          entityId: string;
          fieldId: string;
          value?: never;
          amount?: never;
          screenId?: never;
      }
) & {
    /** Continuation run only after the editor host confirms this record change succeeded. */
    then?: NavigateAction;
};

export type ActivationAction =
    | NavigateAction
    | ChangeVariantAction
    | ToggleVisibilityAction
    | StateAction
    | RecordFieldAction;

export interface InteractionSettings {
    activate?: ActivationAction | null;
}

export type PropertyValue = string | number | boolean;

export interface ComponentProp {
    id: string;
    label: string;
    shapeId: string;
    key: string;
}

export type ComponentRole = 'text' | 'input' | 'button' | 'list' | 'image';

/** Semantic property names refer to existing exposed property IDs, never copied values. */
export interface RoleSettings {
    role: ComponentRole | 'none';
    props: Record<string, string>;
    /** Explicit input identity shared by compatible instances across screen layouts. */
    controlId?: string;
}

export type Shape = Rectangle | Image | Ellipse | Line | Path | Text | InstanceShape;

type ShapeMetadata = Exclude<keyof ShapeBase, 'bounds' | 'description' | 'order' | 'rotation'>;

/**
 * What a caller supplies to create a shape: its type and geometry, plus any
 * metadata to override. The factory fills in the remaining metadata, and the
 * store assigns the draw order.
 */
export type ShapeInput = Shape extends infer S
    ? S extends Shape
        ? Omit<S, ShapeMetadata | 'order'> & Partial<Pick<S, ShapeMetadata>>
        : never
    : never;

export interface Group {
    id: string;
    locked: boolean;
    name: string;
    /** Degrees the group's box is turned by; its shapes carry their own rotations. */
    rotation?: number;
    shapesIds: string[];
    visible: boolean;
}

export interface Layer {
    id: string;
    name: string;
    /** Display order in the Layers panel (fractional index, sorted ascending). */
    order: string;
    /** Optional badge/overlay color (`#rrggbb`) for blueprint/discipline identification. */
    color?: string;
    /** Layer-wide opacity multiplier in `[0, 1]` (defaults to `1` when unset). */
    opacity?: number;
    locked: boolean;
    visible: boolean;
}

export interface Component {
    /** Alternate components selectable by instances of this component. */
    variantIds?: string[];
    responsiveVariants?: {
        source: 'screen' | 'parent';
        rules: { minWidth: number; variantId: string }[];
    };
    interaction?: RoleSettings;
    /** Independent source actions; empty settings or null Activate explicitly do nothing. */
    interactions?: InteractionSettings;
    id: string;
    /** Rotation of the source's selection frame; its shapes carry their own geometry. */
    rotation?: number;
    /** Source members live only in the definition; the canvas shows instances. */
    sourceOnly?: boolean;
    parentId?: string;
    locked: boolean;
    name: string;
    shapesIds: string[];
    props?: ComponentProp[];
    /** Imported library source shapes live here rather than on the canvas. */
    sourceShapes?: HashTable<Shape>;
    library?: { documentId: string; hash: string };
    visible: boolean;
}

/** Whether this copy has changes of a document to undo or redo. */
export interface UndoHistory {
    canUndo: boolean;
    canRedo: boolean;
}

export interface Camera {
    position: Point;
    scale: number;
}

/** A free-positioned screen boundary; its parent and children keep canvas coordinates. */
export interface StackRules {
    direction: 'row' | 'column';
    gap: number;
    /** Padding on every side; `paddingSides`, when set, replaces it side by side. */
    padding: number;
    paddingSides?: Sides;
    align: 'start' | 'center' | 'end';
}

export interface ResponsiveLayoutRule {
    minWidth: number;
    layoutId: string;
}

export interface Frame {
    /** Numeric variable IDs for fixed dimensions and stack spacing. */
    bindings?: Record<string, string>;
    /** Authored mode IDs by dimension; an absent entry inherits. */
    modeOverrides?: VariableContext;
    kind?: 'frame' | 'screen' | 'view';
    /** Screens are source definitions; every canvas placement is a separate view. */
    definitionOnly?: true;
    /** The Screen a prototype starts on. Read through `startScreen`, which settles ties. */
    start?: true;
    /** A separate artwork tree owned by its parent screen, never a destination. */
    screenLayout?: true;
    /** Screen rules by rule ID, so people adding rules at once keep both; a rule's
     * screen ID selects its default artwork. */
    responsiveLayouts?: Record<string, ResponsiveLayoutRule>;
    /** Explicit layout inspection choice on a Screen view; absent uses the default. */
    layoutId?: string;
    layoutMode?: 'auto';
    /** A placed view references its screen definition; its box is view-local. */
    screenId?: string;
    stack?: StackRules;
    /** Space kept clear around it in its parent's stack. */
    margin?: Sides;
    /** Visual background color (`#rrggbb`); unfilled when unset. */
    fill?: string;
    /** Visual border color (`#rrggbb`); unstroked when unset. */
    stroke?: string;
    /** Visual border thickness in canvas units. */
    borderWidth?: number;
    /** Corner radius in canvas units, clamped to half the shorter side when drawn. */
    cornerRadius?: number;
    /** Whether child shapes are clipped to the frame's bounds. */
    clipContent?: boolean;
    /** Non-stack pinning rules inside a parent frame. */
    constraints?: Constraints;
    id: string;
    parentFrameId?: string;
    layoutOrder?: number;
    sizing?: Sizing;
    name: string;
    position: Point;
    size: Size;
    locked: boolean;
    visible: boolean;
}

export interface Document {
    /** Named prototype state values of every type; the collection keeps its first name. */
    prototypeBooleans: HashTable<PrototypeValue>;
    dataEntities: HashTable<DataEntity>;
    dataFields: HashTable<DataField>;
    dataRecords: HashTable<DataRecord>;
    dataRules: HashTable<DataRule>;
    frames: HashTable<Frame>;
    framesIds: string[];
    /** Local projection; never saved or shared. */
    frameStates: Record<string, FrameState>;
    frameLayout: FrameLayout;
    /** Cached editor artwork, independent of selection and view placement. */
    screenViewGeometry: ReturnType<typeof projectScreenViews>;
    /** Local: whether modes or wrapping need contextual geometry on the Canvas. */
    contextualGeometry: boolean;
    /** Local selection; never saved or shared. */
    selectedFrameId?: string;
    id: string;
    author: string;
    camera: Camera;
    created: Date;
    createdBy: string;
    /** When the document was moved to Recently Deleted, which deletes it for good 30 days later. */
    deleted?: Date;
    description?: string;
    /** Saved as a template: offered in the template picker instead of among documents. */
    template?: boolean;
    grid: Grid;
    componentsIds: string[];
    components: HashTable<Component>;
    sourceOnlyShapesIds: ReadonlySet<string>;
    selectedComponentsIds: string[];
    componentFrames: Record<string, GroupFrame | undefined>;
    /** The shapes of the document's own components. */
    componentMembersIds: ReadonlySet<string>;
    /** Local projection of which shapes their containers hide or lock; never saved or shared. */
    containerStates: ContainerStates;
    /** Whether anything is hidden; see `hasHidden`. */
    hasHiddenItems: boolean;
    /** Runtime source editing context; other scene shapes are hidden while it is open. */
    editingComponentId: string | null;
    groupsIds: string[];
    selectedGroupsIds: string[];
    groupFrames: Record<string, GroupFrame | undefined>;
    groups: HashTable<Group>;
    selectedLayersIds: string[];
    layers: HashTable<Layer>;
    layersIds: string[];
    locked: boolean;
    modified: Date;
    modifiedBy: string;
    name: string;
    guides: HashTable<Guide>;
    guidesIds: string[];
    selectedShapes: Shape[];
    selectedShapesIds: string[];
    /**
     * Runtime: the selected shapes, as their `selected` flags say, listed so that
     * reading the selection does not read every shape. Written only through
     * `shapeSelection.ts`; read `selectedShapesIds`.
     */
    shapeSelection: string[];
    selectionExtent: Box | null;
    movableSelectedItems: string[][];
    editableSelectedShapesIds: string[];
    shapes: HashTable<Shape>;
    shapesIds: string[];
    /** Runtime: the layer isolated in this tab, derived from `state.session.isolatedLayerId`. */
    isolatedLayerId: string | null;
    tags: string[];
    /**
     * The tone picked for a tag, by its `tagKey`; a tag without one, or with a value that
     * is not a tone, takes its name's.
     */
    tagTones: Record<string, string>;
    dimensions: HashTable<VariableDimension>;
    variables: HashTable<Variable>;
    /** Sorted by name, then id. */
    variablesIds: string[];
}

/** Runtime metadata kept in the plain command/tool registries, never document or store state. */
export interface Icon {
    component: LucideIcon;
    color?: string;
    fill?: string;
    size: number;
}

export type Action = (context: Context) => void;
export type ActionGuard = (context: Context) => boolean;
export type ActionWithParam<T> = (context: Context, param: T) => void;
/** An action that answers its caller, as copying answers with the clipboard text. */
export type ActionWithResult<R> = (context: Context) => R;
export type ActionWithParamAndResult<T, R> = (context: Context, param: T) => R;

/**
 * Whether a command can run now. It may only read state, so the UI can evaluate
 * it while rendering and stay in sync as the state changes.
 */
export type CommandGuard = (context: Pick<Context, 'state'>) => boolean;

/** Where a command is offered as a button. */
export type CommandPlace = 'commandBar' | 'inspector';

/** What a command acts on: one shape, a group selected as one, a layer, or several items. */
export type CommandScope = 'shape' | 'group' | 'layer' | 'selection' | 'layers' | 'components';

export interface Command {
    id: string;
    category: string;
    description?: string;
    icon?: Icon;
    name: string;
    regex?: RegExp;
    shortcut?: string;
    /**
     * The browser clipboard event that runs the command when its shortcut is
     * pressed, so it gets the event's data without asking to read the clipboard.
     */
    clipboardEvent?: 'copy' | 'cut' | 'paste';
    /**
     * Runs only from its keys: the command line leaves it out, and while it cannot run
     * its keys are left to the page, as Enter on a focused button.
     */
    keysOnly?: true;
    /** Where the command is offered as a button; in the command bar unless named. */
    places?: CommandPlace[];
    /** The items whose menus offer the command. */
    scopes?: CommandScope[];
    /** Its place in those menus, lowest first. */
    menuOrder?: number;
    canExecute: CommandGuard;
    /** Whether a command that switches something on and off has it on now. */
    isOn?: CommandGuard;
    execute: Action;
    shouldDeactivate?: ActionGuard;
}

/** What a notification tells: each kind is shown in a color of its own. */
export type NotificationType = 'info' | 'success' | 'warning' | 'error';

export interface Notification {
    id: string;
    created: Date;
    scope?: string;
    message: string;
    type: NotificationType;
    /** A link that does what the notification suggests. */
    link?: { label: string; url: string };
}

/**
 * Whether someone is signed in: `loading` until the server is asked, and
 * `unavailable` when it has no accounts.
 */
export type Account =
    | { kind: 'loading' }
    | { kind: 'unavailable' }
    | { kind: 'signedOut' }
    | { kind: 'signedIn'; id: string; name: string; email: string; image?: string | null };

/**
 * Whether the server offers AI to the person signed in, never signed out or without a
 * provider; or whether the chat answers from the local test model instead.
 */
export type AiAvailability = 'available' | 'local' | 'unavailable';

/** Whether this copy's documents are saved, and signed in synced; `reason` says why they are not saved. */
export type SaveStatus =
    | { kind: 'saved' }
    | { kind: 'saving' }
    | { kind: 'syncing' }
    | { kind: 'offline' }
    /** All is saved, but the server takes none of these documents. */
    | { kind: 'onlyHere'; documentIds: string[] }
    | { kind: 'notSaving'; reason: string };

export type Configuration = {
    /**
     * How far an arrow key moves the selection, in canvas units, or pans the canvas
     * without one, in screen pixels.
     */
    arrowKeyStep: number;
    /** What the accessibility check holds pages to, and how many contexts it covers. */
    accessibility: AccessibilityRules;
    autoSave: boolean;
    debugMode: boolean;
    /** How the Documents page shows documents, kept per device. */
    documentsLayout: DocumentsLayout;
    documentSize: DocumentSizeConfiguration;
    errorReport: ErrorReportConfiguration;
    panelLayout: Record<string, PanelPlacement>;
    /** Below this window width, in pixels, the editor offers the prototype and Documents instead. */
    phoneWidth: number;
    /** Sizes offered for Screen views and the Prototype viewport. */
    viewportPresets: ViewportPreset[];
    version: string;
};

export type DocumentsLayout = 'cards' | 'list';

export type PanelPlacement = {
    dock:
        | 'top-left'
        | 'left'
        | 'bottom-left'
        | 'top-right'
        | 'right'
        | 'bottom-right'
        | 'top'
        | 'bottom'
        | null;
    position: Point;
    /** The size its corners were dragged to: the default width without `width`, its content's height without `height`. */
    size?: { width?: number; height?: number };
    /** Its place among the panels docked with it, the lowest first. */
    order?: number;
};

export type Application = {
    id: string;
    account: Account;
    documentAccess: Record<string, DocumentAccess>;
    /**
     * Documents a newer editor changed, by id, with the lowest document format that may
     * edit them: this copy only shows them until it reloads. Never saved.
     */
    outdatedDocuments: Record<string, number>;
    /** Documents the server sync holds back as too large to send, with their size. Never saved. */
    tooLargeToSync: Record<string, number>;
    /** The outdated document whose gesture stopped part way, to say so. Never saved. */
    interruptedDocumentId?: string;
    ai: AiAvailability;
    /** Per-tab ephemeral editor session state; never saved or synced. */
    session: EditorSession;
    config: Configuration;
    previewModes: Record<string, Record<string, string>>;
    currentDocumentId: string;
    currentDocument: Document;
    /** Local alignment geometry, resolved once for the active canvas or Screen view. */
    alignmentItems: { shapeIds: string[]; box: Box }[];
    /** The edited Screen view's placed shapes, all unselected: see `pointerDocument`. */
    pointerViewGeometry: Document | null;
    /** The source or child being inspected, on this screen only. */
    selectedComponent?: { documentId: string; componentId: string; shapeId?: string } | null;
    currentPage: string;
    /** The group double-clicked into, whose shapes are selected one by one. */
    enteredGroupId: string | null;
    enteredComponentId: string | null;
    /** The text shape double-clicked to change its words on the canvas, and the view it is in. */
    editingText?: { documentId: string; shapeId: string; viewId?: string } | null;
    /** Canvas context to restore after editing a component, on this screen only. */
    componentEditingReturn?: {
        documentId: string;
        shapeIds: string[];
        camera: Camera;
        screenView?: ScreenViewAddress | null;
        selectedComponentId?: string;
        componentOrigin?: { componentId: string; instanceId: string; position: Point; size: Size };
    } | null;
    resetDocumentId: string | null;
    /** The document whose server history is shown, while it is. */
    historyDocumentId: string | null;
    /** The document a person is asking AI to change, while its chat is open. */
    aiEditDocumentId: string | null;
    /** Where that chat is shown: its docked panel, or the bar over the canvas. */
    aiEditView: 'panel' | 'bar';
    guideDragActive: boolean;
    documents: HashTable<Document>;
    documentsIds: string[];
    /** Saved documents are still loading, so the pages wait. */
    loading: boolean;
    /** Local readiness invalidates geometry computed before the editor loaded. */
    editorReady: boolean;
    notifications: Notification[];
    saveStatus: SaveStatus;
    started: Date;
};
