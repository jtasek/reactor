import { isIsoDate } from 'src/shared/conditions';

/** A date picker shows any other text as empty, so such a value keeps a text field until fixed. */
export const dateInputProps = (value: string) =>
    value && !isIsoDate(value)
        ? { type: 'text' as const }
        : { type: 'date' as const, max: '9999-12-31' };
