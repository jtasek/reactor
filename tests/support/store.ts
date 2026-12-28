import { DEFAULT_ACCESSIBILITY_RULES } from 'src/preview/accessibilityRules';
import * as screenViews from 'src/app/screenViewGeometry';
import * as data from 'src/app/dataEdits';
import * as componentProperties from 'src/app/componentPropertyEdits';
import * as layout from 'src/app/contextualLayout';
import * as roles from 'src/app/roleEdits';
import * as pointer from 'src/events/pointerEdits';
import * as shapes from 'src/app/shapeEdits';
import * as visibility from 'src/app/visibilityEdits';
import * as groups from 'src/app/groupEdits';
import * as clipboardEdits from 'src/app/clipboardEdits';
import * as frames from 'src/app/frameEdits';
import * as dimensions from 'src/app/variableDimensionEdits';
import * as aliases from 'src/app/variableAliases';
import { IDBFactory } from 'fake-indexeddb';
import { createDragTargets } from 'src/app/services/dragTargets';
import { vi } from 'vitest';
import { config, createAppStore } from 'src/app';
import {
    DEFAULT_ARROW_KEY_STEP,
    DEFAULT_PHONE_WIDTH,
    createApplication,
    createDocument
} from 'src/app/factories';
import { DEFAULT_PANEL_LAYOUT, readPanelLayout } from 'src/app/panelLayout';
import { DEFAULT_VIEWPORT_PRESETS } from 'src/app/services/viewportPresets';
import {
    DEFAULT_DOCUMENT_SIZE,
    type DocumentSizeConfiguration
} from 'src/app/services/documentSize';
import { Collaboration } from 'src/app/services/collaboration';
import { createClipboard } from 'src/app/services/clipboard';
import { DEFAULT_ERROR_REPORT } from 'src/app/services/errorReport';
import { createAssets } from 'src/app/services/assets';
import { DocumentDatabase } from 'src/app/services/documentDatabase';
import type { Accounts } from 'src/app/services/accounts';
import type { Api, Transport } from 'src/app/services/api';
import type { LocalAi } from 'src/app/services/localAi';
import type { AssetServer } from 'src/app/services/assetSync';
import type { Channel } from 'src/app/services/tabSync';
import * as alignment from 'src/app/alignment';
import * as clipboard from 'src/app/clipboard';
import * as operations from 'src/app/operationBatches';
import { provideEditorHelpers } from 'src/app/editorHelpers';
import * as library from 'src/app/componentLibrary';
import * as notices from 'src/app/notices';
import * as showing from 'src/app/showFrame';
import * as snapping from 'src/app/snapping';

/** A server without accounts. */
const noAccounts: Accounts = {
    session: async () => undefined,
    signIn: async () => ({ ok: false, message: 'No accounts' }),
    signUp: async () => ({ ok: false, message: 'No accounts' }),
    sendSignInLink: async () => ({ ok: false, message: 'No accounts' }),
    signOut: async () => ({ ok: false, message: 'No accounts' })
};

const unreachable = () => Promise.reject(new Error('The server cannot be reached'));

/** A server that cannot be reached. */
const offline: Api = {
    workspaces: unreachable,
    documents: unreachable,
    createDocument: unreachable,
    deleteDocument: unreachable,
    aiAvailable: async () => false
};

/** A channel no other copy listens on. */
const quietChannel = (): Channel => ({ onmessage: null, postMessage: () => {}, close: () => {} });

/**
 * JSON-backed effects reproduce the storage boundary without browser globals. Each
 * store gets its own collaboration effect and IndexedDB, so copies of the editor
 * stay apart; stores given one `indexedDB` share it, as copies on one device do.
 */
