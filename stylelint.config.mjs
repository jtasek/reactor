const keywords = ['currentColor', 'transparent', 'inherit', 'none', '/^color-mix\\(/'];

export default {
    plugins: ['stylelint-declaration-strict-value'],
    rules: {
        'scale-unlimited/declaration-strict-value': [
            ['/color$/', 'fill', 'stroke', 'background', 'box-shadow', 'font-size', '/radius$/'],
            {
                ignoreFunctions: false,
                ignoreValues: {
                    '/color$/': keywords,
                    fill: keywords,
                    stroke: keywords,
                    background: keywords,
                    'box-shadow': keywords,
                    'font-size': keywords,
                    '/radius$/': ['inherit', '0', '50%', '/^calc\\(var\\(--radius-/']
                }
            }
        ]
    }
};
