import type { Text, TextAlign } from './types';
import { DEFAULT_TEXT_FONT_FAMILY, DEFAULT_TEXT_FONT_SIZE, rectToBox } from './utils';

const MAX_CACHE_ENTRIES = 1000;
const LINE_HEIGHT = 1.2;
const DEFAULT_FONT_WEIGHT = 400;
const FALLBACK_CHAR_WIDTH = 0.6;
const FALLBACK_ASCENT = 0.8;
const FALLBACK_DESCENT = 0.2;
const measurements = new Map<string, ReturnType<typeof measure>>();
let canvas: CanvasRenderingContext2D | null | undefined;

/** Measures a single run without collapsing spaces while the user is typing. */
export function measureTextRun(
    value: string,
    fontSize: number,
    fontWeight = DEFAULT_FONT_WEIGHT,
    fontFamily = DEFAULT_TEXT_FONT_FAMILY,
    letterSpacing = 0,
    purpose: 'layout' | 'editing' = 'layout'
) {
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

    const editing = purpose === 'editing';
    const spacingCount = editing ? value.length : Math.max(0, value.length - 1);
    const tracking = spacingCount * letterSpacing;

    if (!canvas) {
        const width = Math.max(0, value.length * fontSize * FALLBACK_CHAR_WIDTH + tracking);

        return {
            width,
            left: 0,
            right: width,
            ascent: fontSize * FALLBACK_ASCENT,
            descent: fontSize * FALLBACK_DESCENT
        };
    }

    canvas.font = `${fontWeight} ${fontSize}px ${fontFamily}`;
    // Native spacing accounts for ligatures and multi-code-unit glyphs. Keep the
    // document's existing layout metrics and reset the shared context after editing.
    const nativeSpacing = editing && letterSpacing !== 0 && 'letterSpacing' in canvas;

    if (nativeSpacing) {
        canvas.letterSpacing = `${letterSpacing}px`;
    }

    const measured = canvas.measureText(value);

    if (nativeSpacing) {
        canvas.letterSpacing = '0px';
    }

    const width = Math.max(0, nativeSpacing ? measured.width : measured.width + tracking);

    return {
        width,
        left: 0,
        right: width,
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
function wrap(
    value: string,
    fontSize: number,
    width: number,
    fontWeight: number,
    fontFamily: string,
    letterSpacing: number
): string[] {
    const lines: string[] = [];
    let line = '';

    for (const word of value.trim().replace(/\s+/g, ' ').split(' ')) {
        if (
            line &&
            measureTextRun(line + word, fontSize, fontWeight, fontFamily, letterSpacing).width <=
                width
        ) {
            line += `${word} `;
            continue;
        }
        if (line) {
            lines.push(line);
            line = '';
        }
        if (measureTextRun(word, fontSize, fontWeight, fontFamily, letterSpacing).width <= width) {
            line = `${word} `;
            continue;
        }

        for (const character of word) {
            if (
                line.trim() &&
                measureTextRun(line + character, fontSize, fontWeight, fontFamily, letterSpacing)
                    .width > width
            ) {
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

function measure(
    value: string,
    fontSize: number,
    width: number | undefined,
    fontWeight: number,
    fontFamily: string,
    lineHeightMultiplier: number,
    letterSpacing: number,
    textAlign: TextAlign
) {
    const lines = width
        ? value
              .split(/\r?\n/)
              .flatMap((line) => wrap(line, fontSize, width, fontWeight, fontFamily, letterSpacing))
        : [value.trim().replace(/\s+/g, ' ')];
    const lineHeight = fontSize * lineHeightMultiplier;
    const boxes = lines.map((line, index) => {
        const size = measureTextRun(
            line.trimEnd(),
            fontSize,
            fontWeight,
            fontFamily,
            letterSpacing
        );
        const offsetX =
            textAlign === 'center' ? -size.width / 2 : textAlign === 'right' ? -size.width : 0;

        return {
            left: offsetX - size.left,
            right: offsetX + size.right,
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
 * font settings and width, so placements in many views share one entry.
 */
export function measureContextualText<
    T extends Pick<
        Text,
        | 'value'
        | 'fontSize'
        | 'fontWeight'
        | 'fontFamily'
        | 'lineHeight'
        | 'letterSpacing'
        | 'textAlign'
        | 'wrapWidth'
        | 'sizingMode'
        | 'position'
    >
>(shape: T, availableWidth?: number): T & Required<Pick<Text, 'textLayout' | 'bounds'>> {
    const fontSize = shape.fontSize ?? DEFAULT_TEXT_FONT_SIZE;
    const width =
        shape.sizingMode !== 'auto-width' && shape.wrapWidth
            ? Math.max(1, Math.min(shape.wrapWidth, availableWidth ?? shape.wrapWidth))
            : undefined;
    const fontWeight = shape.fontWeight ?? DEFAULT_FONT_WEIGHT;
    const fontFamily = shape.fontFamily ?? DEFAULT_TEXT_FONT_FAMILY;
    const lineHeightMultiplier = shape.lineHeight ?? LINE_HEIGHT;
    const letterSpacing = shape.letterSpacing ?? 0;
    const textAlign = shape.textAlign ?? 'left';
    const key = JSON.stringify([
        shape.value,
        fontSize,
        width,
        fontWeight,
        fontFamily,
        lineHeightMultiplier,
        letterSpacing,
        textAlign
    ]);
    const measured =
        measurements.get(key) ??
        measure(
            shape.value,
            fontSize,
            width,
            fontWeight,
            fontFamily,
            lineHeightMultiplier,
            letterSpacing,
            textAlign
        );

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
