import type { StarterDocument } from 'src/templates/build';
import { isReadOnly, canDeleteDocument } from '../documentAccess';
import {
    Action,
    ActionWithParam,
    Application,
    Document,
    DocumentsLayout,
    UndoHistory
} from '../types';
import { ANONYMOUS, createCamera, createDocument, createGrid, newDocumentName } from '../factories';
import { takesEditorInput } from 'src/events/input';
import { copyDocument } from '../services/documentStorage';
import { DOCUMENTS_LAYOUT_KEY, deletedForGood } from '../documentList';
import { accountLabel } from '../services/accounts';
import { resetDocumentSession } from '../session';

/** The name documents record as who made or edited them here. */
const personName = ({ account }: Application) =>
    account.kind === 'signedIn' ? accountLabel(account) : ANONYMOUS;

/** A new document made here, recording who made it. */
const createOwnDocument = (state: Application, options: Partial<Document>) => {
    const name = personName(state);

    const document = createDocument({
        author: name,
        createdBy: name,
        modifiedBy: name,
        ...options
    });
    state.documentAccess[document.id] = { role: 'admin' };
    return document;
};

const getDocument = ({ documents }: Application, documentId: string) => {
    const document = documents[documentId];

    if (!document) {
        throw new Error(`Document ${documentId} not found`);
    }

    return document;
};

const setDocument = ({ documents }: Application, document: Document) =>
    (documents[document.id] = document);

const deleteDocument = ({ documents, session }: Application, documentId: string) => {
    delete documents[documentId];
    delete session.historyByDocument[documentId];
};

/** Opens another document than one deleted, or a new one when none is left outside Recently Deleted. */
const replaceCurrentDocument = (state: Application, documentId: string) => {
    if (state.currentDocumentId !== documentId && state.documents[state.currentDocumentId]) {
        return;
    }

    state.enteredComponentId = null;
    resetDocumentSession(state.session);

    const nextId = Object.keys(state.documents).find(
        (id) => id !== documentId && !state.documents[id].deleted && !state.documents[id].template
    );

    if (nextId) {
        state.currentDocumentId = nextId;

        return;
    }

    const document = createOwnDocument(state, {});

    setDocument(state, document);
    state.currentDocumentId = document.id;
};

export const addDocument: ActionWithParam<Partial<Document>> = ({ state }, options) => {
    const document = createDocument(options);

    setDocument(state, document);
};

export const setDocumentsLayout: ActionWithParam<DocumentsLayout> = (
    { state, effects },
    layout
) => {
    state.config.documentsLayout = layout;
    try {
        effects.saveState(DOCUMENTS_LAYOUT_KEY, layout);
    } catch {
        // Keep the layout for this session if local storage is unavailable.
    }
};

/** The first of `name`, `name 2`, `name 3`… that no document uses yet. */
const unusedDocumentName = (state: Application, name: (number: number) => string) => {
    const names = new Set(
        Object.values(state.documents)
            .filter((document) => !document.template)
            .map((document) => document.name)
    );
    let number = 1;

    while (names.has(name(number))) {
        number++;
    }

    return name(number);
};

export const newDocument: Action = ({ state, effects }) => {
    const document = createOwnDocument(state, {
        name: unusedDocumentName(state, newDocumentName)
    });

    setDocument(state, document);
    state.currentDocumentId = document.id;
    state.enteredComponentId = null;
    resetDocumentSession(state.session);
    effects.navigate('/');
};

export const requestDocumentReset: Action = ({ state }) => {
    if (takesEditorInput(state) && !state.currentDocument.locked) {
        state.resetDocumentId = state.currentDocumentId;
    }
};

/** Shows the current document's history; the Document history command checks it may. */
export const openDocumentHistory: Action = ({ state }) => {
    state.historyDocumentId = state.currentDocumentId;
};

export const closeDocumentHistory: Action = ({ state }) => {
    state.historyDocumentId = null;
};

export const cancelDocumentReset: Action = ({ state }) => {
    state.resetDocumentId = null;
};

/** Confirms a reset only for the document for which it was requested. */
export const resetDocument: Action = ({ state }) => {
    const documentId = state.resetDocumentId;
    state.resetDocumentId = null;
    if (
        documentId !== state.currentDocumentId ||
        !takesEditorInput(state) ||
        state.currentDocument.locked
    ) {
        return;
    }
    const document = state.currentDocument;
    document.frames = {};
    delete document.selectedFrameId;
    document.shapes = {};
    document.shapesIds = [];
    document.shapeSelection = [];
    document.layers = {};
    document.groups = {};
    document.guides = {};
    document.components = {};
    document.camera = createCamera();
    document.grid = createGrid();
    resetDocumentSession(state.session);
    state.enteredGroupId = null;
    state.enteredComponentId = null;
};

/** A new copy of a document, made here by this person and kept out of Recently Deleted. */
const ownCopy = (state: Application, document: Document, id: string) => {
    const copy = copyDocument(document, id);

    delete copy.deleted;
    copy.created = new Date();
    copy.modified = new Date(copy.created);
    copy.createdBy = copy.modifiedBy = personName(state);
    state.documentAccess[copy.id] = { role: 'admin' };
    setDocument(state, copy);

    return copy;
};

export const cloneDocument: ActionWithParam<string> = ({ state, effects }, documentId) => {
    const document = getDocument(state, documentId);

    ownCopy(state, document, effects.newId()).name = `${document.name} copy`;
};

/** Keeps a copy of a document as a template; the document itself stays as it is. */
export const saveAsTemplate: ActionWithParam<string> = ({ state, effects }, documentId) => {
    ownCopy(state, getDocument(state, documentId), effects.newId()).template = true;
};

