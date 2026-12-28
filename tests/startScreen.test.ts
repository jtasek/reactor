import { orderedScreens, pageOrder, startScreen } from 'src/app/screens';
import {
    migratePersistedState,
    restoreDocuments,
    serializePersistedState
} from 'src/app/services/documentStorage';
import { previewFixture } from './support/preview';
import { createCopies, DOCUMENT_ID, edit, settle, shownDocument } from './support/collaboration';

const setup = (store: Parameters<NonNullable<Parameters<typeof createCopies>[1]>>[0]) => {
    const document = previewFixture();
    document.id = DOCUMENT_ID;
    store.actions.addDocument(document);
};

it('starts on the first Screen until one is chosen, and saves the choice', () => {
    const document = previewFixture();
    expect(startScreen(document)?.id).toBe('home');
    document.frames.details.start = true;
    expect(startScreen(document)?.id).toBe('details');
    const saved = serializePersistedState({
        currentDocumentId: document.id,
        documents: { [document.id]: document }
    });
    const restored = restoreDocuments(migratePersistedState(saved)!)[document.id];
    expect(startScreen(restored)?.id).toBe('details');
    // A document saved before start screens existed opens on its first Screen.
    delete saved.documents[document.id].frames.details.start;
    expect(
        startScreen(
            restoreDocuments(migratePersistedState({ ...saved, version: 30 })!)[document.id]
        )?.id
    ).toBe('home');
});

it('lists pages from the start page, then by where they sit on the canvas', () => {
    const document = previewFixture();
    document.frames.about = {
        ...document.frames.details,
        id: 'about',
        name: 'About',
        position: { x: 200, y: 0 }
    };
    expect(pageOrder(document)).toEqual(['home', 'about', 'details']);
    document.frames.details.start = true;
    expect(pageOrder(document)).toEqual(['details', 'home', 'about']);
    document.frames.home.position = { x: 600, y: 0 };
    expect(pageOrder(document)).toEqual(['details', 'about', 'home']);
});

it('reads pages in rows, and keeps a slightly lower page in its row', () => {
    const document = previewFixture();
    const page = (id: string, x: number, y: number) => {
        document.frames[id] = { ...document.frames.details, id, name: id, position: { x, y } };
    };
    const { height } = document.frames.home.size;
    page('second row, first', 0, height + 100);
    page('second row, second', 900, height + 60);
    page('first row, last', 1200, height / 2 - 1);
    expect(pageOrder(document)).toEqual([
        'home',
        'details',
        'first row, last',
        'second row, first',
        'second row, second'
    ]);
    expect(orderedScreens(document).map(({ id }) => id)).toEqual(pageOrder(document));
});

it('places a page by its first design, and lists pages with none last', () => {
    const document = previewFixture();
    const view = { ...document.frames.details, kind: 'view' as const, screenId: 'details' };
    document.frames.details.definitionOnly = true;
    document.frames.mid = {
        ...document.frames.home,
        id: 'mid',
        name: 'Mid',
        position: { x: 500, y: 0 }
    };
    document.frames.near = { ...view, id: 'near', position: { x: 300, y: 0 } };
    document.frames.far = { ...view, id: 'far', position: { x: 900, y: 0 } };
    expect(pageOrder(document)).toEqual(['home', 'details', 'mid']);
    delete document.frames.near;
    delete document.frames.far;
    expect(pageOrder(document)).toEqual(['home', 'mid', 'details']);
});

it('shares the start screen, moves it in one undo step and gives it up with its Screen', async () => {
    const copies = await createCopies(2, setup);
    const [a, b] = copies;
    edit(a, (actions) =>
        expect(actions.editFrame({ kind: 'start', id: 'details' })).toBe('details')
    );
    settle(copies);
    expect(startScreen(shownDocument(b))?.id).toBe('details');
    edit(a, (actions) => actions.editFrame({ kind: 'start', id: 'home' }));
    settle(copies);
    expect(shownDocument(b).frames.details.start).toBeUndefined();
    expect(startScreen(shownDocument(b))?.id).toBe('home');
    a.collaboration.undo(DOCUMENT_ID);
    settle(copies);
    expect(startScreen(shownDocument(b))?.id).toBe('details');
    expect(shownDocument(b).frames.home.start).toBeUndefined();
    // A hidden Screen is not a destination, and one that stops being a Screen drops the mark.
    edit(a, (actions) => actions.editFrame({ kind: 'toggle', id: 'details', flag: 'visible' }));
    expect(startScreen(shownDocument(a))?.id).toBe('home');
    edit(a, (actions) => actions.editFrame({ kind: 'toggle', id: 'details', flag: 'visible' }));
    edit(a, (actions) => actions.editFrame({ kind: 'delete', id: 'details' }));
    settle(copies);
    expect(startScreen(shownDocument(b))?.id).toBe('home');
});

it('settles on one start when two copies choose at once, and refuses non-Screens', async () => {
    const copies = await createCopies(2, setup);
    const [a, b] = copies;
    edit(a, (actions) => actions.editFrame({ kind: 'start', id: 'details' }));
    edit(b, (actions) => actions.editFrame({ kind: 'start', id: 'home' }));
    settle(copies);
    expect(startScreen(shownDocument(a))?.id).toBe(startScreen(shownDocument(b))?.id);
    edit(a, (actions) =>
        expect(actions.editFrame({ kind: 'start', id: 'missing' })).toBeUndefined()
    );
    expect(
        a.store.actions.applyOperations({
            documentId: DOCUMENT_ID,
            by: { kind: 'person' },
            operations: [{ op: 'updateFrame', frame: 'home', changes: { kind: 'frame' } }]
        }).applied
    ).toBe(true);
    expect(shownDocument(a).frames.home.start).toBeUndefined();
});
