import type { Context } from 'src/app';

type Listener = Parameters<Context['addMutationListener']>[0];

/**
 * Multiplexes store mutations to listeners added through the returned function
 * so listeners can unsubscribe safely during notification.
 */
export function listenToMutations(instance: Pick<Context, 'addMutationListener'>) {
    const listeners = new Set<Listener>();

    instance.addMutationListener((mutation) => {
        for (const listener of [...listeners]) {
            listener(mutation);
        }
    });

    return (listener: Listener) => {
        listeners.add(listener);

        return () => {
            listeners.delete(listener);
        };
    };
}
