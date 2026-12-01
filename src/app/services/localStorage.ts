/** Only a missing key returns undefined; read failures propagate to the UI. */
export const loadState = (key: string): unknown => {
    const value = localStorage.getItem(key);

    return value === null ? undefined : JSON.parse(value);
};

export const saveState = (key: string, state: unknown): void => {
    localStorage.setItem(key, JSON.stringify(state));
};

export const removeState = (key: string): void => {
    localStorage.removeItem(key);
};
