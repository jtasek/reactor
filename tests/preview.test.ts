import { projectPreview } from 'src/preview/project';
import { readPreview } from 'src/shared/previewProtocol';
import { previewFixture } from './support/preview';
import { createComponent, createDocument, createShape } from 'src/app/factories';
import {
    readInteractions,
    serializePersistedState,
    migratePersistedState,
    restoreDocuments
} from 'src/app/services/documentStorage';
import { componentFingerprint, librarySnapshot } from 'src/app/componentLibrary';
import { buildVariable, writeText } from 'src/app/variables';
import { componentPropValue } from 'src/app/componentProps';

it.each([
    { name: 'source template', source: 'Hello ${Person}', expected: 'Hello Ada' },
    {
        name: 'literal override template',
        source: 'Original',
        override: 'Hi ${person$Person}',
        expected: 'Hi Ada'
    },
    {
        name: 'escaped source text',
        source: 'Hello \\${Person}',
        expected: 'Hello ${Person}'
    },
    {
        name: 'escaped literal override',
        source: 'Original',
        override: 'Hi \\${Person}',
        expected: 'Hi ${Person}'
    },
    {
        name: 'variable override template',
        source: 'Original',
        override: { variableId: 'greeting' },
        variable: 'Welcome ${Person}',
        expected: 'Welcome Ada'
    },
    {
        name: 'already rendered variable override',
        source: 'Original',
        override: { variableId: 'greeting' },
        variable: 'Welcome \\${Person}',
        expected: 'Welcome ${Person}'
    }
])(
    'renders $name in input values, labels and placeholders without changing authoring data',
    ({ source, override, variable, expected }) => {
        const document = previewFixture();
        document.variables.person = buildVariable('person', 'Person', 'text', 'Ada')!;
        document.variables.greeting = buildVariable(
            'greeting',
            'Greeting',
            'text',
            variable ?? ''
        )!;
        const field = document.shapes.field;
        const instance = document.shapes.name;
        if (field.type !== 'text' || instance.type !== 'instance') {
            throw new Error('Invalid preview fixture');
        }
        writeText(field, source, document.variables);
        if (override !== undefined) {
            instance.overrides.label = override;
        }
        document.components.input.interaction!.props = {
            label: 'label',
            value: 'label',
            placeholder: 'label'
        };
        const authoringValue = componentPropValue(
            instance,
            document.components.input,
            'label',
            document
        );
        const before = JSON.stringify(document);
        const output = projectPreview(document, {});
        const input = output.screens[0].nodes.find((node) => node.key === 'home/name')!;

        expect(input.control).toMatchObject({
            label: expected,
            value: expected,
            placeholder: expected
        });
        expect(input.children![0].children![0].text).toBe(expected);
        expect(JSON.stringify(document)).toBe(before);
        expect(componentPropValue(instance, document.components.input, 'label', document)).toBe(
            authoringValue
        );
    }
);

it('projects only shown frame members, resolved props and drawing data, without source records or account state', () => {
    const document = previewFixture();
    const output = projectPreview(document, {});
    expect(output.screens.map((screen) => screen.name)).toEqual(['Home', 'Details']);
    const button = output.screens[0].nodes.find((node) => node.key === 'home/next')!;
    expect(button.control).toMatchObject({
        role: 'button',
        label: 'Continue',
        navigateTo: 'details'
    });
    expect(output.screens[0].nodes.map((node) => node.key)).toEqual(['home/next', 'home/name']);
    expect(JSON.stringify(output)).not.toContain('sourceOnly');
    expect(JSON.stringify(output)).not.toContain('overrides');
    document.frames.home.visible = false;
    expect(projectPreview(document, {}).screens.map((screen) => screen.id)).toEqual(['details']);
});

