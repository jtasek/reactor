import React, {
    ChangeEvent,
    FC,
    KeyboardEvent,
    useCallback,
    useEffect,
    useRef,
    useState
} from 'react';
import { CircleMinus, CirclePlus } from 'lucide-react';
import type { PropertyRow, PropertyValue } from 'src/app/properties';
import type { Variable } from 'src/app/types';
import { Slider } from '../Slider';
import { SharedOnRelease } from './SharedOnRelease';
import { Icon } from '../Icon';
import { ColorInput } from '../ColorInput';
import styles from './styles.css';

/** The picker's color for no color, or mixed colors, whose swatch is drawn struck through. */
const NO_COLOR = '#000000';

interface Props {
    row: PropertyRow;
    /** The shapes the panel shows. */
    shapeIds: string[];
    onChange: (shapeIds: string[], key: string, value: PropertyValue) => void;
    /** The variables of the property's kind, which it may use. */
    variables: Variable[];
    unavailableVariables?: string[];
    /** The variable every shape follows for the property. */
    variable?: Variable;
    /** What the value cannot show, under the field. */
    note?: string;
    onBind: (shapeIds: string[], key: string, variableId: string) => void;
    onUnbind: (shapeIds: string[], key: string) => void;
    exposure?: { active: boolean; disabled: boolean; onToggle: () => void };
}

/**
 * The typed text of a text or number field. Typing edits a draft that is applied
 * on Enter, on blur or when the pointer is pressed elsewhere, to the shapes
 * selected when typing began; Escape discards it. The field then shows the
 * shapes' actual value again, so a rejected edit does not linger. Mixed values
 * show an empty input with a "Mixed" placeholder. Enter also leaves the Name
 * field.
 */
function useDraft(row: PropertyRow, shapeIds: string[], onChange: Props['onChange']) {
    const { property, value, mixed } = row;
    const zero = property.kind === 'number' ? property.zero : undefined;
    const shown = mixed || value === undefined || (zero && value === 0) ? '' : String(value);
    const [edit, setEdit] = useState<{ text: string; shapeIds: string[] } | null>(null);
    const ref = useRef<HTMLInputElement>(null);

    const apply = useCallback(() => {
        setEdit(null);

        if (!edit) {
            return;
        }

        if (property.kind !== 'number') {
            onChange(edit.shapeIds, property.key, edit.text);

            return;
        }

        const text = edit.text.trim();
        const number = text === '' ? (zero ? 0 : NaN) : Number(text);

        if (!Number.isFinite(number)) {
            return;
        }

        onChange(edit.shapeIds, property.key, number);
    }, [edit, onChange, property, zero]);

    // Apply a pending edit before a press elsewhere acts on it: selecting another
    // shape can remove this field before it would lose focus.
    useEffect(() => {
        if (!edit) {
            return;
        }

        const handlePointerDown = (event: PointerEvent) => {
            if (event.target instanceof Node && ref.current?.contains(event.target)) {
                return;
            }

            apply();
        };

        document.addEventListener('pointerdown', handlePointerDown, true);

        return () => document.removeEventListener('pointerdown', handlePointerDown, true);
    }, [edit, apply]);

    return {
        ref,
        value: edit?.text ?? shown,
        placeholder: mixed ? 'Mixed' : zero,
        onChange: (event: ChangeEvent<HTMLInputElement>) =>
            setEdit({ text: event.target.value, shapeIds: edit?.shapeIds ?? shapeIds }),
        onBlur: apply,
        onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => {
            // Enter also confirms an input method composition; leave that alone.
            if (event.nativeEvent.isComposing) {
                return;
            }

            if (event.key === 'Enter') {
                if (property.key === 'name') {
                    event.currentTarget.blur();
                    return;
                }

                apply();
            }

            if (event.key === 'Escape') {
                setEdit(null);
            }
        }
    };
}

/**
 * Arrow keys on a closed pop-up change its choice at once in some browsers, which
 * here would link or unlink by accident; they open the menu instead.
 */
const openOnArrow = (event: KeyboardEvent<HTMLSelectElement>) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') {
        return;
    }
    event.preventDefault();
    try {
        event.currentTarget.showPicker();
    } catch {
        // Without showPicker, Space and Enter still open it.
    }
};

const unavailableNote = ' — modes unavailable for this property';

/** Picks a variable for the property; it shows only its mark. */
const VariablePicker: FC<
    Pick<Props, 'row' | 'shapeIds' | 'variables' | 'unavailableVariables' | 'onBind'>
> = ({ row, shapeIds, variables, unavailableVariables = [], onBind }) => {
    const { property, readOnly } = row;
    const hint =
        variables.length > 0
            ? `Use a variable for ${property.label}`
            : 'No compatible variables. Create one in the Variables panel.';

    return (
        <select
            className={styles.variablePicker}
            aria-label={`Variable for ${property.label}`}
            title={readOnly ? 'This property is read-only' : hint}
            value=""
            disabled={readOnly || variables.length === 0}
            onKeyDown={openOnArrow}
            onChange={(event) => onBind(shapeIds, property.key, event.target.value)}
        >
            <option value="" disabled>
                ◇
            </option>
            {variables.map((item) => (
                <option
                    key={item.id}
                    value={item.id}
                    disabled={unavailableVariables.includes(item.id)}
                >
                    {item.name}
                    {unavailableVariables.includes(item.id) ? unavailableNote : ''}
                </option>
            ))}
        </select>
    );
};

