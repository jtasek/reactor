import React, { Suspense, lazy, useEffect } from 'react';
import { useActions, useAppState } from 'src/app/hooks';
import { markStarted, takeOpenAfterSignIn, useStarted } from 'src/app/firstRun';

/**
 * A document whose sharing asked to sign in opens again once it has moved into the
 * account; `onReopened` then runs with its id.
 */
export function useOpenAfterSignIn(onReopened?: (documentId: string) => void) {
    const { openDocument } = useActions();
    const { documentId, signedIn, documentsIds } = useAppState((state) => ({
        documentId: state.currentDocumentId,
        signedIn: state.account.kind === 'signedIn',
        documentsIds: state.documentsIds
    }));

    useEffect(() => {
        if (!signedIn) {
            return;
        }

        const reopened = takeOpenAfterSignIn((id) => documentsIds.includes(id));

        if (reopened && reopened !== documentId) {
            openDocument(reopened);
        }

        if (reopened) {
            onReopened?.(reopened);
        }
    }, [signedIn, documentsIds, documentId, openDocument, onReopened]);
}

const StartPanel = lazy(() => import(/* webpackChunkName: "starter-templates" */ './StartPanel'));

/**
 * The editor's first-run path: until the person has started a document on this device,
 * starter templates on an empty canvas.
 */
export function FirstRun() {
    const started = useStarted();
    const { empty, drawing, documentsIds } = useAppState((state) => ({
        empty:
            state.currentDocument.shapesIds.length === 0 &&
            state.currentDocument.framesIds.length === 0 &&
            state.currentDocument.componentsIds.length === 0,
        drawing: state.tools.activeToolsIds[0] !== 'select',
        documentsIds: state.documentsIds
    }));

    useOpenAfterSignIn();

    // Drawing, a document with content, or more documents than the one a first visit
    // makes, mean the person has started without a template.
    const several = documentsIds.length > 1;
    useEffect(() => {
        if (!started && (!empty || drawing || several)) {
            markStarted();
        }
    }, [started, empty, drawing, several]);

    if (!started && empty && !drawing && !several) {
        return (
            <Suspense fallback={null}>
                <StartPanel onBlank={markStarted} />
            </Suspense>
        );
    }

    return null;
}
