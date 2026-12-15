import type { Box, Document, InstanceShape, Shape } from './types';
import { instanceBox, instanceComponent, type ComponentSource } from './componentSource';
import { applyInstanceOverrides } from './componentProps';
import { resolveModes } from './inheritedModes';
import { themeColors } from './themeColors';
import { translateShape } from './geometry';
import { mapPathPoints } from './pathGeometry';
import {
    assertNever,
    boxCenter,
    DEFAULT_TEXT_FONT_SIZE,
    getShapeBounds,
    mapPointBetweenBoxes,
    rotatePoint
} from './utils';

function mapMemberToInstanceBox(shape: Shape, fromBox: Box, toBox: Box): void {
    const sx = toBox.width / fromBox.width;
    const sy = toBox.height / fromBox.height;

    switch (shape.type) {
        case 'rectangle':
        case 'image':
        case 'ellipse':
            shape.position = mapPointBetweenBoxes(shape.position, fromBox, toBox);
            shape.size = { width: shape.size.width * sx, height: shape.size.height * sy };
            if (
                (shape.type === 'rectangle' || shape.type === 'image') &&
                shape.cornerRadius !== undefined
            ) {
                shape.cornerRadius = shape.cornerRadius * Math.min(sx, sy);
            }
            break;
        case 'line':
            shape.start = mapPointBetweenBoxes(shape.start, fromBox, toBox);
            shape.end = mapPointBetweenBoxes(shape.end, fromBox, toBox);
            break;
        case 'path':
            shape.position = mapPointBetweenBoxes(shape.position, fromBox, toBox);
            shape.points = mapPathPoints(shape.points, ({ x, y }) => ({ x: x * sx, y: y * sy }));
            break;
        case 'text':
            shape.position = mapPointBetweenBoxes(shape.position, fromBox, toBox);
            shape.fontSize = Math.max(1, (shape.fontSize ?? DEFAULT_TEXT_FONT_SIZE) * sy);
            if (shape.wrapWidth !== undefined) {
                shape.wrapWidth = shape.wrapWidth * sx;
            }
            break;
        case 'instance': {
            const box = getShapeBounds(shape);

            shape.position = mapPointBetweenBoxes(shape.position, fromBox, toBox);
            shape.size = {
                width: (shape.size?.width ?? box.width) * sx,
                height: (shape.size?.height ?? box.height) * sy
            };
            break;
        }
        default:
            assertNever(shape);
    }

    delete shape.bounds;
}

/** Calculates detached members without changing the instance or its source. */
export function detachedMembers(
    document: Document,
    instance: InstanceShape,
    source: ComponentSource
): Shape[] {
    const component = instanceComponent(document, instance);
    const context = resolveModes(document, {
        frameId: instance.parentFrameId,
        instances: [instance]
    }).modes;
    const targetBox = instanceBox(instance, source);
    const center = boxCenter(targetBox);
    const scaled =
        instance.size !== undefined &&
        source.box.width > 0 &&
        source.box.height > 0 &&
        (instance.size.width !== source.box.width || instance.size.height !== source.box.height);
    const offset = {
        x: instance.position.x - source.box.topLeft.x,
        y: instance.position.y - source.box.topLeft.y
    };

    return source.shapes.map((member) => {
        const copy = {
            ...applyInstanceOverrides(
                themeColors(member, document, context),
                instance,
                component,
                document,
                context
            )
        };

        if (copy.type === 'instance') {
            copy.modeOverrides = { ...instance.modeOverrides, ...copy.modeOverrides };
        }

        if (scaled) {
            mapMemberToInstanceBox(copy, source.box, targetBox);
        } else {
            translateShape(copy, offset);
        }
        const from = boxCenter(getShapeBounds(copy));
        const to = rotatePoint(from, center, instance.rotation ?? 0);
        translateShape(copy, { x: to.x - from.x, y: to.y - from.y });
        copy.rotation = (copy.rotation ?? 0) + (instance.rotation ?? 0);

        return copy;
    });
}