export function createTestStore(
    seed: Record<string, string> = {},
    options: {
        autoSave?: boolean;
        arrowKeyStep?: number;
        documentSize?: Partial<DocumentSizeConfiguration>;
        collaboration?: Collaboration;
        indexedDB?: IDBFactory;
        openChannel?: (name?: string) => Channel;
        accounts?: Accounts;
        lastOwner?: string;
        api?: Api;
        /** Where the chat answers from without the server's AI; never by default. */
        localAi?: LocalAi;
        assetServer?: AssetServer;
        serverTransport?: Transport;
        /** Local storage shared with other stores, as copies on one device share it. */
        storage?: Map<string, string>;
        /** The file chosen when the image tool asks for one; none by default. */
        pickImage?: () => Promise<Blob | null>;
        /** Whether the editor's code has loaded, as it has by default once the editor shows. */
        editorLoaded?: boolean;
    } = {}
) {
    // Store tests run the editor's actions, as the editor page does once loaded.
    provideEditorHelpers(
        options.editorLoaded === false
            ? undefined
            : {
                  data,
                  componentProperties,
                  layout,
                  screenViews,
                  roles,
                  pointer,
                  clipboardEdits,
                  frames,
                  groups,
                  shapes,
                  visibility,
                  dimensions,
                  aliases,
                  alignment,
                  clipboard,
                  operations,
                  snapping,
                  library,
                  notices,
                  showing
              }
    );
    const storage = options.storage ?? new Map(Object.entries(seed));
    const indexedDB = options.indexedDB ?? new IDBFactory();
    let copied = '';
    // The system clipboard, kept in memory.
    const systemClipboard = {
        readText: async () => copied,
        writeText: async (text: string) => {
            copied = text;
        }
    };
    const effects = {
        newId: vi.fn(() => `test-id-${nextId++}`),
        loadState: vi.fn((key: string): unknown => {
            const value = storage.get(key);

            return value === undefined ? undefined : JSON.parse(value);
        }),
        saveState: vi.fn((key: string, value: unknown) => {
            storage.set(key, JSON.stringify(value));
        }),
        removeState: vi.fn((key: string) => {
            storage.delete(key);
        }),
        initializeRoutes: vi.fn<typeof config.effects.initializeRoutes>(),
        navigate: vi.fn<typeof config.effects.navigate>(),
        reload: vi.fn<typeof config.effects.reload>(),
        reloadPage: vi.fn<typeof config.effects.reloadPage>(),
        lastOwner: vi.fn(() => options.lastOwner),
        forgetOwner: vi.fn<typeof config.effects.forgetOwner>(),
        shareOwner: vi.fn<typeof config.effects.shareOwner>(() => true),
        collaboration: options.collaboration ?? new Collaboration(),
        openDocumentDatabase: (name?: string) => DocumentDatabase.open(indexedDB, name),
        openChannel: options.openChannel ?? quietChannel,
        accounts: options.accounts ?? noAccounts,
        api: options.api ?? offline,
        localAi: () => options.localAi ?? 'never',
        serverTransport: () => options.serverTransport ?? { url: 'ws://127.0.0.1:9/sync' },
        assetServer: () => options.assetServer,
        clipboard: createClipboard(systemClipboard),
        viewSize: () => ({ width: 1000, height: 800 }),
        dragTargets: createDragTargets(),
        // Every image measures 200 by 100, as nothing decodes images here.
        assets: createAssets({
            pick: options.pickImage ?? (async () => null),
            measure: async () => ({ width: 200, height: 100 })
        })
    };
    let nextId = 1;
    const document = createDocument({ id: 'test-document' });
    const app = createApplication({
        currentDocumentId: document.id,
        documents: { [document.id]: document },
        config: {
            arrowKeyStep: options.arrowKeyStep ?? DEFAULT_ARROW_KEY_STEP,
            accessibility: { ...DEFAULT_ACCESSIBILITY_RULES },
            autoSave: options.autoSave ?? false,
            debugMode: false,
            documentsLayout: 'cards',
            documentSize: { ...DEFAULT_DOCUMENT_SIZE, ...options.documentSize },
            errorReport: { ...DEFAULT_ERROR_REPORT },
            panelLayout: readPanelLayout(DEFAULT_PANEL_LAYOUT),
            phoneWidth: DEFAULT_PHONE_WIDTH,
            viewportPresets: structuredClone(DEFAULT_VIEWPORT_PRESETS),
            version: '1.0'
        }
    });
    const store = createAppStore({
        effects,
        initialState: (state) => {
            Object.assign(state, app);
        }
    });

    effects.clipboard.connect(store.actions);
    effects.assets.use(Promise.resolve().then(() => DocumentDatabase.open(indexedDB)));
    effects.assets.connect(store.actions);

    // Initialization is opt-in: normal action tests never register routes or load
    // saved documents. Startup tests can explicitly call store.onInitialize().
    return { store, storage, effects, systemClipboard };
}
