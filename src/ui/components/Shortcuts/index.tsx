import React, { lazy, Suspense } from 'react';
import { useAppState } from 'src/app/hooks';

const ShortcutList = lazy(() => import(/* webpackChunkName: "command-palette" */ './ShortcutList'));

export const Shortcuts = () => {
    const shown = useAppState((state) => state.session.shortcutsShown);

    return shown ? (
        <Suspense fallback={null}>
            <ShortcutList />
        </Suspense>
    ) : null;
};