/** Opens a new document made from a saved template. */
export const newDocumentFromSavedTemplate: ActionWithParam<{ templateId: string; id: string }> = (
    { state, effects },
    { templateId, id }
) => {
    const template = getDocument(state, templateId);
    const name = unusedDocumentName(state, (number) =>
        number === 1 ? template.name : `${template.name} ${number}`
    );
    const document = ownCopy(state, template, id);

    delete document.template;
    document.name = name;
    state.currentDocumentId = document.id;
    state.enteredComponentId = null;
    resetDocumentSession(state.session);
    effects.navigate('/');
};

/** Records the time of a local edit before it is saved and shared. */
export const markDocumentModified: ActionWithParam<string> = ({ state }, documentId) => {
    const document = getDocument(state, documentId);

    document.modified = new Date();
    document.modifiedBy = personName(state);
};

/** Shows what this copy can undo and redo of a document. */
export const setDocumentHistory: ActionWithParam<{ documentId: string; history: UndoHistory }> = (
    { state },
    { documentId, history }
) => {
    const document = state.documents[documentId];

    if (!document) {
        return;
    }

    state.session.historyByDocument[documentId] = history;

    // Its Undo takes back the latest step, which is now another one.
    if (state.session.notice?.kind === 'moved' && state.session.notice.documentId === documentId) {
        state.session.notice = null;
    }
};

/**
 * Shows a document a newer editor changed as read-only, until this copy reloads:
 * `editableFrom` is the lowest document format that may edit it. Without it, the
 * document may be edited again. A gesture held on it stops, as when access drops.
 */
export const markDocumentOutdated: ActionWithParam<{
    documentId: string;
    editableFrom?: number;
}> = ({ state, actions }, { documentId, editableFrom }) => {
    if (editableFrom === undefined) {
        delete state.outdatedDocuments[documentId];
        delete state.interruptedDocumentId;
        return;
    }

    if (documentId === state.currentDocumentId && state.events.pointer.gesture.kind !== 'idle') {
        actions.events.cancelGesture();
        state.interruptedDocumentId = documentId;
    }

    state.outdatedDocuments[documentId] = editableFrom;
};

/** Without `bytes`, the server sync sends the document again. */
export const markTooLargeToSync: ActionWithParam<{ documentId: string; bytes?: number }> = (
    { state },
    { documentId, bytes }
) => {
    if (bytes === undefined) {
        delete state.tooLargeToSync[documentId];
    } else {
        state.tooLargeToSync[documentId] = bytes;
    }
};

/** Removes a document added only to hold saved or shared content that could not be read. */
export const discardDocument: ActionWithParam<string> = ({ state }, documentId) => {
    deleteDocument(state, documentId);
};

export const removeDocument: ActionWithParam<string> = ({ state }, documentId) => {
    deleteDocument(state, documentId);
    replaceCurrentDocument(state, documentId);
};

/** Moves a document to Recently Deleted, from where it can be restored. */
export const trashDocument: ActionWithParam<string> = ({ state }, documentId) => {
    if (!canDeleteDocument(state, documentId)) return;
    getDocument(state, documentId).deleted = new Date();
    replaceCurrentDocument(state, documentId);
};

export const restoreDocument: ActionWithParam<string> = ({ state }, documentId) => {
    if (!canDeleteDocument(state, documentId)) return;
    delete getDocument(state, documentId).deleted;
};

/** Deletes for good the documents Recently Deleted has kept for its days. */
export const purgeDeletedDocuments: Action = ({ state }) => {
    const now = new Date();

    Object.values(state.documents)
        .filter(
            ({ id, deleted }) =>
                canDeleteDocument(state, id) && deleted && deletedForGood(deleted, now)
        )
        .forEach(({ id }) => {
            deleteDocument(state, id);
            replaceCurrentDocument(state, id);
        });
};

export const openDocument: ActionWithParam<string> = ({ state }, documentId) => {
    getDocument(state, documentId);

    const switched = state.currentDocumentId !== documentId;

    state.currentDocumentId = documentId;
    state.enteredComponentId = null;
    state.resetDocumentId = null;
    state.historyDocumentId = null;
    if (switched) {
        resetDocumentSession(state.session);
    }
};

export const editDocument: ActionWithParam<string> = ({ actions, effects }, documentId) => {
    actions.openDocument(documentId);
    effects.navigate('/');
};

export const lockDocument: ActionWithParam<string> = ({ state }, documentId) => {
    const document = getDocument(state, documentId);

    document.locked = true;
};

export const unlockDocument: ActionWithParam<string> = ({ state }, documentId) => {
    const document = getDocument(state, documentId);

    document.locked = false;
};

export const updateDocument: ActionWithParam<Partial<Document> & { id: string }> = (
    { state },
    options
) => {
    if (isReadOnly(state, options.id)) return;
    const document = getDocument(state, options.id);

    setDocument(state, createDocument({ ...document, ...options }));
};

/**
 * The chooser builds a complete independent graph before this synchronous commit; `id`,
 * when given, names the new document, so the chooser can follow it.
 */
export const newDocumentFromTemplate: ActionWithParam<StarterDocument & { id?: string }> = (
    { state, effects },
    template
) => {
    const document = createOwnDocument(state, {
        ...template,
        name: unusedDocumentName(state, (number) =>
            number === 1 ? template.name : `${template.name} ${number}`
        )
    });
    setDocument(state, document);
    state.currentDocumentId = document.id;
    state.enteredComponentId = null;
    resetDocumentSession(state.session);
    effects.navigate('/');
};
