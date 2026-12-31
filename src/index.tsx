import React, { FC } from 'react';
import { Shell } from './ui/components/Shell/Shell';
import { config, createAppStore } from './app';
import { StoreProvider } from './store';
import { createRoot } from 'react-dom/client';
import { reportErrors } from './app/services/errorReport';

reportErrors(config.state.config.errorReport);

const store = createAppStore();
void store.onInitialize();

const App: FC = () => (
    <StoreProvider value={store}>
        <Shell />
    </StoreProvider>
);

const container = document.getElementById('app');
const root = createRoot(container!);
// Canvas text is measured in the drawing font, so start once it is ready (or failed).
void document.fonts.load('1em Roboto').finally(() => root.render(<App />));
