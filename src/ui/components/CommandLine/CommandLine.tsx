import React, {
    FC,
    type RefObject,
    SubmitEvent,
    useEffect,
    useId,
    useLayoutEffect,
    useRef,
    useState
} from 'react';
import { ArrowLeft, ChevronRight, Command, Search, Sparkles, X, Repeat2 } from 'lucide-react';
import { Icon } from '../Icon';
import { VariablePicker } from './VariablePicker';
import { shortcutKeys, shortcutLabel, usesCommandKey } from '../CommandBar/shortcutLabel';
import { SELECTION_HELP, SELECTION_PATTERN } from './selection';
import styles from './styles.css';
import { CREATION_PATTERN, PROPERTY_ALIAS_HELP } from './creation';
import { editorForAction, editorForInput, editorInput, parameterLabel } from './parameters';
import type { ParameterEditor } from './parameters';

import { canSuggestBinding, completeParameters } from './completion';
import type { CompletionProperty, CompletionVariable } from './completion';
import { submitCandidate } from './search';
import type { Suggestion } from './search';
import { useCommandSearch } from './useCommandSearch';
import { recentCommands, rememberCommand, clearRecentCommands, recentSuggestion } from './history';

/** Property suggestions listed above command matches for a bare word. */
const BARE_COMPLETIONS = 3;
const isCompletion = (item?: Suggestion) => Boolean(item?.id.startsWith('complete:'));
const STALE_TARGET = 'Selection changed. Check the target above, then apply again.';

export interface Props {
    renderEditPreview?: (input: string) => React.ReactNode;
    literalProperties?: string[];
    bindingProperties?: CompletionProperty[];
    variables?: CompletionVariable[];
    historyKey: string;
    onSubmit: (command: string) => string | undefined;
    suggestions?: Suggestion[];
    context?: string;
    targetKey?: string;
    stackContext?: string;
    placement?: string;
    selectionHelp?: string;
    onClose?: () => void;
    onAskAi?: (text: string) => Promise<string | undefined>;
    /** What was typed while the palette loaded. */
    typed?: RefObject<string>;
}

