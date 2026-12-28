/** The bar and messages around a shared or downloaded prototype. Prototype in the editor has its own. */

const SVG = 'http://www.w3.org/2000/svg';

/** Lucide's `rotate-ccw` and `ellipsis`, drawn here as the runtime bundles no icon library. */
const ICONS = {
    restart: ['M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8', 'M3 3v5h5'],
    more: ['M12 12h.01', 'M19 12h.01', 'M5 12h.01']
};

function icon(name: keyof typeof ICONS) {
    const svg = document.createElementNS(SVG, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('class', 'icon');
    for (const d of ICONS[name]) {
        const path = document.createElementNS(SVG, 'path');
        path.setAttribute('d', d);
        svg.append(path);
    }

    return svg;
}

function button(onClick: () => void, ...content: (string | Node)[]) {
    const element = document.createElement('button');
    element.type = 'button';
    element.append(...content);
    element.addEventListener('click', onClick);

    return element;
}

function picker(
    label: string,
    options: { value: string; name: string }[],
    value: string,
    onChange: (value: string) => void
) {
    const select = document.createElement('select');
    select.setAttribute('aria-label', label);
    for (const { value, name } of options) {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = name;
        select.append(option);
    }
    select.value = value;
    select.addEventListener('change', () => onChange(select.value));

    return select;
}

export interface PlayerBar {
    name: string;
    pages: { id: string; name: string }[];
    page: string;
    onPage(id: string): void;
    onRestart(): void;
    views: string[];
    view: number;
    onView(index: number): void;
    menuOpen: boolean;
    onMenu(open: boolean): void;
    hints: boolean;
    onHints(on: boolean): void;
    reportOpen: boolean;
    /** How many problems the open report lists. */
    problems?: number;
    onReport(): void;
}

/** One slim row: the prototype's name, its pages, Restart, and a menu with the rest. */
export function playerBar(bar: PlayerBar) {
    const nav = document.createElement('nav');
    nav.setAttribute('aria-label', 'Prototype controls');

    const name = document.createElement('strong');
    name.textContent = bar.name;
    name.title = bar.name;

    const page = picker(
        'Page',
        bar.pages.map(({ id, name }) => ({ value: id, name })),
        bar.page,
        bar.onPage
    );

    const restartLabel = document.createElement('span');
    restartLabel.textContent = 'Restart';
    const restart = button(bar.onRestart, icon('restart'), restartLabel);
    restart.setAttribute('aria-label', 'Restart prototype');
    restart.title = 'Restart prototype';

    const more = button(() => bar.onMenu(!bar.menuOpen), icon('more'));
    more.className = 'more';
    more.setAttribute('aria-label', 'More');
    more.title = 'More';
    more.setAttribute('aria-expanded', String(bar.menuOpen));
    more.setAttribute('aria-controls', 'player-menu');

    const menu = document.createElement('div');
    menu.id = 'player-menu';
    menu.setAttribute('role', 'group');
    menu.setAttribute('aria-label', 'More');
    menu.hidden = !bar.menuOpen;

    if (bar.views.length > 1) {
        const label = document.createElement('label');
        label.append(
            'View as',
            picker(
                'Modes and size',
                bar.views.map((view, index) => ({ value: String(index), name: view })),
                String(bar.view),
                (value) => bar.onView(Number(value))
            )
        );
        menu.append(label);
    }

    const hints = document.createElement('input');
    hints.type = 'checkbox';
    hints.checked = bar.hints;
    hints.addEventListener('change', () => bar.onHints(hints.checked));
    const hintsLabel = document.createElement('label');
    hintsLabel.append('Show what can be tapped', hints);

    const report = button(
        bar.onReport,
        bar.problems === undefined ? 'Accessibility' : `Accessibility · ${bar.problems}`
    );
    report.setAttribute('aria-expanded', String(bar.reportOpen));
    report.setAttribute('aria-controls', 'accessibility-report');
    menu.append(hintsLabel, report);
    nav.append(name, page, restart, more, menu);

    return nav;
}

/** A centered message in place of the prototype: what happened, and what to do now. */
export function playerMessage(title: string, text: string, retry = false) {
    const message = document.createElement('div');
    message.className = 'message';
    message.setAttribute('role', 'status');
    const heading = document.createElement('h1');
    heading.textContent = title;
    message.append(heading);
    if (text) {
        const paragraph = document.createElement('p');
        paragraph.textContent = text;
        message.append(paragraph);
    }
    if (retry) {
        message.append(button(() => window.location.reload(), 'Try again'));
    }

    return message;
}

/** How long what can be tapped stays shown after a tap on nothing. */
const HINT_MS = 600;
let hintTimer: ReturnType<typeof setTimeout> | undefined;

/** Outlines what can be tapped for a moment, once a tap does nothing. */
export function showHints(drawing: SVGElement) {
    clearTimeout(hintTimer);
    drawing.dataset.hints = 'true';
    hintTimer = setTimeout(() => delete drawing.dataset.hints, HINT_MS);
}