it('reports stale semantic links and cyclic components instead of producing a partial prototype', () => {
    const document = previewFixture();
    document.components.button.interaction!.props.label = 'gone';
    expect(() => projectPreview(document, {})).toThrow('missing or incompatible');
    document.components.button.interaction!.props.label = 'label';
    document.components.button.sourceShapes = {
        caption: document.shapes.caption,
        self: { ...document.shapes.next, id: 'self' }
    };
    document.components.button.shapesIds = ['caption', 'self'];
    expect(() => projectPreview(document, {})).toThrow('missing or cyclic');
});

it('refuses raw markup, executable attributes, external resources and unbounded drawing trees', () => {
    const output = projectPreview(previewFixture(), {});
    const node = output.screens[0].nodes[0];
    node.attrs.onclick = 'alert(1)';
    expect(() => readPreview(output)).toThrow('attributes');
    delete node.attrs.onclick;
    node.tag = 'script' as typeof node.tag;
    expect(() => readPreview(output)).toThrow('content');
    node.tag = 'image';
    node.attrs.href = 'https://editor.test/api/documents';
    expect(() => readPreview(output)).toThrow('attributes');
    delete node.attrs.href;
    node.children = [node];
    expect(() => readPreview(output)).toThrow();
});

it('preserves navigation through durable readers and library fingerprints', () => {
    const document = previewFixture();
    expect(readInteractions(document.components.button.interactions).activate).toEqual({
        type: 'navigate',
        screenId: 'details'
    });
    const saved = serializePersistedState({
        currentDocumentId: document.id,
        documents: { [document.id]: document }
    });
    const restored = restoreDocuments(migratePersistedState(saved)!);
    expect(restored['preview-document'].components.button.interactions?.activate).toEqual({
        type: 'navigate',
        screenId: 'details'
    });
    // Screen links stay in their own document, so they don't flag library updates.
    const before = componentFingerprint(document, 'button');
    document.components.button.interactions = { activate: { type: 'navigate', screenId: 'home' } };
    expect(componentFingerprint(document, 'button')).toBe(before);
});

it.each([
    [
        'deleted',
        (document: ReturnType<typeof previewFixture>) => {
            delete document.frames.details;
            delete document.shapes.title.parentFrameId;
        }
    ],
    [
        'hidden',
        (document: ReturnType<typeof previewFixture>) => {
            document.frames.details.visible = false;
        }
    ]
])('keeps previewing when a button links to a %s screen, with a warning', (_name, change) => {
    const document = previewFixture();
    change(document);
    const warnings: string[] = [];
    const output = projectPreview(document, {}, warnings);
    const button = output.screens[0].nodes.find((node) => node.key === 'home/next')!;
    expect(button.control?.role).toBe('button');
    expect(button.control?.navigateTo).toBeUndefined();
    expect(warnings).toEqual([
        'Continue button links to an unavailable page and does nothing. Choose another page in Interactions.'
    ]);
});

it('drops screen links from library components copied into another document', () => {
    const library = previewFixture();
    library.shapes.nested = {
        ...library.shapes.next,
        id: 'nested',
        interaction: { role: 'button', props: { label: 'label' } },
        interactions: { activate: { type: 'navigate', screenId: 'home' } }
    } as typeof library.shapes.next;
    const panel = createComponent({
        id: 'panel',
        name: 'Panel',
        shapesIds: ['nested'],
        props: []
    });
    library.components.panel = panel;
    delete (library.shapes.nested as { parentFrameId?: string }).parentFrameId;
    const target = createDocument({ id: 'other', name: 'Other' });
    const copies = librarySnapshot(library, 'panel', target)!;
    const button = copies.find((component) => component.id === 'button')!;
    const copiedPanel = copies.find((component) => component.id === 'panel')!;
    expect(button.interaction).toEqual({ role: 'button', props: { label: 'label' } });
    expect(button.interactions?.activate).toBeNull();
    const nested = copiedPanel.sourceShapes!.nested;
    expect(nested.type === 'instance' && nested.interactions?.activate).toBeNull();
    expect(library.components.button.interactions?.activate).toEqual({
        type: 'navigate',
        screenId: 'details'
    });
});

