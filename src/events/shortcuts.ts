/** The parts of a key press that shortcuts are matched against. */
export type KeyPress = Pick<KeyboardEvent, 'key' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey'> &
    Partial<Pick<KeyboardEvent, 'code' | 'repeat'>>;

export function parseBinding(binding: string) {
    const lower = binding.trim().toLowerCase();
    // The key itself may be `+`, as in `+` or `mod++`.
    const keyStart = lower.endsWith('+') ? lower.length - 1 : lower.lastIndexOf('+') + 1;

    return {
        key: lower.slice(keyStart),
        modifiers: lower
            .slice(0, Math.max(0, keyStart - 1))
            .split('+')
            .filter(Boolean)
    };
}

function matchesBinding(binding: string, press: KeyPress): boolean {
    const { key, modifiers } = parseBinding(binding);

    // With Alt, a letter also matches its key, as Alt changes the character it types
    // on a Mac. Without it, only the character counts, so every layout keeps its letters.
    const letterKey =
        press.altKey && /^[a-z]$/.test(key) && press.code === `Key${key.toUpperCase()}`;

    // Shift changes what a digit's key types, as `!` for 1, so with Shift the key counts.
    const digitKey =
        modifiers.includes('shift') && /^[0-9]$/.test(key) && press.code === `Digit${key}`;

    if (press.key.toLowerCase() !== key && !letterKey && !digitKey) {
        return false;
    }

    if (modifiers.includes('mod') !== (press.ctrlKey || press.metaKey)) {
        return false;
    }

    if (modifiers.includes('alt') !== press.altKey) {
        return false;
    }

    // A symbol's character already reflects Shift (`+` is Shift+= on many
    // layouts, and digits take Shift on layouts like AZERTY), so Shift is
    // ignored unless the binding asks for Shift explicitly.
    const isSymbol = key.length === 1 && !/[a-z]/.test(key);
    const expectsShift = modifiers.includes('shift');

    return (isSymbol && !expectsShift) || expectsShift === press.shiftKey;
}

/**
 * Whether `press` matches `shortcut`: comma-separated alternatives, each a
 * `+`-joined list of modifiers (`mod` for Ctrl or Cmd, `shift`, `alt`) ending in
 * a key compared with `KeyboardEvent.key`, ignoring case — e.g. `r`, `mod+d`,
 * `mod+shift+g`, `delete,backspace` or `+,=`. Modifiers must match exactly, so
 * `r` does not fire on Ctrl+R.
 */
export function matchesShortcut(shortcut: string, press: KeyPress): boolean {
    return shortcut.split(',').some((binding) => matchesBinding(binding, press));
}
