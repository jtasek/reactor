import { expect, test, type Locator, type Page } from '@playwright/test';
import { serializePersistedState } from 'src/app/services/documentStorage';
import { automaticLayoutsPrototype } from '../support/automaticScreenLayouts';

async function openPage(page: Page, path: string, signedIn = true, longName = false) {
    const document = automaticLayoutsPrototype();
    document.name = longName ? 'A very long document name '.repeat(12) : 'Forms starter';
    const saved = serializePersistedState({
        currentDocumentId: document.id,
        documents: { [document.id]: document }
    });
    await page.addInitScript((raw) => localStorage.setItem('reactor', raw), JSON.stringify(saved));
    await page.route('**/api/auth/get-session', (route) =>
        route.fulfill({
            json: signedIn
                ? {
                      user: {
                          id: 'ada',
                          name: 'Alexandra Morgan',
                          email: 'ada@example.com',
                          image: null
                      }
                  }
                : null
        })
    );
    await page.route('**/api/workspaces', (route) => route.fulfill({ json: [] }));
    await page.route('**/api/ai', (route) => route.fulfill({ json: { available: false } }));
    await page.goto(path);
    if (path === '/documents') {
        await expect(
            page.getByRole('link', { name: signedIn ? 'Alexandra Morgan' : 'Sign in', exact: true })
        ).toBeVisible();
    }
}

/** Check actual visible content, including text that could overflow its grid track. */
async function expectReadableHeader(page: Page) {
    const header = page.locator('header').first();
    await expect(header).toBeVisible();
    const problems = await header.evaluate((element) => {
        const tolerance = 0.5;
        const box = element.getBoundingClientRect();
        const parts = [
            ...new Set([element.children[1], ...element.querySelectorAll('a, button, h1')])
        ]
            .map((node) => ({
                node,
                box: node.getBoundingClientRect(),
                name: node.textContent?.trim() || node.getAttribute('aria-label') || node.tagName
            }))
            .filter(
                ({ node, box }) =>
                    box.width > 0 &&
                    box.height > 0 &&
                    getComputedStyle(node).visibility !== 'hidden'
            );
        const outside = parts
            .filter(
                (part) =>
                    part.box.left < box.left - tolerance || part.box.right > box.right + tolerance
            )
            .map((part) => `${part.name} extends outside the header`);
        const overlaps = parts.flatMap((first, index) =>
            parts
                .slice(index + 1)
                .filter(
                    (second) =>
                        !first.node.contains(second.node) &&
                        !second.node.contains(first.node) &&
                        Math.min(first.box.right, second.box.right) -
                            Math.max(first.box.left, second.box.left) >
                            tolerance &&
                        Math.min(first.box.bottom, second.box.bottom) -
                            Math.max(first.box.top, second.box.top) >
                            tolerance
                )
                .map((second) => `${first.name} overlaps ${second.name}`)
        );
        const obscured = parts
            .filter(({ node, box }) => {
                if (!node.matches('a, button:enabled')) {
                    return false;
                }
                const hit = document.elementFromPoint(
                    box.x + box.width / 2,
                    box.y + box.height / 2
                );

                return !hit || !node.contains(hit);
            })
            .map((part) => `${part.name} cannot be clicked at its centre`);

        return [...outside, ...overlaps, ...obscured];
    });
    expect(problems).toEqual([]);
}

