const keywords = ['currentColor', 'transparent', 'inherit', 'none', '/^color-mix\\(/'];

export default {
    plugins: ['stylelint-declaration-strict-value'],
    rules: {
        'scale-unlimited/declaration-strict-value': [
            ['/color$/', 'fill', 'stroke', 'background', 'font-size', '/radius$/'],
            {
                ignoreFunctions: false,
                ignoreValues: {
                    '/color$/': keywords,
                    fill: keywords,
                    stroke: keywords,
                    background: keywords,
                    'font-size': keywords,
                    '/radius$/': ['inherit', '0', '50%', '/^calc\\(var\\(--radius-/']
                }
            }
        ],
        'declaration-property-value-allowed-list': {
            'box-shadow': [
                'none',
                '/^var\\(--(shadow-(sm|md|lg)|edge|edge-inset|device-frame)\\)$/'
            ],
            'backdrop-filter': ['none', 'var(--glass-filter)']
        }
    }
};
