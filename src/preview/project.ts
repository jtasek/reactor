import { variantActionCheck, prototypeTargetCheck } from 'src/app/interactiveVariants';
import { DEFAULT_BORDER_WIDTH, borderDash } from 'src/app/border';
import { projectGeometry } from 'src/app/contextualGeometry';
import { projectDataList, TOO_MANY_RECORDS } from './dataLists';
import { effectiveActivation } from 'src/app/screenInteractions';
import { screenOwners } from '../app/screenViews';
import {
    screenLayoutDocument,
    screenLayoutMembers,
    screenLayoutRoot,
    MISSING_SCREEN_LAYOUT,
    selectScreenLayout,
    screenLayouts,
    screenLayoutProblems
} from '../app/screenLayouts';
import type {
    Component,
    Document,
    InstanceShape,
    Shape,
    VariableContext,
    Size
} from '../app/types';
import {
    booleanVisibility,
    conditionDecidesVisibility,
    recordFieldActionProblem,
    renameConditionStates,
    stateActionProblem,
    stateProperty,
    stateType,
    visibilityProblems
} from '../app/prototypeState';
import { layoutDocument } from '../app/frameLayout';
import { frameVisibility } from '../app/frameState';
import { projectContextualLayout } from '../app/contextualLayout';
import { orderedScreens, screenFrames } from '../app/screens';
import { shownShapesIds } from '../app/membership';
import {
    instanceComponent,
    instanceSource,
    instanceBox,
    instanceTransform
} from '../app/componentSource';
import { applyInstanceOverrides } from '../app/componentProps';
import { effectiveRoleSettings, resolveComponentRole } from '../app/componentRoles';
import { themeColors } from '../app/themeColors';
import { instanceModes, resolveModes } from '../app/inheritedModes';
import {
    assertNever,
    boxCenter,
    clampCornerRadius,
    effectiveShapeOpacity,
    getShapeBounds,
    imagePreserveAspectRatio,
    stringifyPath,
    textAnchor,
    DEFAULT_TEXT_FONT_SIZE
} from '../app/utils';
import { arrowHeadPoints } from '../app/lineGeometry';
import { pathData } from '../app/pathGeometry';
import {
    MAX_PREVIEW_NODES,
    type PreviewDrawing,
    type PreviewNode,
    type PreviewRecordFieldChange,
    type PreviewStateChange
} from '../shared/previewProtocol';

export interface PreviewInspection {
    /** Undefined follows launch choice; null selects Auto; a screen ID selects Default. */
    layouts?: Record<string, string | null>;
}

export interface PreviewSession {
    modes: VariableContext;
    screenId?: string;
    viewport?: Size;
    layoutId?: string;
    layoutMode?: 'auto';
    /** Full Prototype sessions carry their viewport and modes across navigation. */
    scope?: 'all-screens';
}

export interface PreviewDiagnostic {
    kind: 'shape' | 'frame';
    id: string;
    name?: string;
    message: string;
}

/** A read-only projection. Source component records and bindings never cross the sandbox boundary.
 * Problems that leave the prototype usable, such as a link to a deleted screen, go to `warnings`. */
