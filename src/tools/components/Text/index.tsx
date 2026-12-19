import { Type } from 'lucide-react';
import React, {
    ChangeEvent,
    FC,
    KeyboardEvent,
    SubmitEvent,
    useEffect,
    useRef,
    useState
} from 'react';

import { measureTextRun } from 'src/app/textMeasurement';
import styles from './styles.css';
import type { Command, Point, TextAlign } from 'src/app/types';
import type { Keyboard, Pointer } from 'src/events/types';
import type { Tool } from 'src/tools/types';
import { DEFAULT_TEXT_FONT_SIZE, textAnchor } from 'src/app/utils';
import { useActions, useAppState, useKeyboard, usePointer } from 'src/app/hooks';
import { editableScreenView } from 'src/app/screenViewEditing';
import { componentSourcePoint, componentViewPoint } from 'src/app/componentViewTransform';

/**
 * Draws a text in current position

<text 
    x="a list of x-axis positions. The nth x-axis position is given to the nth character in the text. If there are additional characters after the positions run out they are placed after the last character. 0 is default"
    y="a list of y-axis positions. (see x). 0 is default"
    dx="a list of lengths which moves the characters relative to the absolute position of the last glyph drawn. (see x)"
    dy="a list of lengths which moves the characters relative to the absolute position of the last glyph drawn. (see x)" 
    rotate="a list of rotations. The nth rotation is performed on the nth character. Additional characters are NOT given the last rotation value"
    textLength="a target length for the text that the SVG viewer will attempt to display the text between by adjusting the spacing and/or the glyphs. (default: The text's normal length)"
    lengthAdjust="tells the viewer what to adjust to try to accomplish rendering the text if the length is specified. The two values are 'spacing' and 'spacingAndGlyphs'" 
/>

**/

interface Props {
    fontSize: number;
    fontWeight?: number;
    fontFamily?: string;
    textAlign?: TextAlign;
    letterSpacing?: number;
    fill?: string;
    name?: string;
    position: Point;
    selected: boolean;
    type: 'text';
    value: string;
    textLayout?: import('src/app/types').Text['textLayout'];
}

export const createTextProps = (
    { start }: Pointer,
    { text }: Keyboard,
    designMode = false
): Props => {
    const name = designMode ? 'Text x' : undefined;

    return {
        fontSize: DEFAULT_TEXT_FONT_SIZE,
        name,
        position: start,
        selected: true,
        type: 'text',
        value: text
    };
};

export const Text: FC<Props> = ({
    fontSize,
    fontWeight,
    fontFamily,
    textAlign,
    letterSpacing,
    fill,
    name,
    position,
    value,
    selected,
    textLayout
}) => {
    const className = selected ? `${styles.shape} ${styles.selected}` : styles.shape;
    const anchor = textAlign && textAlign !== 'left' ? textAnchor(textAlign) : undefined;

    return (
        <text
            className={className}
            data-cy={name}
            style={{ fontSize, fontWeight, fontFamily, fill }}
            letterSpacing={letterSpacing}
            textAnchor={anchor}
            x={position.x}
            y={position.y}
        >
            {textLayout
                ? textLayout.lines.map((line, index) => (
                      <tspan
                          key={index}
                          x={position.x}
                          y={position.y + index * textLayout.lineHeight}
                      >
                          {line}
                      </tspan>
                  ))
                : value}
        </text>
    );
};

type TextAppearance = Pick<
    Props,
    'position' | 'fontSize' | 'fontWeight' | 'fontFamily' | 'letterSpacing' | 'textAlign' | 'fill'
>;

type TextFieldProps = TextAppearance & {
    value: string;
    onSubmit: (event: SubmitEvent) => void;
    input: React.ComponentPropsWithRef<'input'> & { 'data-cy'?: string };
};

function alignOffset(textAlign: TextAlign, advance: number) {
    if (textAlign === 'center') {
        return advance / 2;
    }

    if (textAlign === 'right') {
        return advance;
    }

    return 0;
}

const TextField: FC<TextFieldProps> = ({ input, onSubmit, value, ...appearance }) => {
    const {
        fontSize,
        fontWeight,
        fontFamily,
        letterSpacing = 0,
        fill,
        position,
        textAlign = 'left'
    } = appearance;
    const words = value || input.placeholder || '';

    // The canvas position is a baseline. Use the same font metrics as the drawn text.
    const { width, ascent, descent } = measureTextRun(
        words,
        fontSize,
        fontWeight,
        fontFamily,
        letterSpacing
    );
    const height = ascent + descent;

    // SVG anchors include spacing after the final character, unlike layout measurements.
    const advance = words ? Math.max(0, width + letterSpacing) : 0;
    const offset = alignOffset(textAlign, advance);

    return (
        <foreignObject
            x={position.x - offset}
            y={position.y - ascent}
            width={Math.max(fontSize, Math.ceil(advance))}
            height={height}
            onPointerDown={(event) => event.stopPropagation()}
            onDoubleClick={(event) => event.stopPropagation()}
        >
            <form onSubmit={onSubmit}>
                <input
                    {...input}
                    type="text"
                    aria-label="Text"
                    className={styles.editor}
                    style={{
                        fontSize,
                        fontWeight,
                        fontFamily,
                        letterSpacing,
                        color: fill,
                        height
                    }}
                    value={value}
                />
            </form>
        </foreignObject>
    );
};

