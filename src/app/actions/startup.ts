import { editorLoaded } from '../editorHelpers';
import type { Command, CommandPlace, CommandScope } from 'src/app/types';
import type { Context } from 'src/app';
import { Tool } from 'src/tools/types';
import { startDocumentSync } from '../services/documentSync';
import { listenToMutations } from '../services/mutations';
import { documentOwner, readAccount } from '../services/accounts';
import { PANEL_LAYOUT_KEY, readPanelLayout } from '../panelLayout';
import { DOCUMENTS_LAYOUT_KEY, readDocumentsLayout } from '../documentList';
import { SMOOTHING_KEY, readSmoothing } from '../smoothingSetting';
import { debugMode } from '../services/debugMode';

export const setEditorReady = ({ state }: Context) => {
    state.editorReady = editorLoaded();
};

const commands: Record<string, Command> = {};
const tools: Record<string, Tool> = {};

const scoped = new Map<CommandScope, Command[]>();

/**
 * Registers a command, in place of one registered under its id before, as a hot
 * update does, which keeps that one's place in the order.
 */
export function registerCommand(command: Command) {
    if (commands[command.id] !== command) {
        commands[command.id] = command;
        scoped.clear();
    }
}

/** The registered commands offered in `place`, in the order they are registered. */
export function commandsIn(place: CommandPlace): Command[] {
    return getCommands().filter(({ places = ['commandBar'] }) => places.includes(place));
}

/** The registered commands that items of `scope` offer in their menus, in menu order. */
export function commandsFor(scope: CommandScope): Command[] {
    const found =
        scoped.get(scope) ??
        getCommands()
            .filter(({ scopes }) => scopes?.includes(scope))
            .sort(
                (a, b) =>
                    (a.menuOrder ?? Number.MAX_SAFE_INTEGER) -
                    (b.menuOrder ?? Number.MAX_SAFE_INTEGER)
            );

    scoped.set(scope, found);

    return found;
}

/** The registered commands: none until the editor page has loaded (`registerEditor`). */
export function getCommands(): Command[] {
    return Object.values(commands);
}

export function getCommand(commandId: string) {
    return commands[commandId];
}

/** Registers a tool, in place of one registered under its id before, keeping its place. */
export function registerTool(tool: Tool) {
    tools[tool.id] = tool;
}

/** The registered tools: none until the editor page has loaded (`registerEditor`). */
export function getTools(): Tool[] {
    return Object.values(tools);
}

export function getTool(toolId: string) {
    return tools[toolId];
}

function registerRoutes(effects: Context['effects'], actions: Context['actions']) {
    effects.initializeRoutes({
        '/': actions.showDesigner,
        '/documents': actions.showDocuments,
        '/variables': actions.showVariables,
        '/data': actions.showData,
        '/flow': actions.showFlow,
        '/prototype': actions.showPrototype,
        '/account': () => actions.showAccount('account'),
        '/login': () => actions.showAccount('login'),
        // The alias shows as /login, keeping the query.
        '/signin': () => effects.redirect(`/login${window.location.search}`),
        '/reset-password': () => actions.showAccount('login'),
        '/sharing': actions.showSharing,
        '/invite': actions.showInvitation,
        '/terms': () => actions.showLegal('terms'),
        '/privacy': () => actions.showLegal('privacy')
    });
}

export const onInitialize = async (context: Context) => {
    const { state, effects, actions } = context;
    const addMutationListener = listenToMutations(context);

    state.config.debugMode = debugMode();
    registerRoutes(effects, actions);
    effects.clipboard.connect(actions);
    effects.assets.connect(actions);
    try {
        state.config.panelLayout = readPanelLayout(effects.loadState(PANEL_LAYOUT_KEY));
    } catch {
        state.config.panelLayout = readPanelLayout(undefined);
    }
    try {
        state.config.documentsLayout = readDocumentsLayout(effects.loadState(DOCUMENTS_LAYOUT_KEY));
    } catch {
        // Cards, as by default, when local storage cannot be read.
    }
    try {
        state.tools.pencilSmoothing = readSmoothing(effects.loadState(SMOOTHING_KEY));
    } catch {
        // The default level, when local storage cannot be read.
    }

    // The documents opened last open while the account is read; the first time, and
    // after signing in or out, the account is read first, as it decides whose open.
    // It is shown with them: a change while the pages first render can miss
    // components that have not subscribed yet.
    const reading = readAccount(effects.accounts);
    const owner = effects.lastOwner() ?? documentOwner(await reading);

    try {
        await startDocumentSync(context, { state, actions, addMutationListener }, owner);
    } catch {
        actions.displayError('Saved documents could not be loaded. Reload the page to try again.');
        actions.setSaveStatus({
            kind: 'notSaving',
            reason: 'Saved documents could not be loaded.'
        });
    } finally {
        state.account = await reading;
        state.loading = false;
    }

    const current = documentOwner(state.account, owner);

    // Signed in or out elsewhere, as by an emailed link, since these documents opened.
    if (effects.shareOwner(current, effects.reloadPage) && current !== owner) {
        effects.reloadPage();

        return;
    }

    const local = effects.localAi();

    if (local === 'always') {
        actions.setAiAvailability('local');
    } else if (state.account.kind === 'signedIn') {
        void effects.api
            .aiAvailable()
            .then((available) =>
                actions.setAiAvailability(
                    available ? 'available' : local === 'withoutServer' ? 'local' : 'unavailable'
                )
            );
    } else if (local === 'withoutServer') {
        actions.setAiAvailability('local');
    }

    // Once startup has ended; an action run while it runs counts as part of it.
    setTimeout(actions.noticeLocalDocuments);
    addMutationListener(({ path, delimiter }) => {
        const [root, documentId, field] = path.split(delimiter);

        // A document was added or removed; checked once the action ends.
        if (root === 'documents' && documentId !== undefined && field === undefined) {
            queueMicrotask(actions.noticeLocalDocuments);
        }
    });
};
