import React, { FC, type RefObject, lazy, Suspense, useLayoutEffect, useRef } from 'react';
import { useControls } from 'src/app/hooks';

const ActiveCommandLine = lazy(
    () => import(/* webpackChunkName: "command-palette" */ './ActiveCommandLine')
);

const LOADING_FIELD: React.CSSProperties = {
    position: 'absolute',
    top: '12%',
    left: '50%',
    width: 300,
    marginLeft: -150,
    zIndex: 200
};

/** Takes what is typed while the palette loads, so quick typing is not lost. */
const LoadingField: FC<{ typed: RefObject<string> }> = ({ typed }) => {
    const input = useRef<HTMLInputElement>(null);

    useLayoutEffect(() => {
        const previous = document.activeElement;
        input.current?.focus();

        return () => {
            // The palette takes the focus from here, and gives it back when it closes.
            if (previous instanceof HTMLElement) {
                previous.focus();
            }
        };
    }, []);

    return (
        <input
            ref={input}
            aria-label="Command"
            style={LOADING_FIELD}
            onChange={(event) => (typed.current = event.target.value)}
        />
    );
};

export const ConnectedCommandLine = () => {
    const { commandLine } = useControls();
    const typed = useRef('');

    if (!commandLine.visible) {
        typed.current = '';

        return null;
    }

    return (
        <Suspense fallback={<LoadingField typed={typed} />}>
            <ActiveCommandLine typed={typed} />
        </Suspense>
    );
};

export default ConnectedCommandLine;
