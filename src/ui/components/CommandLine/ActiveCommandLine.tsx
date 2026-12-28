import React, { FC, type RefObject, useMemo } from 'react';
import {
    RectangleHorizontal,
    Circle,
    Type,
    Scaling,
    Radius,
    AppWindow,
    Braces,
    Database,
    FolderOpen,
    MonitorPlay,
    Share,
    TextCursorInput,
    UserRound,
    Users,
    Workflow,
    Move,
    Palette,
    Link,
    Unlink,
    BetweenHorizontalStart
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import {
    useActions,
    useAppState,
    useCommands,
    useCommandsEnabled,
    useEffects
} from 'src/app/hooks';
import { takesEditorInput } from 'src/events/input';
import { aiOffered } from 'src/app/aiAccess';
import { viewLayoutRoot } from 'src/app/screenLayouts';
import { screenViewName } from 'src/app/screenViews';
import { isFrameLocked, isFrameVisible } from 'src/app/frameState';
import { getTools } from 'src/app/actions/startup';
import { screenToWorld } from 'src/app/camera';
import { SHAPE_PROPERTIES, canEdit as canEditProperty } from 'src/app/properties';
import { SHAPE_BINDING_KEYS } from './bindings';
import { FRAME_NUMBER_KEYS, acceptsFrameNumber, frameNumber } from 'src/app/frameVariables';
import type { FrameNumberKey } from 'src/app/frameVariables';
import { accepts, canBind } from 'src/app/variables';
import { resolveVariable, variableProblems } from 'src/app/variableResolver';
import type { Document, Frame, Shape } from 'src/app/types';
import { EDIT_ACTIONS, parameterLabel } from './parameters';
import { LiveEditPreview } from './LiveEditPreview';
import { variableValues } from './variableValues';
import { CommandLine } from './CommandLine';
import type { Suggestion } from './search';
import { pageOrder } from 'src/app/screens';
import {
    SELECTION_HELP,
    SELECTION_PATTERN,
    SHARED_ARTWORK_HELP,
    selectionOperations
} from './selection';
import { FRAME_SELECTION_HELP, VIEW_SELECTION_HELP } from './frameSelection';
import { creationTarget } from './creationTarget';
import { CREATIONS, CREATION_PATTERN, creationOperation } from './creation';

const GUIDED_ICONS: Record<string, LucideIcon> = {
    'create rectangle': RectangleHorizontal,
    'create circle': Circle,
    'create text': Type,
    'edit size': Scaling,
    'edit radius': Radius,
    'edit position': Move,
    'edit stack': BetweenHorizontalStart,
    'edit colors': Palette,
    'edit text': Type,
    'edit name': TextCursorInput,
    'bind variable': Link,
    'unbind variable': Unlink
};

/** The app's other pages. */
const PLACES: { path: string; name: string; also: string; icon: LucideIcon; account?: boolean }[] =
    [
        { path: '/documents', name: 'Documents', also: 'home', icon: FolderOpen },
        { path: '/flow', name: 'Flow', also: 'links map', icon: Workflow },
        { path: '/prototype', name: 'Prototype', also: 'play preview', icon: MonitorPlay },
        {
            path: '/prototype?share',
            name: 'Share prototype',
            also: 'share link publish',
            icon: Share
        },
        { path: '/variables', name: 'Variables', also: 'tokens colors modes', icon: Braces },
        { path: '/data', name: 'Data', also: 'records table', icon: Database },
        { path: '/sharing', name: 'Members', also: 'invite team', icon: Users, account: true },
        {
            path: '/account',
            name: 'Account settings',
            also: 'profile password',
            icon: UserRound,
            account: true
        }
    ];

/** Itself, tools, and pages listed as places. */
const HIDDEN = ['rectangle', 'text', 'open-command-line', 'open-flow', 'open-prototype'];

/** Other words people try for a command. */
const ALSO: Record<string, string> = {
    clone: 'duplicate copy',
    delete: 'remove',
    'edit colors': 'fill stroke',
    'edit name': 'rename name title',
    'zoom-fit': 'show all',
    'export-svg': 'download',
    'document-history': 'versions'
};

const ActiveCommandLine: FC<{ typed: RefObject<string> }> = ({ typed }) => {
    const actions = useActions();
    const effects = useEffects();
    const commands = useCommands();
    const enabled = useCommandsEnabled(commands);
    const state = useAppState((state) => state);

    const canEdit = takesEditorInput(state) && !state.currentDocument.locked;
    const canCreate = canEdit && !state.currentDocument.editingComponentId;
    const submit = (input: string) => {
        try {
            const tool = getTools().find(
                (tool) => `${tool.name} tool`.toLowerCase() === input.trim().toLowerCase()
            );

            if (tool) {
                if (!canCreate) {
                    return 'Tools are unavailable right now.';
                }

                actions.tools.activateTool(tool.id);

                return undefined;
            }

            if (SELECTION_PATTERN.test(input.trim())) {
                if (!canEdit) {
                    return 'Selection editing is unavailable right now.';
                }

                const operations = selectionOperations(input, state);
                const result = actions.applyOperations({
                    documentId: state.currentDocumentId,
                    by: { kind: 'person' },
                    operations
                });

                return result.applied ? undefined : result.problem;
            }

            if (!CREATION_PATTERN.test(input.trim())) {
                return actions.submitCommandLine(input);
            }

            const size = effects.viewSize();
            const center = screenToWorld(
                { x: size.width / 2, y: size.height / 2 },
                state.currentDocument.camera
            );
            if (!center) {
                return 'Canvas position is unavailable.';
            }

            if (!canCreate) {
                return 'Creation is unavailable. Return to an editable canvas and finish the current gesture.';
            }

            const target = creationTarget(state, center);
            const operation = creationOperation(input, target.center, target);

            if (!operation) {
                return actions.submitCommandLine(input);
            }

            const result = actions.applyOperations({
                documentId: state.currentDocumentId,
                by: { kind: 'person' },
                operations: [operation]
            });

            return result.applied ? undefined : result.problem;
        } catch (error) {
            return error instanceof Error ? error.message : 'Could not run this command.';
        }
    };
    const askAi = async (input: string) => {
        const documentId = state.currentDocumentId;
        const { chatFor } = await import('src/ai/chat');

        if (documentId !== state.currentDocumentId) {
            return 'The document changed. Try again in the current document.';
        }
        if (!aiOffered(state) || !takesEditorInput(state) || state.currentDocument.locked) {
            return 'AI chat is unavailable right now.';
        }

        const chat = chatFor(state.currentDocumentId);
        const snapshot = chat.getSnapshot();
        const last = snapshot.turns.at(-1);

        if (snapshot.draft || last?.status === 'proposing' || last?.status === 'proposed') {
            actions.requestAiEdit();

            return 'Your AI chat already has a draft or proposal. Finish it first; your command is kept here.';
        }

        actions.requestAiEdit();

        if (state.aiEditDocumentId !== state.currentDocumentId) {
            return 'AI chat is unavailable right now.';
        }

        chat.setDraft(input);

        return undefined;
    };

    const document = state.currentDocument;
    const frame = document.frames[document.selectedFrameId ?? ''];
    const selection = frame
        ? screenViewName(document, frame)
        : document.selectedShapesIds.length > 0 &&
          `${document.selectedShapesIds.length} selected${document.selectedShapesIds.length === 1 ? ` · ${document.shapes[document.selectedShapesIds[0]].name}` : ''}`;
    const editable =
        frame && isFrameVisible(document, frame.id) && !isFrameLocked(document, frame.id);
    const placement = !frame
        ? undefined
        : frame.kind === 'view'
          ? "Center of the page, kept inside it. Optional x/y are relative to the page's top-left; stack layout controls placement where applicable. Edits update the design this size shows."
          : 'Frame center. Optional x/y are relative to its top-left; stack layout controls placement where applicable.';

    const layout = frame?.kind === 'view' ? viewLayoutRoot(document, frame) : frame;
    const targetKey = [
        document.id,
        frame?.id,
        layout?.id,
        state.events.pointer.screenView?.viewId,
        ...document.selectedShapesIds
    ].join(':');

    const selectedShapes = document.selectedShapesIds.map((id) => document.shapes[id]);
    const bindingProperties = frame
        ? FRAME_NUMBER_KEYS.filter((key) => {
              const target = ['gap', 'padding'].includes(key) ? layout : frame;

              const value = target ? frameNumber(target, key) : undefined;

              return target && value !== undefined && acceptsFrameNumber(target, key, value);
          }).map((key) => ({ key, label: parameterLabel(key), kind: 'number' }))
        : SHAPE_PROPERTIES.filter(
              (property) =>
                  SHAPE_BINDING_KEYS.includes(property.key) &&
                  selectedShapes.length > 0 &&
                  selectedShapes.every(
                      (shape) =>
                          property.read(shape, document) !== undefined &&
                          canEditProperty(property, shape, document)
                  )
          ).map(({ key, label, kind }) => ({ key, label, kind }));
    const boundProperties = bindingProperties.map((property) => ({
        ...property,
        bound: frame
            ? Boolean(
                  (['gap', 'padding'].includes(property.key) ? layout : frame)?.bindings?.[
                      property.key
                  ]
              )
            : selectedShapes.some((shape) => Boolean(shape.bindings?.[property.key]))
    }));
    const propertyKeys = bindingProperties.map(({ key }) => key).join(' ');
    const variables = useMemo(
        () => bindableVariables(document, frame, layout, selectedShapes, propertyKeys.split(' ')),
        // Selected shapes come from these document fields.
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [
            document.variables,
            document.shapes,
            document.selectedShapesIds,
            frame,
            layout,
            propertyKeys
        ]
    );
    const colorProperties = SHAPE_PROPERTIES.filter(({ key }) => ['fill', 'stroke'].includes(key));
    // Text color lives in Edit text, so offer colors only where fill or stroke applies.
    const colorable = selectedShapes.every((shape) =>
        colorProperties.some(
            (property) =>
                shape &&
                property.read(shape, document) !== undefined &&
                canEditProperty(property, shape, document)
        )
    );
    const edits = EDIT_ACTIONS.filter((item) =>
        frame
            ? !['edit radius', 'edit colors', 'edit text'].includes(item.id)
            : item.id !== 'edit stack'
    ).map((item) => ({
        ...item,
        icon: { component: GUIDED_ICONS[item.id], size: 18 },
        enabled:
            canEdit &&
            Boolean(frame || document.selectedShapesIds.length) &&
            (item.id !== 'edit stack' || Boolean(layout?.stack)) &&
            (item.id !== 'edit name' ||
                Boolean(frame) ||
                document.selectedShapesIds.length === 1) &&
            (item.id !== 'edit text' || selectedShapes.every((shape) => shape.type === 'text')) &&
            (item.id !== 'edit colors' || colorable) &&
            (!['bind variable', 'unbind variable'].includes(item.id) ||
                bindingProperties.length > 0),
        unavailable:
            item.id === 'edit name' && document.selectedShapesIds.length > 1
                ? 'Select one item to rename.'
                : item.id === 'edit stack' && frame && !layout?.stack
                  ? frame.kind === 'view'
                      ? 'Its design has no stack. Choose Row or Column in the Inspector first.'
                      : 'This frame has no stack. Choose Row or Column in the Inspector first.'
                  : item.id === 'edit colors' && !frame && selectedShapes.length && !colorable
                    ? 'Some selected shapes have no fill or stroke.'
                    : undefined,
        description:
            item.id === 'edit stack' && frame?.kind === 'view'
                ? 'Edit the shown design; resize the page separately'
                : item.description
    }));

    const pages: Suggestion[] = pageOrder(document).map((id) => ({
        id: `page ${id}`,
        name: document.frames[id].name,
        description: '',
        icon: { component: AppWindow, size: 18 },
        enabled: true,
        group: 'Go to page',
        also: 'page',
        go: () => actions.showFrame(id)
    }));
    const signedIn = state.account.kind === 'signedIn';
    const places: Suggestion[] = PLACES.filter((place) => !place.account || signedIn).map(
        ({ path, name, also, icon }) => ({
            id: `place ${path}`,
            name,
            description: '',
            icon: { component: icon, size: 18 },
            enabled: true,
            group: 'Go to',
            also,
            go: () => effects.navigate(path)
        })
    );

    return (
        <CommandLine
            typed={typed}
            historyKey={document.id}
            renderEditPreview={(input) => <LiveEditPreview input={input} />}
            literalProperties={
                frame
                    ? ['width', 'height', ...(layout?.stack ? ['gap', 'padding'] : [])]
                    : bindingProperties.map(({ key }) => key)
            }
            bindingProperties={boundProperties}
            variables={variableValues(state, variables)}
            onSubmit={submit}
            onClose={() => actions.ui.toggleControlVisibility('commandLine')}
            context={
                selection
                    ? `${selection}${frame && !editable ? ' · Selection is locked or hidden' : ''}`
                    : undefined
            }
            placement={placement}
            targetKey={targetKey}
            stackContext={
                frame?.kind === 'view' && layout
                    ? `${layout.name} · Shared stack · affects every size showing this design`
                    : undefined
            }
            selectionHelp={
                frame
                    ? frame.kind === 'view'
                        ? VIEW_SELECTION_HELP
                        : FRAME_SELECTION_HELP
                    : document.selectedShapesIds.length > 0
                      ? state.events.pointer.screenView
                          ? `${SELECTION_HELP} ${SHARED_ARTWORK_HELP}`
                          : SELECTION_HELP
                      : undefined
            }
            suggestions={[
                ...edits,
                ...CREATIONS.map((command) => ({
                    ...command,
                    icon: { component: GUIDED_ICONS[command.id], size: 18 },
                    enabled: canCreate
                })),
                ...getTools().map((tool) => ({
                    id: `${tool.name} tool`,
                    name: `${tool.name} tool`,
                    description: '',
                    icon: tool.icon,
                    shortcut: tool.shortcut,
                    enabled: canCreate
                })),
                ...commands
                    .filter((command) => !command.keysOnly && !HIDDEN.includes(command.id))
                    .map((command) => ({
                        id: command.id,
                        name: command.name,
                        icon: command.icon,
                        shortcut: command.shortcut,
                        description: command.description ?? '',
                        enabled: enabled[commands.indexOf(command)]
                    })),
                ...pages,
                ...places
            ].map((item) => ({
                ...item,
                also: ALSO[item.id] ?? ('also' in item ? item.also : undefined)
            }))}
            onAskAi={aiOffered(state) && canEdit ? askAi : undefined}
        />
    );
};

/** Variables with the selection properties each can follow, as Bind would accept them. */
function bindableVariables(
    document: Document,
    frame: Frame | undefined,
    layout: Frame | undefined,
    shapes: Shape[],
    keys: string[]
) {
    return Object.values(document.variables).map((variable) => {
        const { id, name, type } = variable;
        if (variableProblems(variable, document.variables).length) {
            return { id, name, type, bindsTo: [] };
        }
        const value = resolveVariable(variable, document.variables);
        const bindsTo = keys.filter((key) => {
            if (frame) {
                const target = ['gap', 'padding'].includes(key) ? layout : frame;

                return (
                    type === 'number' &&
                    typeof value === 'number' &&
                    Boolean(target) &&
                    acceptsFrameNumber(target!, key as FrameNumberKey, value)
                );
            }
            const property = SHAPE_PROPERTIES.find((item) => item.key === key);

            return (
                Boolean(property) &&
                shapes.every(
                    (shape) =>
                        canBind(property!, shape, document, variable) && accepts(property!, value)
                )
            );
        });

        return { id, name, type, bindsTo };
    });
}

export default ActiveCommandLine;
