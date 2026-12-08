import { betterAuth } from 'better-auth';
import { getMigrations } from 'better-auth/db/migration';
import { toNodeHandler } from 'better-auth/node';
import { magicLink } from 'better-auth/plugins/magic-link';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Mailer } from './mailer.ts';
import type { Db } from './schema.ts';
import { passwordResetURL } from './passwordReset.ts';
import { refreshingPhotoOnly, type KnownUser, type SocialProviders } from './oauth.ts';
import { accountReach, type AccountConnections } from './accountDeletion.ts';
import { LEGAL_VERSION } from '../src/shared/legal.ts';

/** The header that carries the client's address, set only by `authHandler`. */
const CLIENT_ADDRESS = 'x-reactor-client-address';
const PASSWORD_RESET_SECONDS = 60 * 60;
const CLOSING_ENTRY_TTL_MS = 5 * 60 * 1000;

/**
 * Accounts and sessions, stored in the `auth` schema of `db`. People sign up with
 * an email address, confirmed by a link before they can sign in with a password,
 * or sign in with a link sent by email. Sessions are only in the database, so
 * revoking one takes effect at once. Google and GitHub sign-in, when configured,
 * refresh only the account's photo (`refreshingPhotoOnly`). People delete their own
 * account with their password or, without one, from a recent sign-in; `connections`
 * then disconnects them and everyone on the documents deleted with it. Every way of
 * signing up says that it agrees to the Terms and Privacy policy, so each new account
 * records when and to which version (`LEGAL_VERSION`).
 */
export function createAuth({
    db,
    baseURL,
    secret,
    mailer,
    socialProviders = {},
    connections
}: {
    db: Db;
    baseURL: string;
    secret: string;
    mailer: Mailer;
    socialProviders?: SocialProviders;
    connections?: () => AccountConnections;
}) {
    const closing = new Map<
        string,
        {
            close: Awaited<ReturnType<typeof accountReach>>;
            timer: ReturnType<typeof setTimeout>;
        }
    >();
    const auth = betterAuth({
        baseURL,
        basePath: '/api/auth',
        secret,
        socialProviders: refreshingPhotoOnly(socialProviders, {
            byAccount: async (providerId, accountId): Promise<KnownUser | undefined> => {
                const { internalAdapter } = await auth.$context;
                const owner = await internalAdapter.findAccountOwnerByKey({
                    providerId,
                    accountId
                });

                return owner?.kind === 'owned' ? owner.user : undefined;
            },
            byEmail: async (email): Promise<KnownUser | undefined> => {
                const { internalAdapter } = await auth.$context;

                return (await internalAdapter.findUserByEmail(email.toLowerCase()))?.user;
            }
        }),
        database: { db, type: 'postgres', schemaName: 'auth' },
        session: { cookieCache: { enabled: false } },
        user: {
            additionalFields: {
                legalVersion: { type: 'string', required: false, input: false, returned: false },
                legalAcceptedAt: { type: 'date', required: false, input: false, returned: false }
            },
            deleteUser: {
                enabled: true,
                beforeDelete: async (user) => {
                    const previous = closing.get(user.id);
                    if (previous) {
                        clearTimeout(previous.timer);
                    }
                    const close = await accountReach(db, user.id, user.email);
                    const timer = setTimeout(() => {
                        if (closing.get(user.id)?.timer === timer) {
                            closing.delete(user.id);
                        }
                    }, CLOSING_ENTRY_TTL_MS);
                    timer.unref();
                    closing.set(user.id, { close, timer });
                },
                afterDelete: async (user) => {
                    const entry = closing.get(user.id);
                    const open = connections?.();

                    if (entry) {
                        clearTimeout(entry.timer);
                        closing.delete(user.id);
                    }

                    // The account is gone either way; the sync's session check closes what this misses.
                    if (entry) {
                        await entry.close(open).catch(() => undefined);
                    }
                }
            }
        },
        databaseHooks: {
            user: {
                create: {
                    before: async (user) => ({
                        data: { ...user, legalVersion: LEGAL_VERSION, legalAcceptedAt: new Date() }
                    })
                }
            }
        },
        // Both are on in tests too, where Better Auth would otherwise skip them.
        rateLimit: { enabled: true },
        advanced: {
            disableOriginCheck: false,
            // Requests are limited per client, known only from `authHandler`.
            ipAddress: { ipAddressHeaders: [CLIENT_ADDRESS] }
        },
        emailAndPassword: {
            enabled: true,
            requireEmailVerification: true,
            resetPasswordTokenExpiresIn: PASSWORD_RESET_SECONDS,
            revokeSessionsOnPasswordReset: true,
            sendResetPassword: ({ user, token, url }) =>
                mailer.send({
                    to: user.email,
                    subject: 'Reset your Reactor password',
                    text: `Reset your password with this link, valid for one hour:\n\n${passwordResetURL(baseURL, token, url)}\n\nIf you did not request this, you can ignore this email.\n`
                })
        },
        emailVerification: {
            sendOnSignUp: true,
            autoSignInAfterVerification: true,
            sendVerificationEmail: ({ user, url }) =>
                mailer.send({
                    to: user.email,
                    subject: 'Confirm your email address',
                    text: `Confirm your email address to sign in to Reactor:\n\n${url}\n`
                })
        },
        plugins: [
            magicLink({
                sendMagicLink: ({ email, url }) =>
                    mailer.send({
                        to: email,
                        subject: 'Sign in to Reactor',
                        text: `Use this link to sign in to Reactor:\n\n${url}\n`
                    })
            })
        ]
    });

    return auth;
}

export type Auth = ReturnType<typeof createAuth>;

/** Creates or updates the account tables. */
export async function migrateAuth(auth: Auth) {
    const { runMigrations } = await getMigrations(auth.options);

    await runMigrations();
}

/**
 * Handles requests to `/api/auth` in Express, telling Better Auth the client's
 * address as Express resolved it, which follows `trust proxy`. A value the
 * client sent itself is overwritten, so it cannot pick its own rate limit.
 */
export function authHandler(auth: Auth) {
    const handle = toNodeHandler(auth);

    return (req: IncomingMessage & { ip?: string }, res: ServerResponse) => {
        req.headers[CLIENT_ADDRESS] = req.ip ?? req.socket.remoteAddress ?? '';

        return handle(req, res);
    };
}
