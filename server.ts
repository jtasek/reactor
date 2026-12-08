import { previewConfiguration, previewConfigHandler } from './server/preview.ts';
import path, { dirname } from 'path';
import express from 'express';
import webpack from 'webpack';
import webpackMiddleware from 'webpack-dev-middleware';
import webpackHotMiddleware from 'webpack-hot-middleware';
import { config } from './webpack.config.mjs';
import { fileURLToPath } from 'url';
import { startAccounts } from './server/accounts.ts';
import { browserErrors, createMetrics, metricsRoutes } from './server/metrics.ts';
import { notFound, pageFallback, parsePort } from './server/pages.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const { HOST = 'localhost' } = process.env;
let PORT = 4000;

try {
    PORT = parsePort(process.env.PORT);
} catch (err) {
    console.error((err as Error).message);
    process.exit(1);
}

const PREVIEW = previewConfiguration(process.env);
const app = express();
const compiler = webpack(config);
const metrics = createMetrics();
const accounts = await startAccounts(process.env, { production: false, log: console, metrics });

app.get('/api/preview-config', previewConfigHandler(PREVIEW));
app.use(
    metricsRoutes({
        token: process.env.METRICS_TOKEN,
        metrics,
        prototypes: accounts?.sharedPrototypes,
        firstLinks: accounts?.firstSharedLinks,
        beta: accounts?.betaMeasures,
        feedback: accounts?.feedback
    })
);
app.use(browserErrors({ metrics, log: console }));

// Before any body parser, which would consume the request Better Auth reads.
if (accounts) {
    app.all('/api/auth/*splat', accounts.handler);
    app.use('/api', accounts.api);
}

// Anything else under /api is unknown, including accounts when they are off.
app.all('/api/*splat', (_req, res) => {
    res.status(404).json({ code: 'NOT_FOUND' });
});

const devMiddleware = webpackMiddleware(compiler, {
    publicPath: config.output?.publicPath,
    stats: { colors: true }
});
const hotMiddleware = webpackHotMiddleware(compiler);

app.use(devMiddleware);
app.use(hotMiddleware);

app.use('/icons', express.static(path.join(__dirname, 'static', 'icons')));
app.use('/fonts', express.static(path.join(__dirname, 'static', 'fonts')));
app.use('/styles', express.static(path.join(__dirname, 'static', 'styles')));

// The page webpack builds from src/template.html, as the production build does.
app.use(
    pageFallback((req, res, next) => {
        req.url = '/index.html';
        devMiddleware(req, res, next).catch(next);
    })
);
app.use(notFound);

const server = app.listen(PORT, HOST, () => {
    console.info(`Listening at http://${HOST}:${PORT}`);
});

accounts?.sync.attach(server);

server.on('error', (err) => {
    console.error(err);
    process.exit(1);
});

let shuttingDown = false;
const shutdown = () => {
    if (shuttingDown) {
        return;
    }
    shuttingDown = true;
    // The watching compiler would keep the process running.
    const closed = Promise.all([
        accounts?.sync.close(),
        new Promise((resolve) => devMiddleware.close(resolve))
    ]).catch((err) => {
        console.error(err);
    });

    hotMiddleware.close();
    server.close(() => {
        closed.then(() => accounts?.close()).finally(() => process.exit(0));
    });
    server.closeIdleConnections();
    // Force-exit if connections do not drain in time.
    setTimeout(() => process.exit(1), 10000).unref();
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