export function projectPreview(
    authoredDocument: Document,
    context: VariableContext,
    warnings: string[] = [],
    session?: PreviewSession | null,
    inspection: PreviewInspection = {},
    diagnostics: PreviewDiagnostic[] = []
): PreviewDrawing {
    const screens = screenFrames(authoredDocument);
    const viewportWidth = session?.viewport?.width;
    const address = {
        simulation: context,
        session: session?.modes,
        sessionScreenId: session?.scope === 'all-screens' ? undefined : session?.screenId
    };
    // Without a viewport, bindings and Hug/Fill still define each screen's size.
    const intrinsic =
        viewportWidth === undefined &&
        screens.some((screen) => screen.bindings?.width || screen.bindings?.height || screen.sizing)
            ? layoutDocument(authoredDocument, projectContextualLayout(authoredDocument, address))
            : authoredDocument;
    const choices = new Map(
        screens.map((screen) => {
            const explicit = inspection.layouts?.[screen.id];
            const initial =
                screen.id === session?.screenId && (session.viewport || session.layoutId)
                    ? (session.layoutId ?? (session.layoutMode === 'auto' ? null : screen.id))
                    : null;
            const choice = explicit === undefined ? initial : explicit;
            const size = {
                ...intrinsic.frames[screen.id].size,
                ...(session?.scope === 'all-screens' || screen.id === session?.screenId
                    ? session?.viewport
                    : {}),
                width: viewportWidth ?? intrinsic.frames[screen.id].size.width
            };
            const layoutId = selectScreenLayout(authoredDocument, screen.id, {
                layoutId: choice ?? undefined,
                layoutMode: choice === null ? 'auto' : undefined,
                size
            });
            const layoutProblems = screenLayoutProblems(authoredDocument, screen.id);
            warnings.push(...layoutProblems);
            diagnostics.push(
                ...layoutProblems.map((message) => ({
                    kind: 'frame' as const,
                    id: screen.id,
                    message
                }))
            );
            // A rule's missing target is already among the rule problems.
            if (choice && screenLayoutRoot(authoredDocument, screen.id, choice)?.id !== choice) {
                warnings.push(MISSING_SCREEN_LAYOUT);
            }

            return [screen.id, { choice, layoutId, size }] as const;
        })
    );
    const sourceDocument = screens.reduce((document, screen) => {
        const selected = choices.get(screen.id)!;

        // Only the launch view supplies a height. Width inspection must not clear other
        // screens' height constraints or height bindings on their layout roots.
        const size =
            viewportWidth === undefined
                ? selected.size
                : {
                      width: viewportWidth,
                      ...((session?.scope === 'all-screens' || screen.id === session?.screenId) &&
                      session?.viewport
                          ? { height: session.viewport.height }
                          : {})
                  };
        const resized = screenLayoutDocument(document, screen.id, selected.layoutId, size);
        if (viewportWidth !== undefined) {
            return resized;
        }

        // Fit the alternate tree, but retain the canonical screen's bindings and diagnostics.
        return {
            ...resized,
            frames: { ...resized.frames, [screen.id]: document.frames[screen.id] }
        };
    }, authoredDocument);
    const members = new Map(
        screens.map((frame) => [
            frame.id,
            screenLayoutMembers(sourceDocument, frame.id, choices.get(frame.id)?.layoutId)
        ])
    );
    const inactiveFrames = new Set(
        [...screenOwners(sourceDocument.frames)].flatMap(([id, owner]) =>
            owner && members.has(owner) && !members.get(owner)!.has(id) ? [id] : []
        )
    );
    const activeProblems = (problems: Record<string, string>): PreviewDiagnostic[] =>
        Object.entries(problems)
            .filter(
                ([id]) =>
                    !inactiveFrames.has(id) &&
                    !inactiveFrames.has(sourceDocument.shapes[id]?.parentFrameId ?? '')
            )
            .map(([id, message]) => ({
                kind: sourceDocument.frames[id] ? 'frame' : 'shape',
                id,
                message
            }));

    const layout = projectContextualLayout(sourceDocument, address);
    const problems = activeProblems(layout.problems);
    const modeProblems = activeProblems(layout.modeProblems ?? {});
    warnings.push(...modeProblems.map(({ message }) => message));
    diagnostics.push(...problems, ...modeProblems);
    if (problems.length) {
        throw new Error(problems.map(({ message }) => message).join(' '));
    }
    const document = layoutDocument(sourceDocument, layout);
    const roots = orderedScreens(document).sort(
        (a, b) => Number(b.id === session?.screenId) - Number(a.id === session?.screenId)
    );
    const screenIds = new Set(roots.map((frame) => frame.id));
    const visibleFrame = frameVisibility(document);
    const shown = shownShapesIds(document, null, undefined, null);
    const root = (screenId: string) =>
        screenLayoutRoot(document, screenId, choices.get(screenId)?.layoutId)!;
    const activeInstances = new Set(
        document.shapesIds.filter(
            (id) =>
                shown.has(id) &&
                [...members.values()].some((ids) =>
                    ids.has(document.shapes[id].parentFrameId ?? '')
                )
        )
    );
    const { draw, identities } = createArtworkProjector(
        document,
        warnings,
        diagnostics,
        screenIds,
        true,
        activeInstances
    );

    const drawing: PreviewDrawing = {
        documentId: document.id,
        states: Object.fromEntries(
            Object.values(document.prototypeBooleans).map((value) => [
                `state:${value.id}`,
                value.initial
            ])
        ),
        screens: roots.map((frame) => ({
            id: frame.id,
            name: frame.name,
            x: root(frame.id).position.x,
            y: root(frame.id).position.y,
            ...frame.size,
            layouts: [
                { id: frame.id, name: 'Main design' },
                ...screenLayouts(document, frame.id)
            ].map(({ id, name }) => ({ id, name })),
            layoutChoice: choices.get(frame.id)!.choice,
            nodes: [
                ...[...members.get(frame.id)!].flatMap((memberId): PreviewNode[] => {
                    const member = document.frames[memberId];
                    if (
                        !member ||
                        !visibleFrame(memberId) ||
                        (member.fill === undefined && member.stroke === undefined)
                    ) {
                        return [];
                    }
                    const radius = member.cornerRadius
                        ? clampCornerRadius(member.size, member.cornerRadius)
                        : 0;

                    return [
                        {
                            key: `${frame.id}/frame:${member.id}`,
                            tag: 'rect',
                            attrs: {
                                x: member.position.x,
                                y: member.position.y,
                                width: member.size.width,
                                height: member.size.height,
                                ...(radius > 0 ? { rx: radius } : {}),
                                fill: member.fill ?? 'none',
                                ...(member.stroke
                                    ? {
                                          stroke: member.stroke,
                                          'stroke-width': member.borderWidth ?? 1
                                      }
                                    : {})
                            }
                        }
                    ];
                }),
                ...document.shapesIds
                    .filter(
                        (id) =>
                            shown.has(id) &&
                            members.get(frame.id)!.has(document.shapes[id].parentFrameId ?? '')
                    )
                    .map((id) => {
                        const shape = document.shapes[id];
                        const resolved = resolveModes(document, {
                            simulation: context,
                            screenId: frame.id,
                            frameId: shape.parentFrameId,
                            // The launch snapshot belongs to its own Screen; others keep their choices.
                            session:
                                session?.scope === 'all-screens' || frame.id === session?.screenId
                                    ? session?.modes
                                    : undefined
                        });
                        warnings.push(...resolved.problems);

                        return draw(
                            themeColors(shape, document, resolved.modes),
                            frame.id,
                            new Set(),
                            resolved.modes,
                            frame.id
                        );
                    })
            ]
        }))
    };
    const duplicateInputKeys = new Set<string>();
    for (const nodes of identities.values()) {
        if (nodes.length < 2) {
            continue;
        }
        warnings.push(
            'Duplicate input identity in a page design. Give each input a unique identity; these inputs reset when the design changes.'
        );
        for (const node of nodes) {
            if (node.control?.stateKey) {
                duplicateInputKeys.add(node.control.stateKey);
            }
            delete node.control!.stateKey;
        }
    }

    const clearDuplicateInputs = (node: PreviewNode) => {
        if (node.control?.stateKey && duplicateInputKeys.has(node.control.stateKey)) {
            delete node.control.stateKey;
        }
        node.children?.forEach(clearDuplicateInputs);
        Object.values(node.variants ?? {}).forEach(clearDuplicateInputs);
        Object.values(node.records ?? {}).forEach(clearDuplicateInputs);
    };
    drawing.screens.forEach((screen) => screen.nodes.forEach(clearDuplicateInputs));
    fitRecordAlternatives(drawing, warnings);
    warnUnshownRecords(drawing, document, warnings);

    return drawing;
}

