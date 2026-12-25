import React, { useEffect, useRef, useState } from 'react';
import { snapshot as json } from 'src/store';
import { Button } from '../Controls';
import { ActionsMenu } from './ActionsMenu';
import { useActions, useCurrentDocument, useEffects } from 'src/app/hooks';
import { minWidthProblem, ordered, readDimension, sizesDimension } from 'src/app/variableModes';
import type { VariableDimension } from 'src/app/types';
import styles from './styles.css';

const MAX_MODES = 100;

export function DimensionEditor({
    dimension,
    onSaved,
    onCancel,
    onDirty,
    onDeleted
}: {
    dimension?: VariableDimension;
    onSaved: (id: string) => void;
    onCancel: () => void;
    onDirty: (dirty: boolean) => void;
    onDeleted: () => void;
}) {
    const document = useCurrentDocument();
    const { newId } = useEffects();
    const { createDimension, updateDimension, deleteDimensionMode, deleteDimension } = useActions();
    const [original] = useState(() => (dimension ? JSON.stringify(json(dimension)) : ''));
    const [draft, setDraft] = useState<VariableDimension>(() => {
        if (dimension) {
            return structuredClone(json(dimension));
        }
        const id = newId();
        const modeId = newId();

        return {
            id,
            name: '',
            order: Object.keys(document.dimensions).length,
            defaultModeId: modeId,
            modes: { [modeId]: { id: modeId, name: 'Default', order: 0 } }
        };
    });
    const [problem, setProblem] = useState('');
    const [deleting, setDeleting] = useState<string>();
    const nameInput = useRef<HTMLInputElement>(null);
    // Traverse the tracked proxy so remote changes to any field invalidate the draft.
    const changedElsewhere = Boolean(dimension && original !== JSON.stringify(dimension));
    const dirty = original !== JSON.stringify(draft);
    const modes = ordered(draft.modes);
    const sizes = sizesDimension(document.dimensions);
    const otherSizes = sizes && sizes.id !== draft.id ? sizes : undefined;

    useEffect(() => {
        if (!dimension) {
            nameInput.current?.focus();
        }
    }, [dimension]);

    const change = (next: VariableDimension) => {
        setDraft(next);
        setProblem('');
        setDeleting(undefined);
        onDirty(original !== JSON.stringify(next));
    };
    const removeUnsavedMode = (id: string) => {
        if (dimension?.modes[id] || modes.length === 1) {
            return;
        }
        const remaining = modes.filter((mode) => mode.id !== id);
        const fallback =
            remaining.find((mode) => mode.id === dimension?.defaultModeId) ?? remaining[0];
        change({
            ...draft,
            modes: Object.fromEntries(remaining.map((mode) => [mode.id, mode])),
            defaultModeId: draft.defaultModeId === id ? fallback.id : draft.defaultModeId
        });
    };
    const move = (id: string, direction: number) => {
        const index = modes.findIndex((mode) => mode.id === id);
        const next = [...modes];
        const other = next[index + direction];
        if (!other) {
            return;
        }
        [next[index], next[index + direction]] = [other, next[index]];
        change({
            ...draft,
            modes: Object.fromEntries(next.map((mode, order) => [mode.id, { ...mode, order }]))
        });
    };
    const save = () => {
        if (document.locked || changedElsewhere) {
            return;
        }
        try {
            const validated = readDimension(draft);
            const widthProblem = minWidthProblem(validated);
            if (widthProblem) {
                setProblem(widthProblem);

                return;
            }
            if (
                Object.values(document.dimensions).some(
                    (item) => item.id !== dimension?.id && item.name === validated.name
                )
            ) {
                setProblem('A dimension already has this name.');

                return;
            }
            const id = dimension?.id ?? createDimension(validated.name);
            if (!id) {
                setProblem('The dimension could not be created.');

                return;
            }
            updateDimension({ ...validated, id });
            onDirty(false);
            onSaved(id);
        } catch (error) {
            setProblem(
                error instanceof Error ? error.message : 'Check the dimension and mode names.'
            );
        }
    };
    const remove = () => {
        if (document.locked || changedElsewhere || dirty || !dimension || !deleting) {
            return;
        }
        if (deleting === dimension.id) {
            deleteDimension(dimension.id);
            onDirty(false);
            onCancel();
            onDeleted();

            return;
        }
        deleteDimensionMode({ dimensionId: dimension.id, modeId: deleting });
        onDirty(false);
        onSaved(dimension.id);
        onDeleted();
    };

    return (
        <form
            onSubmit={(event) => {
                event.preventDefault();
                save();
            }}
        >
            <fieldset disabled={document.locked} className={styles.editorFields}>
                {!dimension && <h3>New dimension</h3>}
                {changedElsewhere && (
                    <div className={styles.notice} role="alert">
                        This dimension changed elsewhere. Reload it before saving to keep those
                        changes.
                        <button
                            type="button"
                            onClick={() => {
                                onDirty(false);
                                onSaved(draft.id);
                            }}
                        >
                            Reload dimension
                        </button>
                    </div>
                )}
                <div className={styles.rowHeader}>
                    <label
                        className={
                            dimension
                                ? `${styles.formField} ${styles.titleField}`
                                : styles.formField
                        }
                    >
                        Dimension name
                        <input
                            ref={nameInput}
                            aria-label={
                                dimension
                                    ? `Name of dimension ${dimension.name}`
                                    : 'New dimension name'
                            }
                            value={draft.name}
                            maxLength={200}
                            required
                            onChange={(event) => change({ ...draft, name: event.target.value })}
                        />
                    </label>
                    {dimension && (
                        <ActionsMenu label="Dimension actions">
                            {dirty && (
                                <p className={styles.resolution}>
                                    Save changes to reorder or delete.
                                </p>
                            )}
                            {[-1, 1].map((direction) => {
                                const dimensions = ordered(document.dimensions);
                                const index = dimensions.findIndex(
                                    (item) => item.id === dimension.id
                                );
                                const other = dimensions[index + direction];

                                return (
                                    <button
                                        key={direction}
                                        type="button"
                                        disabled={dirty || changedElsewhere || !other}
                                        onClick={() => {
                                            [dimensions[index], dimensions[index + direction]] = [
                                                other,
                                                dimension
                                            ];
                                            dimensions.forEach((item, order) =>
                                                updateDimension({ ...json(item), order })
                                            );
                                            onSaved(dimension.id);
                                        }}
                                    >
                                        Move {direction < 0 ? 'up' : 'down'}
                                    </button>
                                );
                            })}
                            <button
                                type="button"
                                disabled={dirty || changedElsewhere}
                                onClick={() => setDeleting(dimension.id)}
                            >
                                Delete dimension
                            </button>
                        </ActionsMenu>
                    )}
                </div>
                {dimension ? (
                    <div className={styles.metadata}>
                        <span className={styles.badge}>
                            {sizes?.id === dimension.id ? 'Sizes' : 'Dimension'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>
                            {modes.length} {modes.length === 1 ? 'mode' : 'modes'}
                        </span>
                    </div>
                ) : (
                    <p className={styles.resolution}>
                        A dimension is a category: Theme has Light and Dark modes; Size could have
                        Small and Large. Choose names that describe your design.
                    </p>
                )}
                <div className={styles.section}>
                    <label className={styles.formField}>
                        Select modes by
                        <select
                            aria-label="Select modes by"
                            value={draft.selection ?? 'manual'}
                            onChange={(event) =>
                                change({
                                    ...draft,
                                    selection: event.target.value === 'width' ? 'width' : undefined
                                })
                            }
                        >
                            <option value="manual">Manual selection</option>
                            <option
                                value="width"
                                disabled={Boolean(otherSizes) && draft.selection !== 'width'}
                            >
                                Page width · Sizes
                            </option>
                        </select>
                    </label>
                    {otherSizes && (
                        <p className={styles.resolution}>
                            {otherSizes.name} is this document’s Sizes. A document has one Sizes
                            dimension, so this one is selected manually.
                        </p>
                    )}
                    {draft.selection === 'width' && !otherSizes && (
                        <p className={styles.resolution}>
                            These modes are the document’s Sizes. On each page, the mode with the
                            highest minimum at or below the page’s width wins. Below all minimums,
                            the default applies. Leave a minimum empty to keep that mode manual.
                            Explicit mode overrides still win; other dimensions stay independent.
                        </p>
                    )}
                    <div className={styles.sectionHeading}>
                        <h4>Modes</h4>
                        <button
                            type="button"
                            disabled={modes.length >= MAX_MODES}
                            onClick={() => {
                                const id = newId();
                                change({
                                    ...draft,
                                    modes: {
                                        ...draft.modes,
                                        [id]: { id, name: '', order: modes.length }
                                    }
                                });
                            }}
                        >
                            Add mode
                        </button>
                    </div>
                    <p className={styles.resolution}>
                        Modes are choices within this dimension. The default supplies the value for
                        modes you haven’t customized.
                    </p>
                    <div className={styles.modeList}>
                        {modes.map((mode, index) => (
                            <div className={styles.modeEdit} key={mode.id}>
                                <input
                                    aria-label={`Name of mode ${dimension?.modes[mode.id]?.name ?? mode.name} in ${dimension?.name ?? 'new dimension'}`}
                                    value={mode.name}
                                    placeholder="Mode name"
                                    required
                                    maxLength={200}
                                    onChange={(event) =>
                                        change({
                                            ...draft,
                                            modes: {
                                                ...draft.modes,
                                                [mode.id]: { ...mode, name: event.target.value }
                                            }
                                        })
                                    }
                                />
                                <label className={styles.defaultChoice}>
                                    <input
                                        type="radio"
                                        name={`default-${draft.id}`}
                                        aria-label={`Use ${mode.name} as default`}
                                        checked={draft.defaultModeId === mode.id}
                                        onChange={() =>
                                            change({ ...draft, defaultModeId: mode.id })
                                        }
                                    />{' '}
                                    Default
                                </label>
                                <ActionsMenu label={`Actions for mode ${mode.name}`}>
                                    <button
                                        type="button"
                                        disabled={index === 0}
                                        onClick={() => move(mode.id, -1)}
                                    >
                                        Move up
                                    </button>
                                    <button
                                        type="button"
                                        disabled={index === modes.length - 1}
                                        onClick={() => move(mode.id, 1)}
                                    >
                                        Move down
                                    </button>
                                    {dimension?.modes[mode.id] ? (
                                        <button
                                            type="button"
                                            disabled={
                                                dirty || modes.length === 1 || changedElsewhere
                                            }
                                            onClick={() => setDeleting(mode.id)}
                                        >
                                            Delete mode {mode.name}
                                        </button>
                                    ) : (
                                        <button
                                            type="button"
                                            disabled={modes.length === 1}
                                            onClick={() => removeUnsavedMode(mode.id)}
                                        >
                                            Remove unsaved mode {mode.name}
                                        </button>
                                    )}
                                </ActionsMenu>
                                {draft.selection === 'width' && (
                                    <label className={`${styles.formField} ${styles.widthRule}`}>
                                        Minimum page width (px)
                                        <input
                                            type="number"
                                            min="0"
                                            step="any"
                                            aria-label={`Minimum page width for ${mode.name}`}
                                            placeholder="Manual only"
                                            value={mode.minWidth ?? ''}
                                            onChange={(event) =>
                                                change({
                                                    ...draft,
                                                    modes: {
                                                        ...draft.modes,
                                                        [mode.id]: {
                                                            ...mode,
                                                            minWidth:
                                                                event.target.value === ''
                                                                    ? undefined
                                                                    : event.target.valueAsNumber
                                                        }
                                                    }
                                                })
                                            }
                                        />
                                    </label>
                                )}
                            </div>
                        ))}
                    </div>
                </div>
                {problem && (
                    <p className={styles.problem} role="alert">
                        {problem}
                    </p>
                )}
                {deleting && (
                    <div role="group" aria-label="Confirm deletion" className={styles.notice}>
                        <p>
                            {deleting === dimension?.id
                                ? 'Delete this dimension and its mode values? Base values remain.'
                                : 'Delete this mode and its values? The remaining modes keep their values.'}
                        </p>
                        <div className={styles.actions}>
                            <button type="button" onClick={() => setDeleting(undefined)}>
                                Keep
                            </button>
                            <button type="button" onClick={remove}>
                                Delete
                            </button>
                        </div>
                    </div>
                )}
                <div className={styles.formActions}>
                    <Button onClick={onCancel}>Cancel</Button>
                    <Button
                        type="submit"
                        kind="primary"
                        disabled={changedElsewhere || Boolean(dimension && !dirty)}
                    >
                        {dimension ? 'Save changes' : 'Create dimension'}
                    </Button>
                </div>
            </fieldset>
        </form>
    );
}
