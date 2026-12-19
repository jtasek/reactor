import type { ContainerStates } from 'src/app/containerState';
import { hasLayoutOffset, renderedShape } from 'src/app/frameLayout';
import { borderStyleVariables } from 'src/app/border';
import React, {
    CSSProperties,
    FC,
    createContext,
    createElement,
    memo,
    useContext,
    RefObject,
    useLayoutEffect,
    useReducer,
    useRef,
    useSyncExternalStore
} from 'react';
import { Active } from '../Active/Active';
import { Label } from '../Label';
import { useLargeSelection } from '../Selectable/LargeSelection';
import { Resizable } from '../Selectable/Resizable';
import { Selectable } from '../Selectable/Selectable';
import { getComponentByType } from 'src/tools/components';
import { ShapeTextEditor } from './ShapeTextEditor';
import { SpacingBands } from '../Handle/SpacingBands';
import { componentSource, instanceComponentId } from 'src/app/componentSource';
import { Instance } from './Instance';
import { boundsHeld, isMeasuringShape, queueMeasuredBounds } from './measuring';
import type { Shape as ShapeType } from 'src/app/types';
import { artworkModes } from 'src/app/modeHooks';
import { themeColors } from 'src/app/themeColors';
import { resolveVariable } from 'src/app/variableResolver';
import {
    isShapeVisible,
    isShapeLocked,
    rectToBox,
    shapeGeometryKey,
    effectiveShapeOpacity,
    getShapeBounds,
    boxCenter
} from 'src/app/utils';
import { useActions, useIsShapeHovered } from 'src/app/hooks';
import { useShapeState } from 'src/app/shapeState';
import { untracked } from 'src/app/untracked';

/** In a group selected as one, which draws the selection instead. */
const IN_SELECTED_GROUP = 1;
/** In a group not double-clicked into, so the pointer does not highlight it alone. */
const IN_CLOSED_GROUP = 2;

/**
 * The shapes in groups, whose outlines draw differently. Each outline listens for
 * its own shape, so selecting or leaving a group draws no shape again, and only
 * the outlines of that group's shapes.
 */
export class ShapeGroups {
    private given: [readonly string[], readonly string[]] = [[], []];
    private selected: ReadonlySet<string> = new Set();
    private closed: ReadonlySet<string> = new Set();
    private listeners = new Set<() => void>();

    /** Takes new groups while the shapes render; `notify` tells outlines that did not. */
    set(selected: readonly string[], closed: readonly string[]) {
        if (selected === this.given[0] && closed === this.given[1]) {
            return;
        }
        this.given = [selected, closed];
        this.selected = new Set(selected);
        this.closed = new Set(closed);
    }

    notify() {
        this.listeners.forEach((listener) => listener());
    }

    subscribe = (listener: () => void) => {
        this.listeners.add(listener);

        return () => {
            this.listeners.delete(listener);
        };
    };

    of(shapeId: string) {
        return (
            (this.selected.has(shapeId) ? IN_SELECTED_GROUP : 0) |
            (this.closed.has(shapeId) ? IN_CLOSED_GROUP : 0)
        );
    }
}

export const ShapeGroupsContext = createContext(new ShapeGroups());

interface Props {
    shapeId: string;
    minimap?: boolean;
    measurementOnly?: boolean;
    overlayOnly?: boolean;
    /** The document's container states, read once for all shapes so none subscribes to every group. */
    states: ContainerStates | undefined;
}

