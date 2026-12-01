import React, { Suspense, lazy } from 'react';
import { useAppState } from 'src/app/hooks';

const LoadedIncompatibleDocuments = lazy(() =>
    import(/* webpackChunkName: "document-history" */ './IncompatibleDocuments').then((module) => ({
        default: module.IncompatibleDocuments
    }))
);

/**
 * Signed out, asks what to do with saved documents the editor can no longer open.
 * Its code shares the document history's chunk, as neither is needed to start.
 */
export const IncompatibleDocuments = () => {
    const ready = useAppState((state) => !state.loading && state.account.kind !== 'signedIn');

    return ready ? (
        <Suspense fallback={null}>
            <LoadedIncompatibleDocuments />
        </Suspense>
    ) : null;
};