export const CommandLine: FC<Props> = ({
    renderEditPreview,
    literalProperties,
    bindingProperties = [],
    variables = [],
    historyKey,
    onSubmit,
    suggestions = [],
    context,
    targetKey = context,
    stackContext,
    placement,
    onAskAi,
    onClose,
    selectionHelp,
    typed
}) => {
    const [history, setHistory] = useState(() => ({
        documentId: historyKey,
        commands: recentCommands(historyKey)
    }));
    const recent =
        history.documentId === historyKey ? history.commands : recentCommands(historyKey);
    const setRecent = (commands: string[]) => setHistory({ documentId: historyKey, commands });
    const [value, setValue] = useState('');
    const [message, setMessage] = useState<string>();
    const [open, setOpen] = useState(true);
    const [active, setActive] = useState(-1);
    const [commandFocused, setCommandFocused] = useState(true);
    const [caretAtEnd, setCaretAtEnd] = useState(true);
    const [editor, setEditor] = useState<ParameterEditor>();
    const [pending, setPending] = useState(false);
    /** The selection changed under a typed command; the next submit only confirms it. */
    const [staleTarget, setStaleTarget] = useState(false);
    /** The editor was opened from a suggestion, so its fields replace the typed syntax help. */
    const [guided, setGuided] = useState(false);
    const listId = useId();
    const recentListId = useId();
    const repeatHintId = useId();
    const inputRef = useRef<HTMLInputElement>(null);
    const formRef = useRef<HTMLFormElement>(null);
    const priorContext = useRef(targetKey);
    const focusParameters = useRef(false);
    const query = value.trim().toLowerCase();
    const mac = usesCommandKey();
    const showingRecent = !query && recent.length > 0;
    const recentItems = recent.map((input) => recentSuggestion(input, suggestions, variables));
    const search = useCommandSearch(suggestions, query, open && !editor && !value.includes('='));
    const completions =
        open &&
        commandFocused &&
        caretAtEnd &&
        !suggestions.some(
            (item) => item.id.toLowerCase() === query || item.name.toLowerCase() === query
        )
            ? completeParameters(value, bindingProperties, variables, literalProperties)
            : [];
    const completing = completions.length > 0;
    const completingBareQuery = completing && !/[\s=]/.test(value.trim());
    // A bare word can name a property or a command, so keep both in reach.
    const shownRecent = showingRecent ? recentItems : [];
    const actionMatches = completing
        ? completingBareQuery
            ? [...completions.slice(0, BARE_COMPLETIONS), ...search.matches]
            : completions
        : search.matches;
    const matches = [...shownRecent, ...actionMatches];
    const waiting = !completing && search.waiting;
    const resolve = () => [...shownRecent, ...search.resolve()];
    const lastCommand = !query && !editor ? recentItems[0] : undefined;
    const repeatReason =
        lastCommand && !lastCommand.enabled
            ? (lastCommand.unavailable ??
              `${lastCommand.name} is not available for the current selection.`)
            : undefined;
    const listShown = open && (completing || !editor) && matches.length > 0;

    const directInput =
        (CREATION_PATTERN.test(value.trim()) && !/^create\s/i.test(value.trim())) ||
        suggestions.some(
            (item) =>
                !item.go &&
                (item.id.toLowerCase() === query || item.name.toLowerCase() === query) &&
                !editorForAction(item.id)
        );
    const choosing = !completing && listShown && (active >= 0 || !directInput);
    const chosenIndex = Math.max(0, Math.min(active, matches.length - 1));
    const creating = editor?.creation || CREATION_PATTERN.test(value.trim());
    const displayContext =
        editor &&
        ('gap' in editor.values ||
            'padding' in editor.values ||
            ['gap', 'padding'].includes(editor.values.property))
            ? (stackContext ?? context)
            : context;
    const commandName = suggestions.find(
        (item) => item.id.toLowerCase() === query || item.name.toLowerCase() === query
    )?.name;

    // Before the next key press, so no letter typed meanwhile is lost.
    useLayoutEffect(() => {
        const previous = document.activeElement;
        const form = formRef.current;
        inputRef.current?.focus();
        setValue(typed?.current ?? '');

        return () => {
            if (
                previous instanceof HTMLElement &&
                previous.isConnected &&
                (form?.contains(document.activeElement) || document.activeElement === document.body)
            ) {
                previous.focus();
            }
        };
    }, [typed]);

    useEffect(() => {
        if (priorContext.current !== targetKey && value.trim()) {
            setStaleTarget(true);
        }
        priorContext.current = targetKey;
    }, [targetKey, value]);

    useEffect(() => {
        if (active >= 0 && listShown) {
            formRef.current
                ?.querySelector('[aria-selected="true"]')
                ?.scrollIntoView({ block: 'nearest' });
        }
    }, [active, listShown]);

    useEffect(() => {
        if (!focusParameters.current || !editor) {
            return;
        }

        focusParameters.current = false;
        const field = formRef.current?.querySelector<HTMLInputElement | HTMLSelectElement>(
            'fieldset input, fieldset select'
        );
        field?.focus();
        if (field instanceof HTMLInputElement) {
            field.select();
        }
    }, [editor]);

    const changeParameter = (key: string, value: string) => {
        if (!editor) {
            return;
        }
        const next = { ...editor, values: { ...editor.values, [key]: value } };
        if (key === 'property' && 'variable' in next.values) {
            next.values.variable = '';
        }
        setEditor(next);
        setValue(editorInput(next));
        setMessage(undefined);
    };
    const acceptCompletion = (item: Suggestion) => {
        if (pending || item.input === undefined) {
            return;
        }
        setValue(item.input);
        setEditor(editorForInput(item.input));
        setGuided(false);
        setMessage(undefined);
        setOpen(false);
        setActive(-1);
        inputRef.current?.focus();
    };
    const back = () => {
        setEditor(undefined);
        setGuided(false);
        setStaleTarget(false);
        setValue('');
        setMessage(undefined);
        setActive(-1);
        setOpen(true);
        inputRef.current?.focus();
    };
    const choose = (item: Suggestion) => {
        if (pending) {
            return;
        }

        if (!item.enabled) {
            setMessage(
                item.unavailable ?? `${item.name} is not available for the current selection.`
            );

            return;
        }
        if (item.go) {
            onClose?.();
            item.go();

            return;
        }
        const next =
            item.input !== undefined ? editorForInput(item.input) : editorForAction(item.id);
        focusParameters.current = Boolean(next);
        setEditor(next);
        setGuided(Boolean(next) && item.input === undefined);
        setStaleTarget(false);
        setValue(item.input ?? (next ? editorInput(next) : item.id));
        setMessage(undefined);
        setOpen(false);
        setActive(-1);
    };
    const handleSubmit = (event: SubmitEvent) => {
        event.preventDefault();
        if (pending) {
            return;
        }
        const commandMatch = completingBareQuery ? search.resolve()[0] : undefined;
        const candidate =
            commandMatch ??
            submitCandidate({
                waiting,
                directInput,
                choosing,
                matches,
                chosenIndex,
                resolve
            });
        if (candidate) {
            choose(candidate);

            return;
        }
        if (!value.trim() || (editor && !editor.creation && !value.includes('='))) {
            setMessage('Enter at least one value. Blank fields stay unchanged.');

            return;
        }
        if (staleTarget) {
            setStaleTarget(false);
            setMessage(STALE_TARGET);

            return;
        }
        execute(value);
    };
    const execute = (input: string) => {
        const problem = onSubmit(input);
        setMessage(problem);
        setOpen(false);
        if (problem) {
            return;
        }
        setRecent(rememberCommand(historyKey, input));
        if (/ tool$/i.test(input.trim())) {
            onClose?.();

            return;
        }
        setValue('');
        setEditor(undefined);
        setGuided(false);
        setMessage('Command completed.');
        inputRef.current?.focus();
    };

    const option = (item: Suggestion, index: number) => (
        <li
            key={item.id}
            id={`${listId}-${index}`}
            role="option"
            aria-selected={index === chosenIndex}
            aria-disabled={!item.enabled}
            aria-keyshortcuts={item.shortcut ? shortcutKeys(item.shortcut, mac) : undefined}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => (isCompletion(item) ? acceptCompletion(item) : choose(item))}
            onKeyDown={(event) => {
                if (event.key === 'Enter') {
                    if (isCompletion(item)) {
                        acceptCompletion(item);

                        return;
                    }
                    choose(item);
                }
            }}
        >
            {/* Tool metadata may color an icon; rows use the palette's ink. */}
            <Icon
                icon={{
                    component: item.icon?.component ?? Command,
                    size: 18
                }}
            />
            <div>
                <strong>{item.name}</strong>
                <span>
                    {item.enabled
                        ? item.description
                        : (item.unavailable ?? 'Unavailable for the current selection')}
                </span>
            </div>
            {item.shortcut && (
                // Announced through the option's aria-keyshortcuts.
                <kbd title="Canvas shortcut" aria-hidden="true">
                    {shortcutLabel(item.shortcut, mac)}
                </kbd>
            )}
            <Icon icon={{ component: ChevronRight, size: 14 }} />
        </li>
    );

    return (
        <form
            ref={formRef}
            className={styles.commandLine}
            aria-label="Command palette"
            onSubmit={handleSubmit}
            onKeyDownCapture={(event) => {
                if (event.nativeEvent.isComposing) {
                    if (event.key === 'Enter') {
                        event.preventDefault();
                    }

                    return;
                }
                if (event.key === 'Escape' && completing) {
                    event.preventDefault();
                    event.stopPropagation();
                    setOpen(false);

                    return;
                }
                // A search field with text clears itself first; the next Escape goes back.
                if (
                    event.key === 'Escape' &&
                    event.target instanceof HTMLInputElement &&
                    event.target.type === 'search' &&
                    event.target.value
                ) {
                    return;
                }
                if (event.key === 'Escape') {
                    event.preventDefault();
                    event.stopPropagation();
                    if (editor) {
                        back();

                        return;
                    }
                    onClose?.();
                }
            }}
        >
            <header className={styles.search}>
                <Icon icon={{ component: Search, size: 20 }} />
                <input
                    ref={inputRef}
                    type="text"
                    role="combobox"
                    aria-label="Command"
                    aria-expanded={listShown}
                    aria-controls={
                        listShown
                            ? [
                                  shownRecent.length ? recentListId : '',
                                  actionMatches.length ? listId : ''
                              ]
                                  .filter(Boolean)
                                  .join(' ')
                            : undefined
                    }
                    aria-autocomplete="list"
                    aria-activedescendant={
                        listShown && matches[chosenIndex] ? `${listId}-${chosenIndex}` : undefined
                    }
                    placeholder="What would you like to do?"
                    value={value}
                    readOnly={pending}
                    onFocus={() => setCommandFocused(true)}
                    onBlur={() => setCommandFocused(false)}
                    onSelect={(event) =>
                        setCaretAtEnd(
                            event.currentTarget.selectionStart === value.length &&
                                event.currentTarget.selectionEnd === value.length
                        )
                    }
                    onChange={(event) => {
                        setCaretAtEnd(event.target.selectionStart === event.target.value.length);
                        setValue(event.target.value);
                        setEditor(editorForInput(event.target.value));
                        setGuided(false);
                        if (!event.target.value.trim()) {
                            setStaleTarget(false);
                        }
                        setMessage(undefined);
                        setOpen(true);
                        setActive(-1);
                    }}
                    onKeyDown={(event) => {
                        if (event.nativeEvent.isComposing) {
                            if (event.key === 'Enter') {
                                event.preventDefault();
                            }

                            return;
                        }
                        if (
                            !pending &&
                            completing &&
                            ((event.key === 'Tab' && !event.shiftKey) ||
                                (event.key === 'Enter' && active >= 0))
                        ) {
                            event.preventDefault();
                            const item = matches[chosenIndex];
                            if (event.key === 'Enter' && !isCompletion(item)) {
                                choose(item);
                            } else {
                                // Tab on a highlighted command inserts the first suggestion.
                                acceptCompletion(isCompletion(item) ? item : completions[0]);
                            }

                            return;
                        }
                        if (
                            pending ||
                            (editor && !completing) ||
                            !['ArrowDown', 'ArrowUp'].includes(event.key)
                        ) {
                            return;
                        }

                        event.preventDefault();
                        const options = listShown ? matches : resolve();
                        const current = listShown ? chosenIndex : -1;
                        const next =
                            event.key === 'ArrowDown'
                                ? Math.min(current + 1, options.length - 1)
                                : Math.max(current < 0 ? options.length - 1 : current - 1, 0);
                        setOpen(true);
                        setActive(next);
                    }}
                />
                {onClose && (
                    <button
                        type="button"
                        disabled={pending}
                        onClick={onClose}
                        aria-label="Close Command Line"
                    >
                        <Icon icon={{ component: X, size: 18 }} />
                    </button>
                )}
            </header>
            {displayContext && <div className={styles.context}>{displayContext}</div>}
            <div className={styles.content} aria-busy={waiting}>
                {/* Not a live region: it would be announced on every keystroke; aria-busy covers it. */}
                {waiting && <small>Searching commands…</small>}
                {editor && !completing && (
                    <fieldset>
                        <legend>
                            <button
                                type="button"
                                disabled={pending}
                                onClick={back}
                                aria-label="Back to commands"
                            >
                                <Icon icon={{ component: ArrowLeft, size: 16 }} />
                            </button>
                            {editor.title}
                        </legend>
                        <div className={styles.fields}>
                            {Object.entries(editor.values).map(([key, fieldValue]) =>
                                guided && key === 'variable' ? (
                                    <VariablePicker
                                        key={editor.values.property}
                                        value={fieldValue}
                                        disabled={pending}
                                        variables={variables.filter((variable) =>
                                            canSuggestBinding(
                                                variable,
                                                bindingProperties.find(
                                                    (property) =>
                                                        property.key === editor.values.property
                                                )
                                            )
                                        )}
                                        onChange={(value) => changeParameter(key, value)}
                                    />
                                ) : (
                                    <label key={key}>
                                        {editor.creation && ['x', 'y'].includes(key)
                                            ? key.toUpperCase()
                                            : parameterLabel(key)}
                                        <span aria-hidden="true">
                                            {[
                                                'width',
                                                'height',
                                                'radius',
                                                'x',
                                                'y',
                                                'gap',
                                                'padding',
                                                'fontSize'
                                            ].includes(key)
                                                ? ' · px'
                                                : ''}
                                        </span>
                                        {guided && key === 'property' ? (
                                            <select
                                                value={fieldValue}
                                                disabled={pending}
                                                onChange={(event) =>
                                                    changeParameter(key, event.target.value)
                                                }
                                            >
                                                <option value="">Choose {key}</option>
                                                {bindingProperties.map((property) => (
                                                    <option key={property.key} value={property.key}>
                                                        {property.label}
                                                    </option>
                                                ))}
                                            </select>
                                        ) : (
                                            <input
                                                value={fieldValue}
                                                disabled={pending}
                                                placeholder={
                                                    editor.creation ? undefined : 'Unchanged'
                                                }
                                                onChange={(event) =>
                                                    changeParameter(key, event.target.value)
                                                }
                                            />
                                        )}
                                    </label>
                                )
                            )}
                        </div>
                        <small>
                            {editor.creation
                                ? placement
                                : editor.prefix === 'bind'
                                  ? 'Choose a property and a compatible variable. Its modes are inherited automatically.'
                                  : editor.prefix === 'unbind'
                                    ? 'The stored base value stays; this property stops following its variable.'
                                    : 'Only entered values change. Blank fields and their bindings stay unchanged.'}
                        </small>
                    </fieldset>
                )}
                {lastCommand && (
                    <small id={repeatHintId}>
                        Repeat runs <code>{lastCommand.description}</code>
                        {repeatReason ? ` · ${repeatReason}` : '.'}
                    </small>
                )}
                {listShown && shownRecent.length > 0 && (
                    <>
                        <div className={styles.heading}>
                            <span>Recent commands</span>
                            <button
                                type="button"
                                disabled={pending}
                                onClick={() => {
                                    clearRecentCommands(historyKey);
                                    setRecent([]);
                                    setActive(-1);
                                }}
                            >
                                Clear recent commands
                            </button>
                        </div>
                        <ul id={recentListId} role="listbox" aria-label="Recent commands">
                            {shownRecent.map((item, index) => option(item, index))}
                        </ul>
                    </>
                )}
                {listShown && actionMatches.length > 0 && (
                    <>
                        <div className={styles.heading}>
                            <span>
                                {completing
                                    ? completingBareQuery
                                        ? 'Properties and actions · Tab inserts a property'
                                        : 'Suggestions · Tab to insert'
                                    : query
                                      ? (actionMatches[0].group ?? 'Commands')
                                      : 'Suggested actions'}
                            </span>
                        </div>
                        <ul
                            id={listId}
                            role="listbox"
                            aria-label={
                                completingBareQuery
                                    ? 'Parameter suggestions and commands'
                                    : completing
                                      ? 'Parameter suggestions'
                                      : 'Commands'
                            }
                        >
                            {actionMatches.map((item, index) => (
                                <React.Fragment key={item.id}>
                                    {index > 0 && item.group !== actionMatches[index - 1].group && (
                                        <li role="presentation" className={styles.group}>
                                            {item.group ?? 'Commands'}
                                        </li>
                                    )}
                                    {option(item, shownRecent.length + index)}
                                </React.Fragment>
                            ))}
                        </ul>
                    </>
                )}
                {!editor &&
                    open &&
                    query &&
                    !matches.length &&
                    !waiting &&
                    !SELECTION_PATTERN.test(value.trim()) &&
                    !creating && (
                        <small>
                            No matching action.{' '}
                            {onAskAi
                                ? 'Try a command name, or explicitly ask AI.'
                                : 'Try a command name or an edit such as w=240.'}
                        </small>
                    )}
                {!completing && renderEditPreview?.(value)}
                {creating && <small>{PROPERTY_ALIAS_HELP}</small>}
                {!creating &&
                    !guided &&
                    (selectionHelp || SELECTION_PATTERN.test(value.trim())) && (
                        <small>{selectionHelp ?? SELECTION_HELP}</small>
                    )}
            </div>
            {(staleTarget || message) && (
                <div role="status" aria-label="Command result" className={styles.message}>
                    {staleTarget ? STALE_TARGET : message}
                </div>
            )}
            <footer className={styles.footer}>
                <small>
                    <kbd>↑</kbd> <kbd>↓</kbd> choose · <kbd>esc</kbd> {editor ? 'back' : 'close'}
                </small>
                <div>
                    {lastCommand && (
                        <button
                            type="button"
                            disabled={pending}
                            // Focusable while unavailable, so a press can say why.
                            aria-disabled={Boolean(repeatReason)}
                            aria-describedby={repeatHintId}
                            onClick={() => {
                                if (repeatReason) {
                                    setMessage(repeatReason);

                                    return;
                                }
                                setStaleTarget(false);
                                setValue(recent[0]);
                                setEditor(editorForInput(recent[0]));
                                execute(recent[0]);
                            }}
                        >
                            <Icon icon={{ component: Repeat2, size: 16 }} />
                            Repeat last command
                        </button>
                    )}
                    {onAskAi && (
                        <button
                            type="button"
                            disabled={pending || !value.trim()}
                            onClick={async () => {
                                setPending(true);
                                try {
                                    const problem = await onAskAi(value);
                                    setMessage(problem);
                                    if (!problem) {
                                        setValue('');
                                        setEditor(undefined);
                                        onClose?.();
                                    }
                                } catch {
                                    setMessage('Could not open AI chat. Try again.');
                                } finally {
                                    setPending(false);
                                }
                            }}
                        >
                            <Icon icon={{ component: Sparkles, size: 16 }} />
                            Ask AI
                        </button>
                    )}
                    <button
                        className={styles.primary}
                        type="submit"
                        disabled={pending || (!value.trim() && !choosing)}
                    >
                        {choosing || waiting
                            ? 'Choose action'
                            : editor?.creation
                              ? editor.title
                              : editor
                                ? 'Apply changes'
                                : (commandName ?? 'Run command')}{' '}
                        <span aria-hidden="true">↵</span>
                    </button>
                </div>
            </footer>
        </form>
    );
};