export const Shape = memo((props: Props) => {
    const { shapeId, minimap = false, measurementOnly = false, states } = props;
    // One tracked tree owns this shape's reads; separate state hooks duplicate
    // subscription setup and teardown for every child on each drag frame. It does
    // not render again when other shapes are added or removed, nor as this one is
    // selected or hovered: ShapeOutline draws that.
    const state = useShapeState();
    const document = state.currentDocument;
    const shape = renderedShape(document, shapeId);
    const theme = artworkModes(state, shape).modes;
    const painted = themeColors(shape, document, theme);
    const visible = isShapeVisible(document, shapeId, states);
    const locked = !minimap && isShapeLocked(document, shapeId, states);
    const { setShapesBounds, activateShape, deactivateShape } = useActions();
    const measuring =
        !minimap && isMeasuringShape(state, shapeId, visible) && !boundsHeld(state, shapeId);
    const [, redraw] = useReducer((count: number) => count + 1, 0);
    const draws = useRef(0);
    const measuredGeometry = useRef<string | null>(null);
    const groupRef = useRef<SVGGElement>(null);
    // The component of this shape's type, which takes this shape's fields. A hidden
    // instance draws nothing, so it does not read its source, and does not render
    // again as the source changes, as it does while the source is being edited.
    const baseSource =
        shape.type === 'instance' && visible
            ? componentSource(document, instanceComponentId(document, shape))
            : null;
    const source = shape.type === 'instance' ? (shape.projectedSource ?? baseSource) : baseSource;
    const variableKey =
        shape.type === 'instance' && visible && measuring && !shape.projectedSource
            ? JSON.stringify(
                  Object.values(shape.overrides).flatMap((override) => {
                      if (typeof override !== 'object') {
                          return [];
                      }
                      const variable = document.variables[override.variableId];

                      return variable ? [resolveVariable(variable, document.variables)] : [];
                  })
              )
            : '';
    const Component =
        shape.type === 'instance'
            ? null
            : (getComponentByType(shape.type) as FC<Omit<ShapeType, 'key'>>);
    const authored = document.shapes[shapeId];
    const editingText =
        !minimap &&
        state.editingText?.documentId === state.currentDocumentId &&
        state.editingText.shapeId === shapeId &&
        !state.editingText.viewId;
    const inLayout = !minimap && hasLayoutOffset(document, [shapeId]);
    // Measured in context; the DOM box would mix contexts and must not be stored.
    const contextual =
        shape.type === 'text'
            ? Boolean(shape.textLayout)
            : shape.type === 'instance' && Boolean(shape.projectedSource);
    // A gesture that maintains bounds suspends measurement. Skip serializing the
    // geometry key until measurement resumes on release. The render still reads
    // these fields, so this saves the work of building the key, not subscriptions.
    const geometryKey =
        visible && measuring && !contextual
            ? `${shapeGeometryKey(authored)}:${source?.key ?? ''}:${variableKey}`
            : '';

    // Measure the actual rendered geometry so the selection box, handles and
    // label match exactly. getBBox returns local (canvas) coordinates, so it is
    // unaffected by the camera pan/zoom transform on ancestor groups. Keyed on
    // the geometry only, so toggling `selected` during a marquee drag does not
    // trigger a costly reflow. Re-measure when a hidden shape is shown again, as
    // its geometry may have changed while it was not rendered. A gesture that
    // keeps bounds itself puts measuring off until it ends, and then only the
    // shapes it changed are measured.
    useLayoutEffect(() => {
        if (!visible) {
            measuredGeometry.current = null;

            return;
        }

        if (contextual || !measuring || measuredGeometry.current === geometryKey) {
            return;
        }

        const node = groupRef.current;

        if (!node) {
            return;
        }

        try {
            const bounds = rectToBox(node.getBBox());
            queueMeasuredBounds(setShapesBounds, { id: shapeId, bounds });
            measuredGeometry.current = geometryKey;
        } catch {
            // getBBox throws for elements that are not yet renderable; ignore.
        }
    }, [contextual, geometryKey, shapeId, setShapesBounds, measuring, visible]);

    if (!Component && shape.type !== 'instance') {
        console.error(`Component ${shape.type} not found`);
        return null;
    }

    // Hidden by its own flag or by a hidden group or layer.
    if (!visible) {
        return null;
    }

    if (measurementOnly) {
        return (
            <g ref={groupRef} visibility="hidden" pointerEvents="none" aria-hidden="true">
                {shape.type === 'instance' ? (
                    <Instance
                        document={document}
                        instance={shape}
                        source={source}
                        context={theme}
                    />
                ) : (
                    Component && createElement(Component, { ...painted, selected: false })
                )}
            </g>
        );
    }

    if (minimap) {
        if (shape.type === 'instance') {
            return (
                <rect
                    x={shape.position.x}
                    y={shape.position.y}
                    width={source?.box.width ?? 24}
                    height={source?.box.height ?? 24}
                    fill="none"
                    stroke="currentColor"
                />
            );
        }

        const center = boxCenter(getShapeBounds(shape));
        const transform = shape.rotation
            ? `rotate(${shape.rotation} ${center.x} ${center.y})`
            : undefined;

        return (
            <g
                transform={transform}
                opacity={effectiveShapeOpacity(document, shape)}
                style={
                    {
                        '--shape-fill': painted.fill,
                        '--shape-stroke': painted.stroke,
                        ...borderStyleVariables(shape)
                    } as CSSProperties
                }
            >
                {Component &&
                    createElement(Component, {
                        ...painted,
                        key: `${painted.type}-${painted.id}`,
                        selected: false
                    })}
            </g>
        );
    }

    // A rotation is applied as a group transform around the box center so the
    // shape and all of its overlays (selection box, handles, label) rotate
    // together while the stored geometry stays axis-aligned.
    const center = boxCenter(getShapeBounds(shape));
    const transform = shape.rotation
        ? `rotate(${shape.rotation} ${center.x} ${center.y})`
        : undefined;

    return (
        <g transform={transform}>
            <g
                ref={groupRef}
                data-guide-outline=""
                // The field drawn over it shows the words while they change.
                opacity={
                    editingText || props.overlayOnly ? 0 : effectiveShapeOpacity(document, shape)
                }
                style={
                    {
                        pointerEvents: props.overlayOnly ? 'none' : 'all',
                        '--shape-fill': painted.fill,
                        '--shape-stroke': painted.stroke,
                        ...borderStyleVariables(shape)
                    } as CSSProperties
                }
                onPointerEnter={() => activateShape(shapeId)}
                onPointerLeave={() => deactivateShape(shapeId)}
            >
                {shape.type === 'instance' ? (
                    <Instance
                        document={document}
                        instance={shape}
                        source={source}
                        context={theme}
                    />
                ) : (
                    Component &&
                    createElement(Component, {
                        ...painted,
                        key: `${painted.type}-${painted.id}`,
                        selected: false
                    })
                )}
            </g>
            {editingText ? (
                <ShapeTextEditor shape={painted} document={document} />
            ) : (
                <ShapeOutline
                    shape={untracked(shape)}
                    drawn={++draws.current}
                    locked={locked}
                    inLayout={inLayout}
                    redraw={redraw}
                    drawing={groupRef}
                />
            )}
        </g>
    );
});