const subtreeSize = (node: PreviewNode): number =>
    1 +
    [
        ...(node.children ?? []),
        ...Object.values(node.variants ?? {}),
        ...Object.values(node.records ?? {})
    ].reduce((total, child) => total + subtreeSize(child), 0);

/** A control outside a list changes the record its page shows, so a page that shows none can't. */
function warnUnshownRecords(drawing: PreviewDrawing, document: Document, warnings: string[]) {
    for (const screen of drawing.screens) {
        const shown = new Set<string>();
        const changed = new Set<string>();
        const collect = (node: PreviewNode) => {
            if (node.recordEntity) {
                shown.add(node.recordEntity);
            }
            const change = node.control?.changeRecordField;
            if (change && !change.recordId) {
                changed.add(change.entityId);
            }
            node.children?.forEach(collect);
            Object.values(node.variants ?? {}).forEach(collect);
            Object.values(node.records ?? {}).forEach(collect);
        };
        screen.nodes.forEach(collect);
        for (const id of changed) {
            if (!shown.has(id)) {
                warnings.push(
                    `${screen.name}: a control changes a ${document.dataEntities[id].name} record, but this page shows none. Bind something on it to the selected record.`
                );
            }
        }
    }
}

/** Selected record alternatives fill whatever the node limit leaves, earliest records first
 * across all bindings; the rest show the component values instead of stopping Preview. */
function fitRecordAlternatives(drawing: PreviewDrawing, warnings: string[]) {
    const nodes = drawing.screens.flatMap((screen) => screen.nodes);
    let total = nodes.reduce((sum, node) => sum + subtreeSize(node), 0);
    if (total <= MAX_PREVIEW_NODES) {
        return;
    }
    const bindings: { node: PreviewNode; ids: string[] }[] = [];
    const collect = (node: PreviewNode) => {
        if (node.records) {
            bindings.push({ node, ids: Object.keys(node.records) });
        }
        node.children?.forEach(collect);
        Object.values(node.variants ?? {}).forEach(collect);
    };
    nodes.forEach(collect);
    while (total > MAX_PREVIEW_NODES) {
        const binding = bindings.reduce<(typeof bindings)[number] | undefined>(
            (longest, binding) =>
                binding.ids.length > (longest?.ids.length ?? 0) ? binding : longest,
            undefined
        );
        if (!binding) {
            return;
        }
        const id = binding.ids.pop()!;
        total -= subtreeSize(binding.node.records![id]);
        delete binding.node.records![id];
    }
    warnings.push(TOO_MANY_RECORDS);
}