/** The variable a property follows, in place of its field, with a button to stop. */
const BoundVariable: FC<{
    id: string;
    row: PropertyRow;
    variable: Variable;
    onUnbind: () => void;
}> = ({ id, row, variable, onUnbind }) => (
    <>
        <output id={id} className={styles.bound} title={variable.name}>
            ◆ {variable.name}
        </output>
        <button
            type="button"
            aria-label={`Stop using ${variable.name} for ${row.property.label}`}
            disabled={row.readOnly}
            onClick={onUnbind}
        >
            ×
        </button>
    </>
);

/**
 * One property as a typed field: a checkbox for booleans (indeterminate when
 * mixed), otherwise a text or number input that edits as `useDraft` describes.
 * A property every shape takes from one variable shows the variable instead of
 * a field, so it is changed in the Variables panel, never by accident for every
 * shape using it.
 */
export const PropertyField: FC<Props> = ({
    row,
    shapeIds,
    onChange,
    variables,
    unavailableVariables,
    variable,
    note,
    onBind,
    onUnbind,
    exposure
}) => {
    const { property, value, mixed, readOnly } = row;
    const id = `property-${property.key}`;
    const draft = useDraft(row, shapeIds, onChange);
    const textField = (
        <input
            {...draft}
            id={id}
            type={property.kind === 'number' ? 'number' : 'text'}
            step={property.kind === 'number' ? 'any' : undefined}
            readOnly={readOnly}
        />
    );
    const unit = property.kind === 'number' ? property.unit : undefined;

    return (
        <tr data-property={property.key}>
            <td>
                <label htmlFor={id}>{property.label}</label>
                {exposure && (
                    <button
                        type="button"
                        className={styles.exposeButton}
                        title={
                            exposure.active
                                ? 'Use the source value in every instance'
                                : 'Let instances change this property'
                        }
                        aria-label={
                            exposure.active
                                ? `Stop exposing ${property.label}`
                                : `Expose ${property.label} to instances`
                        }
                        aria-pressed={exposure.active}
                        disabled={exposure.disabled}
                        onClick={exposure.onToggle}
                    >
                        <Icon
                            icon={{
                                component: exposure.active ? CircleMinus : CirclePlus,
                                size: 16
                            }}
                        />
                    </button>
                )}
                {!variable && property.write && property.kind !== 'choice' && (
                    <VariablePicker
                        row={row}
                        shapeIds={shapeIds}
                        variables={variables}
                        unavailableVariables={unavailableVariables}
                        onBind={onBind}
                    />
                )}
            </td>
            <td>
                {variable ? (
                    <BoundVariable
                        id={id}
                        row={row}
                        variable={variable}
                        onUnbind={() => onUnbind(shapeIds, property.key)}
                    />
                ) : property.kind === 'boolean' ? (
                    <input
                        id={id}
                        type="checkbox"
                        checked={value === true}
                        disabled={readOnly}
                        ref={(input) => {
                            if (input) {
                                input.indeterminate = mixed;
                            }
                        }}
                        onChange={(event) => onChange(shapeIds, property.key, event.target.checked)}
                    />
                ) : property.kind === 'color' ? (
                    <>
                        <SharedOnRelease>
                            <ColorInput
                                id={id}
                                label={property.label}
                                className={styles.color}
                                data-no-color={mixed || !value ? '' : undefined}
                                value={
                                    !mixed && typeof value === 'string' && value ? value : NO_COLOR
                                }
                                disabled={readOnly}
                                onValue={(color) => onChange(shapeIds, property.key, color)}
                            />
                        </SharedOnRelease>
                        {mixed && <span>Mixed</span>}
                        <button
                            type="button"
                            aria-label={`No ${property.label.toLowerCase()}`}
                            aria-pressed={!mixed && value === ''}
                            disabled={readOnly}
                            onClick={() => onChange(shapeIds, property.key, '')}
                        >
                            None
                        </button>
                    </>
                ) : property.kind === 'choice' ? (
                    <div
                        id={id}
                        role="group"
                        aria-label={property.label}
                        className={styles.segments}
                    >
                        {property.options.map((option) => (
                            <button
                                key={option.value}
                                type="button"
                                aria-label={option.label}
                                title={option.label}
                                aria-pressed={!mixed && value === option.value}
                                disabled={readOnly}
                                onClick={() => onChange(shapeIds, property.key, option.value)}
                            >
                                {option.icon ? (
                                    <svg
                                        viewBox="0 0 24 16"
                                        width="24"
                                        height="16"
                                        aria-hidden="true"
                                    >
                                        <path d={option.icon} />
                                    </svg>
                                ) : (
                                    option.label
                                )}
                            </button>
                        ))}
                    </div>
                ) : unit ? (
                    <span className={styles.unit}>
                        {textField}
                        <span aria-hidden="true">{unit}</span>
                    </span>
                ) : (
                    textField
                )}
                {property.kind === 'number' && property.range && !mixed && !variable && (
                    <SharedOnRelease>
                        <Slider
                            label={property.label}
                            min={property.range.min}
                            max={property.range.max}
                            step={property.range.step}
                            value={typeof value === 'number' ? value : property.range.max}
                            disabled={readOnly}
                            onChange={(number) => onChange(shapeIds, property.key, number)}
                        />
                    </SharedOnRelease>
                )}
                {note && (
                    <small className={styles.note} role="note">
                        {note}
                    </small>
                )}
                {exposure?.active && (
                    <small className={styles.exposureStatus} role="status">
                        Editable properties
                    </small>
                )}
            </td>
        </tr>
    );
};