Shape.displayName = 'Shape';

interface OutlineProps {
    /**
     * The shape as drawn, read without tracking: drawing it reads every field, so
     * its outline is drawn again with it (`drawn` counts those) and subscribes to
     * none of them itself.
     */
    shape: ShapeType;
    drawn: number;
    locked: boolean;
    inLayout: boolean;
    /** Draws the shape again, to measure it anew: see `isMeasuringShape` and `boundsHeld`. */
    redraw: () => void;
    /** The shape's drawing, marked `data-selected` while it is selected. */
    drawing: RefObject<SVGGElement | null>;
}

/**
 * A shape's hover outline, or its selection box, handles and labels. It reads the
 * shape's `selected` and `active` flags itself, so hovering, selecting or clearing
 * a selection draws this again, not the shape. While selected, it marks the shape's
 * drawing, whose edge then takes the selection colour (see src/tools/styles.css).
 */
const ShapeOutline = memo(({ shape, locked, inLayout, redraw, drawing }: OutlineProps) => {
    const state = useShapeState();
    const stored = state.currentDocument.shapes[shape.id];
    const selected = Boolean(stored?.selected);
    const active = useIsShapeHovered(shape.id);
    const held = selected && state.events.pointer.keepsShapeBounds;
    const groups = useContext(ShapeGroupsContext);
    const ofShape = () => groups.of(shape.id);
    const grouped = useSyncExternalStore(groups.subscribe, ofShape, ofShape);
    const drawn = useRef({ selected, held });
    const instance = shape.type === 'instance';

    // Once a gesture no longer keeps its bounds, the shape is measured again. An
    // instance measures differently while it is selected.
    useLayoutEffect(() => {
        const previous = drawn.current;

        drawn.current = { selected, held };
        if ((previous.held && !held) || (instance && previous.selected !== selected)) {
            redraw();
        }
    }, [held, selected, instance, redraw]);

    useLayoutEffect(() => {
        drawing.current?.toggleAttribute('data-selected', selected);
    }, [drawing, selected]);

    if (active && !selected && !(grouped & IN_CLOSED_GROUP)) {
        return <Active shape={shape} />;
    }
    // A group selected as one draws the selection instead.
    if (!selected || grouped & IN_SELECTED_GROUP) {
        return null;
    }

    return (
        <>
            <Selectable shape={shape} />
            {/* Locked shapes stay selectable but cannot be resized or rotated. */}
            {!locked && !inLayout && <Resizable shape={shape} />}
            <SizeLabel shape={shape} />
            <ShapeSpacingBands shape={shape} editable={!locked} />
        </>
    );
});

ShapeOutline.displayName = 'ShapeOutline';

/** A selected shape's margin; a large selection shows none. */
const ShapeSpacingBands: FC<{ shape: ShapeType; editable: boolean }> = ({ shape, editable }) => {
    const large = useLargeSelection();
    const bounds = getShapeBounds(shape);

    return large || !shape.margin ? null : (
        <SpacingBands
            box={{ ...bounds.topLeft, width: bounds.width, height: bounds.height }}
            owner={{ shapeId: shape.id }}
            margin={shape.margin}
            editable={editable}
        />
    );
};

/** A selected shape's size; a large selection shows one for all: see `LARGE_SELECTION`. */
const SizeLabel: FC<{ shape: ShapeType }> = ({ shape }) =>
    useLargeSelection() ? null : <Label shape={shape} />;
