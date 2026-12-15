import type { Text } from './types';
import { DEFAULT_TEXT_FONT_SIZE, rectToBox } from './utils';

const MAX_CACHE_ENTRIES = 1000;
const LINE_HEIGHT = 1.2;
const FALLBACK_CHAR_WIDTH = 0.6;
const FALLBACK_ASCENT = 0.8;
const FALLBACK_DESCENT = 0.2;
const measurements = new Map<string, ReturnType<typeof measure>>();
let canvas: CanvasRenderingContext2D | null | undefined;

function metrics(value: string, fontSize: number, fontWeight: number) {
    if (canvas === undefined) {
        canvas =
            typeof document === 'undefined'
                ? null
                : document.createElement('canvas').getContext('2d');
        if (canvas) {
            // Drawn text uses `text-rendering: geometricPrecision`, which rounds ascent
            // and descent differently at fractional sizes; measure it the same way.
            canvas.textRendering = 'geometricPrecision';
            // Clear fallback-font metrics once webfonts finish loading.
            if (typeof document !== 'undefined' && document.fonts) {
                void document.fonts.ready?.then(() => measurements.clear());
                if (typeof document.fonts.addEventListener === 'function') {
                    document.fonts.addEventListener('loadingdone', () => measurements.clear());
                }
            }
        }
    }

    if (!canvas) {
        return {
            width: value.length * fontSize * FALLBACK_CHAR_WIDTH,
            left: 0,
            right: value.length * fontSize * FALLBACK_CHAR_WIDTH,
            ascent: fontSize * FALLBACK_ASCENT,
            descent: fontSize * FALLBACK_DESCENT
        };
    }

    canvas.font = `${fontWeight} ${fontSize}px Roboto, sans-serif`;
    const measured = canvas.measureText(value);

    return {
        width: measured.width,
        left: 0,
        right: measured.width,
        ascent:
            measured.fontBoundingBoxAscent > 0
                ? measured.fontBoundingBoxAscent
                : fontSize * FALLBACK_ASCENT,
        descent:
            measured.fontBoundingBoxDescent > 0
                ? measured.fontBoundingBoxDescent
                : fontSize * FALLBACK_DESCENT
    };
}

/**
 * Lines that fit `width`. A line that ends between words keeps one trailing space, so
 * the drawn text still reads, and copies, as words; widths leave that space out.
 */
function wrap(value: string, fontSize: number, width: number, fontWeight: number): string[] {
    const lines: string[] = [];
    let line = '';

    for (const word of value.trim().replace(/\s+/g, ' ').split(' ')) {
        if (line && metrics(line + word, fontSize, fontWeight).width <= width) {
            line += `${word} `;
            continue;
        }
        if (line) {
            lines.push(line);
            line = '';
        }
        if (metrics(word, fontSize, fontWeight).width <= width) {
            line = `${word} `;
            continue;
        }

        for (const character of word) {
            if (line.trim() && metrics(line + character, fontSize, fontWeight).width > width) {
                lines.push(line);
                line = '';
            }
            line += character;
        }
        line += ' ';
    }
    lines.push(line.trimEnd());

    return lines;
}

function measure(value: string, fontSize: number, width: number | undefined, fontWeight: number) {
    const lines = width
        ? value.split(/\r?\n/).flatMap((line) => wrap(line, fontSize, width, fontWeight))
        : [value.trim().replace(/\s+/g, ' ')];
    const lineHeight = fontSize * LINE_HEIGHT;
    const boxes = lines.map((line, index) => {
        const size = metrics(line.trimEnd(), fontSize, fontWeight);

        return {
            left: -size.left,
            right: size.right,
            top: index * lineHeight - size.ascent,
            bottom: index * lineHeight + size.descent
        };
    });
    const left = Math.min(...boxes.map((box) => box.left));
    const top = Math.min(...boxes.map((box) => box.top));
    const right = Math.max(...boxes.map((box) => box.right));
    const bottom = Math.max(...boxes.map((box) => box.bottom));

    return { lines, lineHeight, left, top, width: right - left, height: bottom - top };
}

/**
 * Measures a text in its resolved context. Metrics depend only on the resolved text,
 * font size and width, so placements in many views share one entry.
 */
export function measureContextualText<
    T extends Pick<
        Text,
        'value' | 'fontSize' | 'fontWeight' | 'wrapWidth' | 'sizingMode' | 'position'
    >
>(shape: T, availableWidth?: number): T & Required<Pick<Text, 'textLayout' | 'bounds'>> {
    const fontSize = shape.fontSize ?? DEFAULT_TEXT_FONT_SIZE;
    const width =
        shape.sizingMode !== 'auto-width' && shape.wrapWidth
            ? Math.max(1, Math.min(shape.wrapWidth, availableWidth ?? shape.wrapWidth))
            : undefined;
    const fontWeight = shape.fontWeight ?? 400;
    const key = JSON.stringify([shape.value, fontSize, width, fontWeight]);
    const measured = measurements.get(key) ?? measure(shape.value, fontSize, width, fontWeight);

    // Least recently used first: a hit moves to the end, and only the oldest is dropped.
    measurements.delete(key);
    measurements.set(key, measured);
    if (measurements.size > MAX_CACHE_ENTRIES) {
        measurements.delete(measurements.keys().next().value!);
    }

    return {
        ...shape,
        textLayout: { lines: measured.lines, lineHeight: measured.lineHeight },
        bounds: rectToBox({
            x: shape.position.x + measured.left,
            y: shape.position.y + measured.top,
            width: measured.width,
            height: measured.height
        })
    };
}
