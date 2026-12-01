import {
    chosenTagTones,
    documentModifiedLabel,
    documentTagTone,
    matchesDocument,
    normalizeTags,
    type DocumentListFilters
} from 'src/app/documentList';
import { documentPeople } from 'src/ui/components/DocumentList/documentPeople';

const document = {
    name: 'Checkout flow',
    tags: ['Prototype', 'Client project']
};
const filters: DocumentListFilters = { query: '', tags: [] };

describe('matchesDocument', () => {
    it('searches the name and tags, ignoring case and surrounding query whitespace', () => {
        expect(matchesDocument(document, { ...filters, query: '  FLOW  ' })).toBe(true);
        expect(matchesDocument(document, { ...filters, query: 'client' })).toBe(true);
        expect(matchesDocument(document, { ...filters, query: 'kit' })).toBe(false);
        expect(matchesDocument(document, { ...filters, query: '  ' })).toBe(true);
    });

    it('matches any selected tag, and includes untagged documents when none are selected', () => {
        expect(matchesDocument(document, { ...filters, tags: ['UI kit', 'Client project'] })).toBe(
            true
        );
        expect(matchesDocument(document, { ...filters, tags: ['UI kit'] })).toBe(false);
        expect(matchesDocument({ ...document, tags: [] }, filters)).toBe(true);
    });

    it('matches the same tag across casing and surrounding whitespace in saved documents', () => {
        const selected = { ...filters, tags: [' CLIENT project '] };

        for (const tag of ['Client project', 'client PROJECT', ' Client project ']) {
            expect(matchesDocument({ ...document, tags: [tag] }, selected)).toBe(true);
        }
        expect(matchesDocument({ ...document, tags: ['Client projects'] }, selected)).toBe(false);
    });

    it('requires the query and tag filters to match together', () => {
        const combined: DocumentListFilters = { query: 'checkout', tags: ['Prototype'] };

        expect(matchesDocument(document, combined)).toBe(true);
        expect(matchesDocument({ ...document, name: 'Other' }, combined)).toBe(false);
        expect(matchesDocument({ ...document, tags: [] }, combined)).toBe(false);
    });
});

describe('normalizeTags', () => {
    it('deduplicates trimmed names without changing the first spelling or input array', () => {
        const tags = [' UI kit ', 'ui KIT', '', '  ', 'Prototype', ' prototype '];
        const original = [...tags];

        expect(normalizeTags(tags)).toEqual(['UI kit', 'Prototype']);
        expect(tags).toEqual(original);
    });
});

describe('documentModifiedLabel', () => {
    it('labels local calendar days across midnight and year boundaries', () => {
        const january = new Date(2027, 0, 1, 0, 5);

        expect(documentModifiedLabel(new Date(2027, 0, 1), january)).toBe('Today');
        expect(documentModifiedLabel(new Date(2026, 11, 31, 23, 59), january)).toBe('Yesterday');
        expect(documentModifiedLabel(new Date(2026, 11, 30), january, 'en-US')).toBe(
            'Dec 30, 2026'
        );
    });

    it('formats older dates using the locale, adding the year only when needed', () => {
        const referenceDate = new Date(2026, 9, 13, 12);
        const modified = new Date(2026, 9, 10);

        expect(documentModifiedLabel(modified, referenceDate, 'en-US')).toBe('Oct 10');
        expect(documentModifiedLabel(modified, referenceDate, 'en-GB')).toBe('10 Oct');
        expect(documentModifiedLabel(new Date(2025, 9, 10), referenceDate, 'en-US')).toBe(
            'Oct 10, 2025'
        );
    });
});

describe('documentTagTone', () => {
    it("keeps a tag's tone however other tags change", () => {
        const tone = documentTagTone('Client project');

        expect(documentTagTone(' client PROJECT ')).toBe(tone);
        expect(['Alpha', 'Zeta', 'UI kit'].map(() => documentTagTone('Client project'))).toEqual([
            tone,
            tone,
            tone
        ]);
    });

    it('spreads tags over the palette and uses only its colors', () => {
        const names = [
            'Client project',
            'UI kit',
            'Prototype',
            'Research',
            'Mobile',
            'Draft',
            'Archive',
            'Výzkum',
            '新しい企画',
            'x'.repeat(1000)
        ];
        const tones = names.map((name) => documentTagTone(name));

        expect(new Set(tones).size).toBeGreaterThan(3);
        for (const tone of tones) {
            expect(['red', 'orange', 'yellow', 'green', 'blue', 'purple', 'gray']).toContain(tone);
        }
    });

    it('gives a tag the same automatic tone as before the teal and pink swatches', () => {
        expect(
            ['Client project', 'UI kit', 'Prototype', 'Research', 'Mobile', 'Draft'].map((name) =>
                documentTagTone(name)
            )
        ).toMatchInlineSnapshot(`
          [
            "green",
            "orange",
            "red",
            "red",
            "red",
            "gray",
          ]
        `);
    });
});

describe('chosen tag tones', () => {
    it("uses a chosen tone over the name's", () => {
        const fromName = documentTagTone('Client project');
        const chosen = fromName === 'red' ? 'blue' : 'red';

        expect(documentTagTone(' client PROJECT ', { 'client project': chosen })).toBe(chosen);
    });

    it("takes each tag's tone from the latest edited document that chose one", () => {
        const older = {
            modified: new Date(2026, 9, 1),
            tags: ['UI kit', 'Draft'],
            tagTones: { 'ui kit': 'green', draft: 'gray' } as const
        };
        const newer = {
            modified: new Date(2026, 9, 2),
            tags: ['UI kit'],
            tagTones: { 'ui kit': 'purple', draft: 'red' } as const
        };

        // A tone kept for a tag the document no longer has does not count.
        expect(chosenTagTones([newer, older])).toEqual({ 'ui kit': 'purple', draft: 'gray' });
    });
});

describe('documentPeople', () => {
    it('leaves out the anonymous name recorded signed out', () => {
        expect(
            documentPeople({ author: 'Ada', createdBy: 'Lin', modifiedBy: 'anonymous' })
        ).toEqual(['Ada', 'Lin']);
    });
});