it('diagnoses image sources that are not stored assets explicitly', () => {
    const document = previewFixture();
    document.shapes.photo = {
        ...createShape({
            id: 'photo',
            type: 'image',
            name: 'Photo',
            source: 'asset:abc',
            size: { width: 30, height: 30 },
            position: { x: 10, y: 10 },
            parentFrameId: 'home',
            order: 'a5'
        }),
        id: 'photo'
    };
    document.shapesIds.push('photo');
    expect(() => projectPreview(document, {})).toThrow('must be stored Reactor assets');
});

it('carries a Prototype viewport and modes to every destination while preserving the compact Preview launch scope', async () => {
    const { prototypeDocument } = await import('./support/prototype');
    const document = prototypeDocument();
    const before = JSON.stringify(document);
    const session = {
        scope: 'all-screens' as const,
        screenId: 'home',
        modes: { theme: 'dark' },
        viewport: { width: 800, height: 900 },
        layoutMode: 'auto' as const
    };
    const application = projectPreview(document, {}, [], session);
    expect(application.screens.map(({ width, height }) => ({ width, height }))).toEqual([
        { width: 800, height: 900 },
        { width: 800, height: 900 }
    ]);
    const details = application.screens.find((screen) => screen.id === 'details')!;
    expect(JSON.stringify(details.nodes)).toContain('#ddeeff');
    expect(JSON.stringify(details.nodes)).toContain('"font-size":20');
    const compact = projectPreview(document, {}, [], { ...session, scope: undefined });
    expect(compact.screens.find((screen) => screen.id === 'details')!.height).toBe(480);
    expect(
        JSON.stringify(compact.screens.find((screen) => screen.id === 'details')!.nodes)
    ).toContain('#112233');
    expect(JSON.stringify(document)).toBe(before);
});

it('provides authored record diagnostics for broken navigation and invalid semantic roles', () => {
    const document = previewFixture();
    document.components.button.interactions = {
        activate: { type: 'navigate', screenId: 'missing' }
    };
    const diagnostics: import('src/preview/project').PreviewDiagnostic[] = [];
    projectPreview(document, {}, [], undefined, {}, diagnostics);
    expect(diagnostics).toContainEqual(
        expect.objectContaining({
            kind: 'shape',
            id: 'next',
            message: expect.stringContaining('unavailable page')
        })
    );
    document.components.button.interaction = { role: 'button', props: {} };
    diagnostics.length = 0;
    expect(() => projectPreview(document, {}, [], undefined, {}, diagnostics)).toThrow();
    expect(diagnostics).toContainEqual(expect.objectContaining({ kind: 'shape', id: 'next' }));
});

it('seeds a Prototype from the launch view’s own modes so other screens keep their overrides', async () => {
    const { prototypeDocument } = await import('./support/prototype');
    const { prototypeModes } = await import('src/app/modeEdits');
    const document = prototypeDocument();
    document.frames.details.modeOverrides = { theme: 'dark' };
    document.selectedFrameId = 'view';
    const state = (previewModes: Record<string, unknown> = {}) =>
        ({ currentDocument: document, events: { pointer: {} }, previewModes }) as never;
    // The view's own Dark choice carries to every screen.
    expect(prototypeModes(state()).modes).toEqual({ theme: 'dark' });
    // Without one, defaults and local simulation stay out of the session.
    delete document.frames.view.modeOverrides;
    const seed = prototypeModes(state({ [document.id]: { theme: 'light' } }));
    expect(seed).toMatchObject({
        screenId: 'home',
        modes: {},
        viewport: { width: 320, height: 480 }
    });
    const application = projectPreview(document, {}, [], { ...seed, scope: 'all-screens' });
    expect(
        JSON.stringify(application.screens.find((screen) => screen.id === 'details')!.nodes)
    ).toContain('#ddeeff');
    document.frames.details.modeOverrides = {};
    const light = projectPreview(document, {}, [], { ...seed, scope: 'all-screens' });
    expect(
        JSON.stringify(light.screens.find((screen) => screen.id === 'details')!.nodes)
    ).toContain('#112233');
});
