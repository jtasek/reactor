import * as actions from './actions';
import * as effects from './effects';
import * as events from '../events';
import * as tools from '../tools/store';
import * as ui from '../ui';
import { state } from './state';
import { trackDocumentRevisions } from './documentRevision';
import type { Application } from './types';
import type { Events } from '../events/types';
import type { Tools } from '../tools/types';
import type { UI } from '../ui/types';
import { createStore, type Store } from '../store';

export type AppState = Application & {
    events: Events;
    tools: Tools;
    ui: UI;
};

export type AppActions = typeof actions & {
    events: typeof events.actions;
    tools: typeof tools.actions;
    ui: typeof ui.actions;
};

export type AppEffects = typeof effects;

export type Context = Store<AppState, AppActions, AppEffects>;

export type AppStore = Context & { onInitialize: () => Promise<void> };

export const config: {
    state: AppState;
    actions: AppActions;
    effects: AppEffects;
} = {
    state: {
        ...state,
        events: events.state,
        tools: tools.state,
        ui: ui.state
    },
    actions: {
        ...actions,
        events: events.actions,
        tools: tools.actions,
        ui: ui.actions
    },
    effects
};

export function createAppStore(
    options: {
        effects?: Partial<AppEffects>;
        initialState?: (state: AppState) => void;
    } = {}
): AppStore {
    const store = createStore(config, options);
    trackDocumentRevisions(store);

    return Object.assign(store, {
        onInitialize: () => store.actions.onInitialize()
    });
}
