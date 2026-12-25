import { editorLoaded, subscribeToEditorHelpers } from '../editorHelpers';
import React, { FC, Suspense, lazy, useEffect, useLayoutEffect, useSyncExternalStore } from 'react';
import { useAccount, useActions, useCurrentPage, useLoading } from '../hooks';
import { useClipboardDriver } from 'src/events/drivers/useClipboardDriver';
import { useKeyboardDriver } from 'src/events/drivers/useKeyboardDriver';
import { usePreventNativePinchZoom } from './usePreventNativePinchZoom';
import { Notification } from './Notification';

/** The editor page, with the commands and tools it registers; a second load reuses the first. */
const loadDesigner = () => import('../../pages/Designer');

const Designer = lazy(() => loadDesigner().then((module) => ({ default: module.Designer })));
const Account = lazy(() =>
    import('../../pages/Account').then((module) => ({ default: module.Account }))
);
const Legal = lazy(() => import('../../pages/Legal').then((module) => ({ default: module.Legal })));
const LegalAgreement = lazy(() =>
    import('../../pages/LegalAgreement').then((module) => ({ default: module.LegalAgreement }))
);
const Documents = lazy(() =>
    import('../../pages/Documents').then((module) => ({ default: module.Documents }))
);
const Variables = lazy(() =>
    import('../../pages/Variables').then((module) => ({ default: module.VariablesPage }))
);
const Data = lazy(() =>
    import('../../pages/Data').then((module) => ({ default: module.DataPage }))
);

const Flow = lazy(() =>
    import(/* webpackChunkName: "flow" */ '../../pages/Flow').then((module) => ({
        default: module.FlowPage
    }))
);

const Prototype = lazy(() =>
    import(/* webpackChunkName: "prototype" */ '../../pages/Prototype').then((module) => ({
        default: module.PrototypePage
    }))
);

const Sharing = lazy(() =>
    import('../../pages/Sharing').then((module) => ({ default: module.Sharing }))
);
const Invitation = lazy(() =>
    import('../../pages/Invitation').then((module) => ({ default: module.Invitation }))
);

/** Apart from the Shell: whether the editor takes input changes with every press. */
const ClipboardDriver: FC = () => {
    useClipboardDriver();

    return null;
};

export const Shell: FC = () => {
    useKeyboardDriver();
    usePreventNativePinchZoom();

    const ready = useSyncExternalStore(subscribeToEditorHelpers, editorLoaded);
    const { setEditorReady } = useActions();
    useLayoutEffect(() => {
        setEditorReady();
    }, [ready, setEditorReady]);

    const currentPage = useCurrentPage();
    const loading = useLoading();
    const account = useAccount();
    const legal = currentPage === 'terms' || currentPage === 'privacy';

    // The editor's code downloads while the documents load, rather than after them.
    useEffect(() => {
        if (currentPage === 'designer') {
            void loadDesigner();
        }
    }, [currentPage]);

    return (
        <>
            <ClipboardDriver />
            <Notification />
            {!loading && (
                <Suspense fallback={null}>
                    {currentPage === 'designer' && <Designer />}
                    {currentPage === 'documents' && <Documents />}
                    {currentPage === 'variables' && <Variables />}
                    {currentPage === 'data' && <Data />}
                    {currentPage === 'flow' && <Flow />}
                    {currentPage === 'prototype' && <Prototype />}
                    {(currentPage === 'account' || currentPage === 'login') && (
                        <Account login={currentPage === 'login'} />
                    )}
                    {legal && <Legal page={currentPage} />}
                    {currentPage === 'sharing' && <Sharing />}
                    {currentPage === 'invitation' && <Invitation />}
                </Suspense>
            )}
            {!loading && account.kind === 'signedIn' && !legal && (
                <Suspense fallback={null}>
                    <LegalAgreement owner={account.id} />
                </Suspense>
            )}
        </>
    );
};