/** Canvas artwork projection shared by Preview and SVG export. Without screen IDs it omits
 * interactive roles entirely: export must not depend on navigation or form configuration. */
export function createArtworkProjector(
    document: Document,
    warnings: string[] = [],
    diagnostics: PreviewDiagnostic[] = [],
    screenIds?: ReadonlySet<string>,
    includeVariants = true,
    activeInstances?: ReadonlySet<string>,
    /** Shared with the projectors that draw variant alternatives, so they count toward one limit. */
    nodes = { count: 0 }
) {
    const identities = new Map<string, PreviewNode[]>();
    const checkVariantAction = variantActionCheck(document);
    const checkVisibilityTarget = prototypeTargetCheck(document);
    const requestedVariants = new Map<string, Set<string>>();
    for (const shape of Object.values(document.shapes)) {
        if (
            !includeVariants ||
            shape.type !== 'instance' ||
            !activeInstances?.has(shape.id) ||
            shape.dataList
        ) {
            continue;
        }
        const component = document.components[shape.componentId];
        const action = component && effectiveActivation(component, shape);
        if (action?.type !== 'changeVariant') {
            continue;
        }
        const variants = requestedVariants.get(action.instanceId) ?? new Set<string>();
        variants.add(action.variantId);
        requestedVariants.set(action.instanceId, variants);
    }
    // Errors name the feature the person used; export has no screen set.
    const subject = screenIds ? 'Prototype' : 'SVG export';
    const verb = screenIds ? 'playing' : 'exporting';
    /** Member text shape ID → the state key its bound property shows. */
    const boundTexts = (instance: InstanceShape, drawn: Component) => {
        const shown = new Map<string, string>();
        for (const [propId, stateId] of Object.entries(instance.stateBindings ?? {})) {
            const prop = drawn.props?.find((item) => item.id === propId);
            if (!prop) {
                continue;
            }
            if (!document.prototypeBooleans[stateId]) {
                const message = `${instance.name}: ${prop.label} shows a state that no longer exists, so it shows its own text.`;
                if (!warnings.includes(message)) {
                    warnings.push(message);
                    diagnostics.push({ kind: 'shape', id: instance.id, message });
                }
                continue;
            }
            if (stateProperty(document, drawn.id, propId)) {
                shown.set(prop.shapeId, `state:${stateId}`);
            }
        }

        return shown;
    };
    const writableState = (stateId: string | undefined) => {
        const state = stateId ? document.prototypeBooleans[stateId] : undefined;

        return state && stateType(state) !== 'boolean' ? `state:${state.id}` : undefined;
    };
    const draw = (
        shape: Shape,
        path: string,
        ancestors: ReadonlySet<string>,
        inherited: VariableContext,
        screenId: string,
        recordScope?: string,
        controlKey?: string
    ): PreviewNode => {
        const context =
            shape.type === 'instance'
                ? instanceModes(document, inherited, shape, warnings)
                : inherited;
        nodes.count += 1;
        if (nodes.count > 5000) {
            throw new Error(`${subject} exceeds 5000 drawing nodes.`);
        }
        const key = `${path}/${shape.id}`;
        if (screenIds && shape.type === 'instance' && shape.dataList) {
            const reported = new Set<string>();
            // Unfinished data warns and falls back to the template; it never stops Preview.
            const report = (problem: string) => {
                const message = `${shape.name}: ${problem}`;
                if (!reported.has(message)) {
                    reported.add(message);
                    warnings.push(message);
                    diagnostics.push({ kind: 'shape', id: shape.id, message });
                }
            };
            if (!document.dataEntities[shape.dataList.entityId]) {
                report('The bound entity is unavailable, so the component values are shown.');

                return draw(
                    { ...shape, dataList: undefined },
                    path,
                    ancestors,
                    inherited,
                    screenId,
                    recordScope
                );
            }

            let alternativeNodes = 0;

            return projectDataList(
                document,
                shape,
                key,
                inherited,
                ancestors,
                (item, path, recordId) => {
                    // Selected record alternatives don't count toward the drawing limit here;
                    // fitRecordAlternatives trims them to fit afterwards. One binding's
                    // alternatives past the limit could never be sent, so drawing stops there.
                    const alternative = shape.dataList!.mode === 'record' && recordId !== '';
                    if (alternative && alternativeNodes >= MAX_PREVIEW_NODES) {
                        return undefined;
                    }
                    const before = nodes.count;
                    if (alternative) {
                        nodes.count = 0;
                    }
                    const node = draw(
                        item,
                        path,
                        ancestors,
                        inherited,
                        screenId,
                        JSON.stringify([
                            recordScope,
                            shape.dataList!.mode === 'record'
                                ? [
                                      shape.dataList!.entityId,
                                      Object.entries(shape.dataList!.fields).sort(([a], [b]) =>
                                          a.localeCompare(b)
                                      )
                                  ]
                                : key,
                            recordId
                        ])
                    );
                    if (!alternative) {
                        return node;
                    }
                    alternativeNodes += nodes.count;
                    nodes.count = before;

                    return alternativeNodes > MAX_PREVIEW_NODES ? undefined : node;
                },
                report
            );
        }
        const bounds = getShapeBounds(shape);
        const center = boxCenter(bounds);
        const attrs: PreviewNode['attrs'] = {
            opacity: effectiveShapeOpacity(document, shape) ?? 1
        };
        const paint = {
            fill: shape.fill ?? 'none',
            stroke: shape.stroke ?? 'var(--shape-stroke-color)',
            // Matches the canvas's `.shape` stroke.
            'stroke-width': shape.borderWidth ?? DEFAULT_BORDER_WIDTH,
            ...dash(shape)
        };
        const group: PreviewNode = { key, tag: 'g', attrs, children: [] };
        const primitive = (
            tag: PreviewNode['tag'],
            attrs: PreviewNode['attrs'],
            text?: string,
            part = 'art'
        ) => {
            group.children!.push({
                key: `${key}/${part}`,
                tag,
                attrs,
                ...(text === undefined ? {} : { text })
            });
        };
        if (shape.rotation) {
            attrs.transform = `rotate(${shape.rotation} ${center.x} ${center.y})`;
        }
        switch (shape.type) {
            case 'rectangle':
                primitive('rect', {
                    x: shape.position.x,
                    y: shape.position.y,
                    ...shape.size,
                    rx: Math.min(
                        shape.cornerRadius ?? 0,
                        shape.size.width / 2,
                        shape.size.height / 2
                    ),
                    ...paint
                });
                break;
            case 'ellipse': {
                const rx = shape.size.width / 2;
                const ry = shape.size.height / 2;

                primitive('ellipse', {
                    cx: shape.position.x + rx,
                    cy: shape.position.y + ry,
                    rx,
                    ry,
                    ...paint
                });
                break;
            }
            case 'line':
                primitive('line', {
                    x1: shape.start.x,
                    y1: shape.start.y,
                    x2: shape.end.x,
                    y2: shape.end.y,
                    ...paint
                });
                if (shape.arrow) {
                    primitive(
                        'polyline',
                        {
                            points: stringifyPath(arrowHeadPoints(shape.start, shape.end)),
                            ...paint,
                            fill: 'none'
                        },
                        undefined,
                        'head'
                    );
                }
                break;
            case 'path':
                primitive('path', {
                    d: pathData(shape),
                    ...(shape.position.x || shape.position.y
                        ? { transform: `translate(${shape.position.x} ${shape.position.y})` }
                        : {}),
                    ...paint
                });
                break;
            case 'text': {
                const lines = shape.textLayout?.lines ?? [shape.value];
                lines.forEach((line, index) => {
                    group.children!.push({
                        key: `${key}/line-${index}`,
                        tag: 'text',
                        attrs: {
                            x: shape.position.x,
                            y: shape.position.y + index * (shape.textLayout?.lineHeight ?? 0),
                            'font-size': shape.fontSize ?? DEFAULT_TEXT_FONT_SIZE,
                            ...(shape.fontWeight === undefined
                                ? {}
                                : { 'font-weight': shape.fontWeight }),
                            ...(shape.fontFamily === undefined
                                ? {}
                                : { 'font-family': shape.fontFamily }),
                            ...(shape.letterSpacing === undefined
                                ? {}
                                : { 'letter-spacing': shape.letterSpacing }),
                            ...(shape.textAlign && shape.textAlign !== 'left'
                                ? { 'text-anchor': textAnchor(shape.textAlign) }
                                : {}),
                            ...(shape.fill === undefined ? {} : { fill: shape.fill })
                        },
                        text: line
                    });
                });
                break;
            }
            case 'image': {
                const hash = /^asset:([a-f0-9]{64})$/.exec(shape.source)?.[1];
                if (!hash) {
                    const message = `${shape.name}: ${screenIds ? 'prototype' : 'exported'} images must be stored Reactor assets. Import this image before ${verb}.`;
                    diagnostics.push({ kind: 'shape', id: shape.id, message });
                    throw new Error(message);
                }
                group.children!.push({
                    key: `${key}/art`,
                    tag: 'image',
                    image: hash,
                    attrs: {
                        x: shape.position.x,
                        y: shape.position.y,
                        ...shape.size,
                        preserveAspectRatio: imagePreserveAspectRatio(shape.fit)
                    }
                });
                break;
            }
            case 'instance': {
                const source = instanceSource(document, shape, ancestors);
                const component = document.components[shape.componentId];
                if (!source || !component) {
                    const message = `${shape.name}: missing or cyclic component source.`;
                    diagnostics.push({ kind: 'shape', id: shape.id, message });
                    throw new Error(message);
                }
                const box = instanceBox(shape, source);
                const pivot = boxCenter(box);
                attrs.transform = `${shape.rotation ? `rotate(${shape.rotation} ${pivot.x} ${pivot.y}) ` : ''}${instanceTransform(shape, source)}`;
                const drawn = instanceComponent(document, shape) ?? component;
                const next = new Set(ancestors).add(drawn.id);
                const shownStates =
                    screenIds && !recordScope ? boundTexts(shape, drawn) : undefined;
                group.children = source.shapes.flatMap((member) => {
                    const resolved = shape.projectedSource
                        ? themeColors(member, document, context)
                        : applyInstanceOverrides(
                              themeColors(member, document, context),
                              shape,
                              drawn,
                              document,
                              context
                          );
                    if (!resolved.visible) {
                        return [];
                    }
                    const node = draw(resolved, key, next, context, screenId, recordScope);
                    const textState = resolved.type === 'text' && shownStates?.get(member.id);
                    if (textState) {
                        node.textState = textState;
                    }

                    return [node];
                });
                if (!screenIds) {
                    break;
                }
                const role = resolveComponentRole(document, component, shape);
                if (role.problems.length) {
                    const message = `${shape.name}: ${role.problems.join(' ')}`;
                    diagnostics.push({ kind: 'shape', id: shape.id, message });
                    throw new Error(message);
                }
                const settings = effectiveRoleSettings(component, shape);
                const activation = effectiveActivation(component, shape);
                const variantAction = activation?.type === 'changeVariant' ? activation : undefined;
                const variantTarget = variantAction
                    ? document.shapes[variantAction.instanceId]
                    : undefined;
                const changeVariant =
                    variantAction &&
                    variantTarget?.type === 'instance' &&
                    !recordScope &&
                    (path === screenId || controlKey !== undefined) &&
                    activeInstances?.has(variantTarget.id) &&
                    checkVariantAction(variantAction, screenId)
                        ? {
                              key: JSON.stringify([
                                  screenId,
                                  variantTarget.id,
                                  variantTarget.componentId
                              ]),
                              variantId: variantAction.variantId
                          }
                        : undefined;
                const unavailable = `${shape.name}: variant target is unavailable on this page. Choose an available instance and variant.`;
                if (variantAction && !changeVariant && !warnings.includes(unavailable)) {
                    warnings.push(unavailable);
                }
                const visibilityAction =
                    activation?.type === 'toggleVisibility' ? activation : undefined;
                const visibilityTarget = visibilityAction
                    ? document.shapes[visibilityAction.instanceId]
                    : undefined;
                const toggleVisibility =
                    visibilityAction &&
                    visibilityTarget?.type === 'instance' &&
                    !recordScope &&
                    (path === screenId || controlKey !== undefined) &&
                    activeInstances?.has(visibilityTarget.id) &&
                    checkVisibilityTarget(visibilityTarget.id, screenId)
                        ? JSON.stringify([
                              screenId,
                              visibilityTarget.id,
                              visibilityTarget.componentId
                          ])
                        : undefined;
                if (
                    toggleVisibility &&
                    visibilityTarget?.type === 'instance' &&
                    conditionDecidesVisibility(document, visibilityTarget)
                ) {
                    const message = `${shape.name}: ${visibilityTarget.name} is shown by a condition, so showing or hiding it does nothing. Set a state the condition uses instead.`;
                    if (!warnings.includes(message)) {
                        warnings.push(message);
                        diagnostics.push({ kind: 'shape', id: shape.id, message });
                    }
                }
                if (visibilityAction && !toggleVisibility) {
                    const message = `${shape.name}: visibility target is unavailable on this page. Choose another instance in Interactions.`;
                    if (!warnings.includes(message)) {
                        warnings.push(message);
                        diagnostics.push({ kind: 'shape', id: shape.id, message });
                    }
                }
                if (
                    includeVariants &&
                    !recordScope &&
                    path === screenId &&
                    activeInstances?.has(shape.id) &&
                    checkVisibilityTarget(shape.id, screenId)
                ) {
                    const problems = shape.prototypeVisibleWhen
                        ? visibilityProblems(document, shape.prototypeVisibleWhen)
                        : [];
                    if (problems.length) {
                        const message = `${shape.name}: ${problems[0]} It uses its initial visibility.`;
                        if (!warnings.includes(message)) {
                            warnings.push(message);
                            diagnostics.push({ kind: 'shape', id: shape.id, message });
                        }
                    }
                    group.visibility = {
                        key: JSON.stringify([screenId, shape.id, component.id]),
                        initial: shape.prototypeVisible ?? true,
                        ...(shape.prototypeVisibleWhen && !problems.length
                            ? {
                                  condition: renameConditionStates(
                                      shape.prototypeVisibleWhen,
                                      (id) => `state:${id}`
                                  )
                              }
                            : {})
                    };
                }
                const followed =
                    toggleVisibility && visibilityTarget?.type === 'instance'
                        ? booleanVisibility(document, visibilityTarget)?.stateId
                        : undefined;
                const stateAction = activation?.type === 'state' ? activation : undefined;
                const stateProblem = stateAction && stateActionProblem(document, stateAction);
                const changeState: PreviewStateChange | undefined =
                    !recordScope && (path === screenId || controlKey !== undefined)
                        ? stateAction && !stateProblem
                            ? stateAction.change === 'set'
                                ? {
                                      key: `state:${stateAction.stateId}`,
                                      change: 'set',
                                      value: stateAction.value
                                  }
                                : stateAction.change === 'add'
                                  ? {
                                        key: `state:${stateAction.stateId}`,
                                        change: 'add',
                                        amount: stateAction.amount
                                    }
                                  : {
                                        key: `state:${stateAction.stateId}`,
                                        change: stateAction.change
                                    }
                            : followed && document.prototypeBooleans[followed]
                              ? { key: `state:${followed}`, change: 'toggle' }
                              : undefined
                        : undefined;
                if (stateAction && !changeState) {
                    const message = stateProblem
                        ? `${shape.name}: ${stateProblem} Choose a state in Interactions.`
                        : recordScope
                          ? `${shape.name}: controls in repeated records cannot change prototype state yet.`
                          : `${shape.name}: this control cannot change prototype state here. Use a control placed on the page.`;
                    if (!warnings.includes(message)) {
                        warnings.push(message);
                        diagnostics.push({ kind: 'shape', id: shape.id, message });
                    }
                }
                const recordAction = activation?.type === 'recordField' ? activation : undefined;
                const recordProblem =
                    recordAction && recordFieldActionProblem(document, recordAction);
                const thenTarget = recordAction?.then?.screenId;
                const thenNavigateTo =
                    thenTarget && screenIds.has(thenTarget) ? thenTarget : undefined;
                if (thenTarget && !thenNavigateTo) {
                    const message = `${shape.name} links to an unavailable page and stays on this page. Choose another page in Interactions.`;
                    if (!warnings.includes(message)) {
                        warnings.push(message);
                        diagnostics.push({ kind: 'shape', id: shape.id, message });
                    }
                }
                const changeRecordField: PreviewRecordFieldChange | undefined =
                    recordAction && !recordProblem
                        ? recordAction.change === 'set'
                            ? {
                                  entityId: recordAction.entityId,
                                  fieldId: recordAction.fieldId,
                                  change: 'set',
                                  value: recordAction.value,
                                  ...(thenNavigateTo ? { thenNavigateTo } : {})
                              }
                            : recordAction.change === 'add'
                              ? {
                                    entityId: recordAction.entityId,
                                    fieldId: recordAction.fieldId,
                                    change: 'add',
                                    amount: recordAction.amount,
                                    ...(thenNavigateTo ? { thenNavigateTo } : {})
                                }
                              : {
                                    entityId: recordAction.entityId,
                                    fieldId: recordAction.fieldId,
                                    change: recordAction.change,
                                    ...(thenNavigateTo ? { thenNavigateTo } : {})
                                }
                        : undefined;
                if (recordAction && !changeRecordField) {
                    const message = `${shape.name}: ${recordProblem} Choose a field in Interactions.`;
                    if (!warnings.includes(message)) {
                        warnings.push(message);
                        diagnostics.push({ kind: 'shape', id: shape.id, message });
                    }
                }
                const labelBinding = shape.stateBindings?.[settings.props.label ?? ''];
                const labelState =
                    shownStates &&
                    labelBinding &&
                    document.prototypeBooleans[labelBinding] &&
                    stateProperty(document, drawn.id, settings.props.label!)
                        ? `state:${labelBinding}`
                        : undefined;
                const valueStateId =
                    role.role === 'input' && settings.props.value && shownStates
                        ? writableState(shape.stateBindings?.[settings.props.value])
                        : undefined;
                const target = activation?.screenId;
                const navigateTo = target && screenIds.has(target) ? target : undefined;
                if (target && !navigateTo) {
                    const message = `${shape.name} links to an unavailable page and does nothing. Choose another page in Interactions.`;
                    warnings.push(message);
                    diagnostics.push({ kind: 'shape', id: shape.id, message });
                }
                const label = String(
                    role.props.label ?? role.props.content ?? role.props.alt ?? ''
                );
                if (role.role !== 'none' || activation) {
                    group.control = {
                        // An Activate action needs a native keyboard-operable control.
                        role:
                            role.role === 'none' || (activation && role.role !== 'input')
                                ? 'button'
                                : role.role,
                        label: activation && !label ? shape.name : label,
                        value: typeof role.props.value === 'string' ? role.props.value : undefined,
                        placeholder:
                            typeof role.props.placeholder === 'string'
                                ? role.props.placeholder
                                : undefined,
                        disabled: role.props.disabled === true,
                        navigateTo,
                        ...(changeVariant ? { changeVariant } : {}),
                        ...(changeState ? { changeState } : {}),
                        ...(changeRecordField ? { changeRecordField } : {}),
                        ...(valueStateId ? { valueState: valueStateId } : {}),
                        ...(labelState ? { labelState } : {}),
                        ...(toggleVisibility ? { toggleVisibility } : {}),
                        ...(controlKey ? { stateKey: controlKey } : {}),
                        ...(role.role === 'input'
                            ? {
                                  stateKey: JSON.stringify([
                                      screenId,
                                      ...(recordScope ? [recordScope] : []),
                                      shape.interaction?.controlId && settings.props.value
                                          ? ['shared', shape.interaction.controlId]
                                          : ['node', controlKey ?? key],
                                      component.id,
                                      settings.props.value ?? '',
                                      'text'
                                  ])
                              }
                            : {}),
                        x: source.box.topLeft.x,
                        y: source.box.topLeft.y,
                        width: source.box.width,
                        height: source.box.height
                    };
                }
                if (
                    includeVariants &&
                    requestedVariants.has(shape.id) &&
                    !recordScope &&
                    path === screenId &&
                    component.variantIds?.length
                ) {
                    const variants = [
                        ...new Set([drawn.id, ...requestedVariants.get(shape.id)!])
                    ].filter(
                        (id) =>
                            Boolean(document.components[id]) &&
                            (id === component.id || component.variantIds?.includes(id))
                    );
                    group.variantKey = JSON.stringify([screenId, shape.id, component.id]);
                    group.initialVariant = drawn.id;
                    const projector = createArtworkProjector(
                        document,
                        warnings,
                        diagnostics,
                        screenIds,
                        false,
                        activeInstances,
                        nodes
                    );
                    group.variants = Object.fromEntries(
                        variants.map((variantId) => {
                            const projected = projectGeometry(
                                {
                                    ...shape,
                                    variantId: variantId === component.id ? undefined : variantId,
                                    variantMode: undefined,
                                    projectedSource: undefined
                                },
                                document,
                                inherited,
                                shape.projectedSource?.context?.availableWidth,
                                ancestors,
                                {},
                                shape.projectedSource?.context?.widths
                            );

                            return [
                                variantId,
                                projector.draw(
                                    projected,
                                    `${path}/variant-${variantId}`,
                                    ancestors,
                                    inherited,
                                    screenId,
                                    undefined,
                                    key
                                )
                            ];
                        })
                    );
                }
                if (role.role === 'input' && shape.interaction?.controlId) {
                    const identity = JSON.stringify([
                        screenId,
                        recordScope,
                        shape.interaction.controlId
                    ]);
                    identities.set(identity, [...(identities.get(identity) ?? []), group]);
                    if (!settings.props.value) {
                        warnings.push(
                            `${shape.name}: link a Value property to preserve input across layouts.`
                        );
                    }
                }
                break;
            }
            default:
                assertNever(shape);
        }

        return group;
    };

    return { draw, identities };
}

/** A dashed or dotted border's pattern, as the canvas draws it. */
function dash(shape: Shape): { 'stroke-dasharray'?: string } {
    const pattern = borderDash(shape.borderStyle, shape.borderWidth ?? DEFAULT_BORDER_WIDTH);

    return pattern ? { 'stroke-dasharray': pattern } : {};
}
