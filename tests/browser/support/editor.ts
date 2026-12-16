import { expect, type Locator, type Page } from '@playwright/test';

type PointerInit = {
    pointerId?: number;
    x: number;
    y: number;
    buttons?: number;
    target?: string;
    pointerType?: 'mouse' | 'pen';
};

/**
 * Dispatches a synthetic pointer event at surface-relative coordinates, on the
 * surface or on a `target` element inside it.
 */
export async function pointer(
    page: Page,
    type: string,
    { pointerId = 1, x, y, buttons, target, pointerType = 'mouse' }: PointerInit
) {
    const surface = page.locator('svg#surface');
    const box = await surface.boundingBox();

    await (target ? surface.locator(target) : surface).dispatchEvent(type, {
        bubbles: true,
        cancelable: true,
        pointerId,
        pointerType,
        isPrimary: pointerId === 1,
        button: 0,
        buttons: buttons ?? (type === 'pointerup' || type === 'pointercancel' ? 0 : 1),
        clientX: box!.x + x,
        clientY: box!.y + y
    });
}

/**
 * Opens every closed row of the Explorer, and the rows inside them: screens and
 * component sources start closed.
 */
export async function expandExplorer(page: Page) {
    const explorer = page.getByRole('region', { name: 'Explorer' });
    const closed = explorer.locator('button[data-open="false"]');

    // The outline draws its rows, or says it is empty, before anything is opened.
    await expect(
        explorer
            .locator('[data-explorer-row]')
            .or(explorer.getByText('Draw a shape or add a page to start.'))
            .first()
    ).toBeAttached();

    for (let count = await closed.count(); count > 0; count = await closed.count()) {
        await closed.first().click({ modifiers: ['Alt'] });
        await expect(closed).not.toHaveCount(count);
    }
}

/**
 * Opens the editor with the drawing tools, plus any other `controls`, shown. With the
 * Explorer, its rows all start open, unless `closedExplorer`. Debug panels open in debug mode.
 */
export async function openEditor(
    page: Page,
    controls: string[] = [],
    {
        closedExplorer = false,
        canvasBacked = false,
        debug = controls.includes('Document Info') || controls.includes('Stats')
    } = {}
) {
    const query = new URLSearchParams();
    if (debug) {
        query.set('debug', 'on');
    }
    if (canvasBacked) {
        query.set('renderer', 'canvas');
    }

    await page.goto(query.size ? `/?${query}` : '/');
    const surface = page.locator('svg#surface');
    // Below the phone width the editor opens behind a notice; tests editing there choose to edit.
    const editAnyway = page.getByRole('button', { name: 'Edit anyway', exact: true });
    await expect(surface.or(editAnyway)).toBeVisible();
    if (await editAnyway.isVisible()) {
        await editAnyway.click();
    }
    await expect(surface).toBeVisible();
    await page.getByRole('button', { name: 'More panels' }).click();

    if (!controls.includes('Inspector')) {
        await page.getByRole('checkbox', { name: 'Inspector', exact: true }).uncheck();
    }
    if (!controls.includes('Explorer')) {
        await page.getByRole('checkbox', { name: 'Explorer', exact: true }).uncheck();
    }
    for (const control of ['Toolbar', ...controls]) {
        await page.getByRole('checkbox', { name: control, exact: true }).check();
    }
    if (controls.includes('Explorer') && !closedExplorer) {
        await expandExplorer(page);
    }
}

export async function selectTool(page: Page, description: string) {
    await page
        .getByRole('list', { name: 'Tools' })
        .getByRole('button', { name: description, exact: true })
        .dispatchEvent('click');
}

export const shapes = (page: Page) => page.locator('svg#surface #shapes > g');
export const handles = (page: Page) => page.locator('svg#surface [data-handle]');

export async function drawRect(
    page: Page,
    from: { x: number; y: number },
    to: { x: number; y: number }
) {
    await selectTool(page, 'Draws a rectangle or square');
    await pointer(page, 'pointerdown', from);
    await pointer(page, 'pointermove', to);
    await pointer(page, 'pointerup', to);
}

export const firstShape = (page: Page) => shapes(page).first();

/** Coordinates remain in canvas space even when a Screen view uses an SVG translation. */
export async function expectPlacedCoordinate(
    locator: Locator,
    attribute: 'x' | 'y' | 'cx' | 'cy',
    expected: string | number
) {
    await expect
        .poll(() =>
            locator.evaluate((element, name) => {
                const view = element.closest('#screen-views > g') as SVGGElement | null;
                const placement = view?.transform.baseVal.consolidate()?.matrix;
                const offset = name === 'x' || name === 'cx' ? placement?.e : placement?.f;

                return Number(element.getAttribute(name)) + (offset ?? 0);
            }, attribute)
        )
        .toBe(Number(expected));
}

/**
 * Runs a command bar command: its button while the bar has room for it, else its
 * row in the bar's More commands menu.
 */
export async function clickCommand(page: Page, name: string) {
    const button = page
        .getByRole('list', { name: 'Commands', exact: true })
        .getByRole('button', { name, exact: true });

    if (await button.isVisible()) {
        await button.click();
        return;
    }
    await page.getByRole('button', { name: 'More commands', exact: true }).click();
    await commandMenuItem(page, name).click();
}

/** `name`'s row in the command bar's More commands menu, once it is open. */
export const commandMenuItem = (page: Page, name: string) =>
    page
        .getByRole('menu', { name: 'More commands' })
        .getByRole('menuitem')
        .or(page.getByRole('menu', { name: 'More commands' }).getByRole('menuitemcheckbox'))
        .filter({ has: page.getByText(name, { exact: true }) });