for (const width of [701, 601, 650, 768, 820, 1024, 1440, 390, 320]) {
    test(`Documents header remains readable and clickable at ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        await openPage(page, '/documents');
        await expectReadableHeader(page);
        await page.screenshot({ path: `test-results/page-bar-documents-${width}.png` });
        await page.getByRole('button', { name: 'Templates', exact: true }).click();
        await expect(page.getByRole('dialog')).toBeVisible();
    });
}

test('the Prototype rail keeps its own button style and leaves page text uncovered', async ({
    page
}) => {
    await page.setViewportSize({ width: 1024, height: 800 });
    await openPage(page, '/prototype');
    const rail = page.getByRole('navigation', { name: 'Application' });
    const feedback = rail.getByRole('button', { name: 'Send feedback' });
    await expect(feedback).toHaveCSS('border-top-width', '0px');
    await expect(feedback).toHaveCSS('padding-left', '0px');

    const notice = page.getByText('Create a page on the canvas to start a prototype.');
    const railBox = (await rail.boundingBox())!;
    const textLeft = await notice.evaluate((element) => {
        const range = document.createRange();
        range.selectNodeContents(element);
        return range.getBoundingClientRect().left;
    });
    expect(textLeft).toBeGreaterThanOrEqual(railBox.x + railBox.width);
});

test('Documents header accommodates long document names and signed-out actions', async ({
    page
}) => {
    await page.setViewportSize({ width: 701, height: 900 });
    await openPage(page, '/documents', false, true);
    await expectReadableHeader(page);
    await expect(page.getByRole('link', { name: /^Canvas, back to A very long/ })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Documents', exact: true })).toBeVisible();
});

for (const path of ['/flow', '/prototype', '/variables', '/data', '/login']) {
    test(`${path} keeps its shared header readable`, async ({ page }) => {
        await openPage(page, path, false, true);
        for (const width of [701, 1024, 390]) {
            await page.setViewportSize({ width, height: 900 });
            await expectReadableHeader(page);
        }
    });
}

const OPAQUE_COLOR_PATTERN = /^(rgb\([^/]+\)|color\(srgb [^/]+\))$/;

function readSurface(control: Locator) {
    return control.evaluate((element) => {
        const { backgroundColor, backdropFilter } = getComputedStyle(element);

        return { backgroundColor, backdropFilter };
    });
}

test('the rail lists the same pages in the same order on Canvas, Flow, Prototype, Variables and Data', async ({
    page
}) => {
    const pages = ['Documents', 'Canvas', 'Open flow', 'Open prototype'];
    const rail = page.getByRole('navigation', { name: 'Application' });
    await openPage(page, '/');

    for (const [path, current] of [
        ['/', 'Canvas'],
        ['/flow', 'Open flow'],
        ['/prototype', 'Open prototype'],
        ['/variables', 'Variables'],
        ['/data', 'Data']
    ]) {
        if (path !== '/') {
            await page.goto(path);
        }

        const links = rail.getByRole('link');
        await expect(links.first()).toBeVisible();
        const names = await links.evaluateAll((items) =>
            items.map((item) => item.getAttribute('aria-label'))
        );
        expect(names.slice(0, pages.length)).toEqual(pages);
        expect(names.slice(-2)).toEqual(['Variables', 'Data']);
        await expect(rail.locator('[aria-current="page"]')).toHaveAccessibleName(current);
    }
});

test('floating controls share the Canvas glass and respect reduced transparency', async ({
    page,
    browserName
}) => {
    test.skip(browserName !== 'chromium', 'Transparency emulation requires Chromium.');

    const session = await page.context().newCDPSession(page);
    const setReducedTransparency = (value: 'no-preference' | 'reduce') =>
        session.send('Emulation.setEmulatedMedia', {
            features: [{ name: 'prefers-reduced-transparency', value }]
        });

    await openPage(page, '/', false);
    const rail = page.getByRole('navigation', { name: 'Application' });
    const glass = await readSurface(rail);
    expect(glass.backdropFilter).not.toBe('none');

    await setReducedTransparency('reduce');
    const solid = await readSurface(rail);
    expect(solid.backdropFilter).toBe('none');
    expect(solid.backgroundColor).not.toBe(glass.backgroundColor);

    const expectGlassAndSolid = async (...controls: Locator[]) => {
        await setReducedTransparency('no-preference');
        for (const control of controls) {
            await expect.poll(() => readSurface(control)).toEqual(glass);
        }

        await setReducedTransparency('reduce');
        for (const control of controls) {
            await expect.poll(() => readSurface(control)).toEqual(solid);
        }
    };

    await page.getByRole('button', { name: /^Zoom \d+%/ }).click();
    await expectGlassAndSolid(
        page.getByRole('list', { name: 'Commands', exact: true }).locator('..'),
        page.getByRole('list', { name: 'Tools' }),
        page.getByRole('group', { name: 'Canvas zoom' }),
        page.locator('[data-panel="explorer"]'),
        page.locator('[popover]:popover-open'),
        page.locator('#status-save').locator('..')
    );
    await page.keyboard.press('Escape');

    const header = page.locator('header').first();
    const back = header.getByRole('link', { name: 'Back to canvas' });
    const expectDetachedHeader = async () => {
        await expect(header).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
        await expect(header).toHaveCSS('backdrop-filter', 'none');
        await expect(header).toHaveCSS('box-shadow', 'none');
        await expect(back).not.toHaveCSS('box-shadow', 'none');
    };

    const expectNavigationRail = async (activeLinkName: string) => {
        const nav = page.getByRole('navigation', { name: 'Application' });
        await expect(nav).toBeVisible();
        await expect(nav.getByRole('link', { name: activeLinkName })).toHaveAttribute(
            'aria-current',
            'page'
        );
        await expect(nav.getByRole('link', { name: 'Canvas' })).toBeVisible();
        await expect(nav.getByRole('button', { name: 'Explorer' })).toHaveCount(0);

        const navBox = (await nav.boundingBox())!;
        const headerBox = (await header.boundingBox())!;
        expect(headerBox.y).toBe(navBox.y);
        expect(headerBox.x).toBeGreaterThanOrEqual(navBox.x + navBox.width);

        return { nav, headerY: headerBox.y };
    };

    await page.goto('/flow');
    const { nav: flowRail, headerY: flowHeaderY } = await expectNavigationRail('Open flow');

    const flowZoom = page.getByRole('group', { name: 'Flow zoom' });
    await flowZoom.getByRole('button', { name: /^Zoom \d+%/ }).click();
    await expectGlassAndSolid(
        flowRail,
        back,
        header.getByRole('button', { name: 'Add interaction' }),
        header.getByRole('button', { name: 'Undo' }),
        header.getByRole('button', { name: 'Redo' }),
        header.getByRole('button', { name: 'No problems' }),
        flowZoom,
        page.locator('[popover]:popover-open')
    );
    await page.keyboard.press('Escape');

    await expectDetachedHeader();
    const history = header.getByRole('group', { name: 'Document history' });
    await expect(history).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    const undo = await history.getByRole('button', { name: 'Undo' }).boundingBox();
    const redo = await history.getByRole('button', { name: 'Redo' }).boundingBox();
    expect(redo!.x).toBeGreaterThan(undo!.x + undo!.width);

    await page.goto('/prototype');
    const { nav: prototypeRail, headerY: prototypeHeaderY } =
        await expectNavigationRail('Open prototype');
    expect(prototypeHeaderY).toBe(flowHeaderY);

    const device = page.getByRole('button', { name: 'Device', exact: true });
    await device.press('Enter');
    await expectGlassAndSolid(
        prototypeRail,
        back,
        header.getByRole('button', { name: 'Prototype settings' }),
        header.getByRole('button', { name: 'Download prototype' }),
        header.getByRole('button', { name: 'Accessibility' }),
        header.getByRole('button', { name: 'Sign in to share' }),
        device,
        page.getByRole('button', { name: 'Restart prototype' }),
        page.getByRole('combobox', { name: 'Page', exact: true }),
        page.getByRole('dialog', { name: 'Device' })
    );
    await page.keyboard.press('Escape');
    await expect(device).toBeFocused();
    await expectDetachedHeader();

    await device.hover();
    const hovered = await readSurface(device);
    expect(hovered.backdropFilter).toBe('none');
    expect(hovered.backgroundColor).toMatch(OPAQUE_COLOR_PATTERN);

    for (const [path, activeLink] of [
        ['/variables', 'Variables'],
        ['/data', 'Data']
    ]) {
        await page.goto(path);
        const { nav, headerY } = await expectNavigationRail(activeLink);
        expect(headerY).toBe(flowHeaderY);
        await expectGlassAndSolid(
            nav,
            back,
            header.getByRole('button', { name: 'Undo' }),
            header.getByRole('button', { name: 'Redo' })
        );
        await expectDetachedHeader();
    }
});

for (const path of ['/variables', '/data']) {
    test(`${path} shows the save status in the bottom left corner`, async ({ page }) => {
        await openPage(page, path, false);
        const status = page.getByRole('status').filter({ hasText: /^Saved$/ });
        for (const width of [1280, 390]) {
            await page.setViewportSize({ width, height: 800 });
            await expect(status).toBeInViewport({ ratio: 1 });
            const box = (await status.boundingBox())!;
            expect(box.x).toBeLessThanOrEqual(8);
            expect(box.y + box.height).toBeGreaterThanOrEqual(792);
        }
    });
}