export const DesignText: FC = () => {
    const inputRef = useRef<HTMLInputElement>(null);

    const keyboard = useKeyboard();
    const pointer = usePointer();
    const actions = useActions();

    const { fontSize, name, value } = createTextProps(pointer, keyboard, true);
    const position = useAppState((state) => {
        const { start, screenView } = state.events.pointer;
        const origin = screenView?.drawingOrigin;
        const view =
            screenView?.documentId === state.currentDocumentId
                ? state.currentDocument.frames[screenView.viewId]
                : undefined;
        const component = origin?.component
            ? editableScreenView(state, screenView)?.component
            : undefined;

        if (origin?.component) {
            const source = componentSourcePoint(start, origin.component.transform);

            return component ? componentViewPoint(source, component) : source;
        }

        return origin && view
            ? {
                  x: start.x + view.position.x - origin.position.x,
                  y: start.y + view.position.y - origin.position.y
              }
            : start;
    });

    // Focus the input once the location has been set (typing mode is started by the
    // placement click) and whenever it is repositioned.
    useEffect(() => {
        if (keyboard.typing) {
            inputRef.current?.focus();
        }
    }, [keyboard.typing, position.x, position.y]);

    const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
        actions.events.typing(event.currentTarget.value);
    };

    const commit = () => {
        // Persist the text shape (no-op for empty text), then leave typing mode and
        // let resetTools deactivate the tool.
        actions.tools.executeToolCommands();
        actions.events.endTyping();
        actions.tools.resetTools();
    };

    const cancel = () => {
        actions.events.endTyping();
        actions.tools.resetTools();
    };

    const handleSubmit = (event: SubmitEvent) => {
        event.preventDefault();
        commit();
    };

    const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
        if (event.key === 'Escape') {
            event.preventDefault();
            cancel();
        }
    };

    // The input appears only after the user clicks the canvas to set the location.
    if (!keyboard.typing) {
        return null;
    }

    return (
        <TextField
            position={position}
            fontSize={fontSize}
            value={value}
            onSubmit={handleSubmit}
            input={{
                ref: inputRef,
                'data-cy': name,
                placeholder: 'Type something...',
                onChange: handleChange,
                onKeyDown: handleKeyDown
            }}
        />
    );
};

type TextEditorProps = TextAppearance & {
    shapeId: string;
    value: string;
};

/**
 * A field over a double-clicked text shape: Enter or clicking away keeps the
 * words, Escape leaves them as they were.
 */
export const TextEditor: FC<TextEditorProps> = ({ shapeId, value, ...appearance }) => {
    const [draft, setDraft] = useState(value);
    const inputRef = useRef<HTMLInputElement>(null);
    const done = useRef(false);
    const { endTextEditing, setShapesProperty } = useActions();

    useEffect(() => {
        inputRef.current?.focus();
        inputRef.current?.select();

        return () => {
            if (!done.current) {
                done.current = true;
                endTextEditing();
            }
        };
    }, [endTextEditing]);

    const finish = (keep: boolean) => {
        if (done.current) {
            return;
        }

        done.current = true;
        const text = inputRef.current?.value ?? value;

        // Empty words would leave nothing to click, so they keep the shape as it was.
        if (keep && text !== value && text.length > 0) {
            setShapesProperty({ shapeIds: [shapeId], key: 'text', value: text });
        }

        endTextEditing();
    };

    const handleSubmit = (event: SubmitEvent) => {
        event.preventDefault();
        finish(true);
    };

    const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
        if (event.key === 'Escape') {
            event.preventDefault();
            finish(false);
        }
    };

    return (
        <TextField
            {...appearance}
            value={draft}
            onSubmit={handleSubmit}
            input={{
                ref: inputRef,
                onChange: (event) => setDraft(event.currentTarget.value),
                onBlur: () => finish(true),
                onKeyDown: handleKeyDown
            }}
        />
    );
};

export const TextCommand: Command = {
    id: 'text',
    name: 'Text',
    category: 'shapes',
    description: 'Type a text',
    icon: {
        component: Type,
        color: 'rgba(255,255,255)',
        size: 24
    },
    regex: /(?<toolCode>text)\((?<x>[\d]+),(?<y>[\d]+),'(?<text>[\w]+)'\)/,
    shortcut: 't',
    canExecute: () => true,
    execute: ({ actions, state }) => {
        const { keyboard, pointer } = state.events;

        // First canvas click only sets the location and enters typing mode — it does
        // not yet create a shape.
        if (!keyboard.typing) {
            actions.events.startTyping();
            return;
        }

        // Commit (Enter) persists the typed text at the chosen location.
        if (keyboard.text.length > 0) {
            actions.drawShape(createTextProps(pointer, keyboard));
        }
    },
    shouldDeactivate: ({
        state: {
            events: { keyboard }
        }
    }) => {
        // Stay active while typing; deactivate once typing has ended.
        return !keyboard.typing;
    }
};

export const TextTool: Tool = {
    ...TextCommand,
    component: Text,
    designComponent: DesignText
};
