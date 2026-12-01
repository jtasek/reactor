import { loadState, saveState } from '../services/localStorage';

describe('local storage boundary', () => {
    const storage = new Map<string, string>();
    const getItem = vi.fn((key: string) => storage.get(key) ?? null);
    const setItem = vi.fn((key: string, value: string) => {
        storage.set(key, value);
    });

    beforeEach(() => {
        storage.clear();
        getItem.mockClear();
        setItem.mockClear();

        vi.stubGlobal('localStorage', {
            getItem,
            setItem,
            key: (index: number) => [...storage.keys()][index] ?? null,
            get length() {
                return storage.size;
            }
        });
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it('distinguishes a missing key from a stored null payload', () => {
        expect(loadState('reactor')).toBeUndefined();

        storage.set('reactor', 'null');

        expect(loadState('reactor')).toBeNull();
    });

    it('reports malformed JSON instead of hiding it as empty storage', () => {
        storage.set('reactor', '{invalid');

        expect(() => loadState('reactor')).toThrow();
        expect(storage.get('reactor')).toBe('{invalid');
    });

    it('propagates storage access and quota failures', () => {
        getItem.mockImplementationOnce(() => {
            throw new Error('Storage unavailable');
        });

        expect(() => loadState('reactor')).toThrow('Storage unavailable');

        setItem.mockImplementationOnce(() => {
            throw new Error('Quota exceeded');
        });

        expect(() => saveState('reactor', {})).toThrow('Quota exceeded');
        expect(storage.has('reactor')).toBe(false);
    });
});
