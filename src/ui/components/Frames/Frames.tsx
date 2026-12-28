import { screenViewName } from 'src/app/screenViews';
import { viewLayoutRoot } from 'src/app/screenLayouts';
import {
    renderedFrame,
    frameHasLayoutOffset,
    frameHandleBlocked,
    frameSizedByLayout
} from 'src/app/frameLayout';
import React, { type FC } from 'react';
import { useActions, useAppState, useCameraScale, useGesture } from 'src/app/hooks';
import { isReadOnly } from 'src/app/documentAccess';
import { useFramesIds, useFrameLocked } from 'src/app/frameHooks';
import type { ResizeHandlerType } from 'src/app/types';
import styles from './styles.css';
import { stackPadding } from 'src/app/boxModel';
import { clampCornerRadius } from 'src/app/utils';
import { SpacingBands } from '../Handle/SpacingBands';

const HANDLE_RADIUS = 5;
const LABEL_OFFSET = 8;
const HANDLES: [ResizeHandlerType, number, number][] = [
    ['topLeft', 0, 0],
    ['topRight', 1, 0],
    ['bottomLeft', 0, 1],
    ['bottomRight', 1, 1]
];

const CanvasFrame: FC<{ id: string; interactive: boolean }> = ({ id, interactive }) => {
    const { frame, styleFrame, name, selected, editable, drawing } = useAppState((state) => {
        const rendered = renderedFrame(state.currentDocument, id);
        const authored = state.currentDocument.frames[id];

        return {
            frame: rendered,
            styleFrame:
                rendered?.kind === 'view'
                    ? (viewLayoutRoot(state.currentDocument, rendered) ?? rendered)
                    : rendered,
            name: screenViewName(state.currentDocument, authored),
            selected: state.currentDocument.selectedFrameId === id,
            editable: !isReadOnly(state) && !state.currentDocument.locked,
            drawing: state.tools.activeToolsIds[0] !== 'select'
        };
    });
    const locked = useFrameLocked(id);
    const inLayout = useAppState(
        (state) =>
            frameHasLayoutOffset(state.currentDocument, id) ||
            frameSizedByLayout(state.currentDocument, id)
    );
    const zoom = useCameraScale();
    const scale = interactive ? zoom : 1;
    const gesture = useGesture();
    const { editFrame } = useActions();

    if (!frame?.visible) {
        return null;
    }

    const { position, size } = frame;
    const radius = styleFrame?.cornerRadius
        ? clampCornerRadius(size, styleFrame.cornerRadius)
        : undefined;
    const handles = interactive && selected && editable && !locked && !inLayout && !drawing;
    const joining = gesture.kind === 'moving' && gesture.joining.includes(id);
    const active =
        gesture.kind === 'editingFrame' && gesture.frameId === id ? gesture.handle : null;

    return (
        <g
            data-frame={id}
            className={`${styles.frame} ${(selected && interactive) || joining ? styles.selected : ''}`}
            role={interactive ? 'button' : undefined}
            tabIndex={interactive ? 0 : undefined}
            aria-label={
                interactive ? `${frame.kind === 'view' ? 'Page' : 'Frame'} ${name}` : undefined
            }
            aria-pressed={interactive ? selected : undefined}
            onKeyDown={
                interactive
                    ? (event) => {
                          if (event.key === 'Enter' || event.key === ' ') {
                              event.preventDefault();
                              editFrame({ kind: 'select', id });
                          }
                      }
                    : undefined
            }
        >
            <g data-handle={interactive ? true : undefined} data-frame-id={id} data-type="move">
                {/* Only the edge, not the label, gives dragged guides their crossings. */}
                <rect
                    className={styles.edge}
                    data-guide-outline={interactive ? '' : undefined}
                    x={position.x}
                    y={position.y}
                    width={size.width}
                    height={size.height}
                    rx={radius}
                />
                <text
                    className={styles.label}
                    transform={`translate(${position.x} ${position.y - LABEL_OFFSET / scale}) scale(${1 / scale})`}
                >
                    {name}
                </text>
            </g>
            {interactive && selected && (
                <SpacingBands
                    box={{ ...position, ...size }}
                    owner={{ frameId: id }}
                    margin={frame.margin}
                    padding={frame.stack ? stackPadding(frame.stack) : undefined}
                    editable={editable && !locked && !drawing}
                />
            )}
            {handles &&
                HANDLES.filter(([type]) => !frameHandleBlocked(frame, type)).map(([type, x, y]) => (
                    <circle
                        key={type}
                        className={`${styles.handle} ${active === type ? styles.active : ''}`}
                        cx={position.x + x * size.width}
                        cy={position.y + y * size.height}
                        r={HANDLE_RADIUS / scale}
                        data-handle
                        data-frame-id={id}
                        data-type={type}
                        style={{ cursor: x === y ? 'nwse-resize' : 'nesw-resize' }}
                    />
                ))}
        </g>
    );
};

/**
 * Where a frame's edge is grabbed, drawn under the shapes, as a guide's grip is, so
 * a shape on the edge, and its handles, take the press. Interiors take none.
 */
const FrameGrip: FC<{ id: string }> = ({ id }) => {
    const { frame, styleFrame } = useAppState((state) => {
        const rendered = renderedFrame(state.currentDocument, id);

        return {
            frame: rendered,
            styleFrame:
                rendered?.kind === 'view'
                    ? (viewLayoutRoot(state.currentDocument, rendered) ?? rendered)
                    : rendered
        };
    });

    if (!frame?.visible) {
        return null;
    }

    const radius = styleFrame?.cornerRadius
        ? clampCornerRadius(frame.size, styleFrame.cornerRadius)
        : undefined;
    const hasVisualStyle = styleFrame?.fill !== undefined || styleFrame?.stroke !== undefined;

    return (
        <>
            {hasVisualStyle && (
                <rect
                    pointerEvents="none"
                    x={frame.position.x}
                    y={frame.position.y}
                    width={frame.size.width}
                    height={frame.size.height}
                    rx={radius}
                    fill={styleFrame?.fill ?? 'none'}
                    stroke={styleFrame?.stroke ?? 'none'}
                    strokeWidth={styleFrame?.stroke ? (styleFrame.borderWidth ?? 1) : undefined}
                />
            )}
            <rect
                className={styles.hit}
                data-handle
                data-frame-id={id}
                data-type="move"
                x={frame.position.x}
                y={frame.position.y}
                width={frame.size.width}
                height={frame.size.height}
                rx={radius}
            />
        </>
    );
};

export const FrameGrips: FC = () => {
    const ids = useFramesIds();

    return (
        <g id="frame-grips">
            {ids.map((id) => (
                <FrameGrip key={id} id={id} />
            ))}
        </g>
    );
};

/** The frames' edges and names, over the shapes; the edges take no press, their grips do. */
export const Frames: FC<{ interactive?: boolean }> = ({ interactive = true }) => {
    const ids = useFramesIds();

    return (
        <g id="frames" pointerEvents={interactive ? undefined : 'none'}>
            {ids.map((id) => (
                <CanvasFrame key={id} id={id} interactive={interactive} />
            ))}
        </g>
    );
};