/**
 * Two properties read together, such as X and Y, as one row of two fields, each
 * named by a letter inside it. Each field links to a variable on its own.
 */
export const PropertyPair: FC<{
    label: string;
    fields: (Omit<Props, 'exposure'> & { letter: string })[];
}> = ({ label, fields }) => (
    <tr data-property-pair={label}>
        <th scope="row">{label}</th>
        <td>
            <div className={styles.pair}>
                {fields.map((field) => (
                    <PairField key={field.row.property.key} {...field} />
                ))}
            </div>
            {fields.map(
                ({ row, note }) =>
                    note && (
                        <small key={row.property.key} className={styles.note} role="note">
                            {note}
                        </small>
                    )
            )}
        </td>
    </tr>
);

const PairField: FC<Omit<Props, 'exposure' | 'note'> & { letter: string }> = ({
    letter,
    row,
    shapeIds,
    onChange,
    variables,
    unavailableVariables,
    variable,
    onBind,
    onUnbind
}) => {
    const { property, readOnly } = row;
    const id = `property-${property.key}`;
    const draft = useDraft(row, shapeIds, onChange);
    // Unlinking from the menu removes it; focus moves on to the field it leaves.
    const [unlinked, setUnlinked] = useState(false);

    useEffect(() => {
        if (unlinked && !variable) {
            draft.ref.current?.focus();
            setUnlinked(false);
        }
    }, [unlinked, variable, draft.ref]);

    return (
        <span
            className={`${styles.limit} ${styles.pairField}`}
            data-property={property.key}
            data-linked={variable ? '' : undefined}
        >
            <span aria-hidden="true">{letter}</span>
            {variable ? (
                <LinkedValue
                    row={row}
                    variable={variable}
                    variables={variables}
                    unavailableVariables={unavailableVariables}
                    onBind={(variableId) => onBind(shapeIds, property.key, variableId)}
                    onUnbind={() => {
                        setUnlinked(true);
                        onUnbind(shapeIds, property.key);
                    }}
                />
            ) : (
                <>
                    <input
                        {...draft}
                        id={id}
                        aria-label={property.label}
                        type="number"
                        step="any"
                        readOnly={readOnly}
                    />
                    {property.write && (
                        <VariablePicker
                            row={row}
                            shapeIds={shapeIds}
                            variables={variables}
                            unavailableVariables={unavailableVariables}
                            onBind={onBind}
                        />
                    )}
                </>
            )}
        </span>
    );
};

const UNLINK = '';

/**
 * A pair field that follows a variable: its value in the link color with a ◆ at
 * its end. Pressing anywhere on it opens a menu to follow another variable, or
 * to unlink and keep the value.
 */
const LinkedValue: FC<{
    row: PropertyRow;
    variable: Variable;
    variables: Variable[];
    unavailableVariables?: string[];
    onBind: (variableId: string) => void;
    onUnbind: () => void;
}> = ({ row, variable, variables, unavailableVariables = [], onBind, onUnbind }) => {
    const { property, value, mixed, readOnly } = row;
    const shown = mixed || value === undefined ? 'Mixed' : String(value);

    return (
        <>
            <output aria-hidden="true">{shown}</output>
            <span aria-hidden="true" className={styles.linkMark}>
                ◆
            </span>
            <select
                className={styles.linkMenu}
                aria-label={`${property.label}, ${shown}, linked to ${variable.name}`}
                title={`${variable.name} = ${shown}`}
                value={variable.id}
                disabled={readOnly}
                onKeyDown={openOnArrow}
                onChange={(event) =>
                    event.target.value === UNLINK ? onUnbind() : onBind(event.target.value)
                }
            >
                <optgroup label={`${property.label} follows`}>
                    {variables.map((item) => (
                        <option
                            key={item.id}
                            value={item.id}
                            disabled={unavailableVariables.includes(item.id)}
                        >
                            {item.name}
                            {unavailableVariables.includes(item.id) ? unavailableNote : ''}
                        </option>
                    ))}
                </optgroup>
                <option value={UNLINK}>
                    {mixed ? 'Unlink, keep each value' : `Unlink, keep ${shown}`}
                </option>
            </select>
        </>
    );
};
