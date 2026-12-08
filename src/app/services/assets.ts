import type { AssetSync } from './assetSync';
import type { DocumentDatabase } from './documentDatabase';

/** The largest image taken, in bytes. */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

/** How an image shape's `source` names an asset: `asset:` and the SHA-256 of its bytes. */
const ASSET_PREFIX = 'asset:';

const NOT_AN_IMAGE = 'That file is not a PNG, JPEG, GIF or WebP image of 5 MB or less.';
const NOT_KEPT = 'Images cannot be kept in this browser, so none can be added.';

/** Why an image was not added, in words for the user. */
class ImageRefused extends Error {}

/** An image to draw: the asset it shows and its width over its height. */
export interface ImageToPlace {
    source: string;
    ratio: number;
}

const startsWith = (bytes: Uint8Array, signature: number[], offset = 0) =>
    signature.every((byte, index) => bytes[offset + index] === byte);

const codes = (text: string) => [...text].map((character) => character.charCodeAt(0));

/** The image type the bytes begin as. SVG is not one: opened directly, it could run script. */
function imageType(bytes: Uint8Array): string | null {
    if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
        return 'image/png';
    }

    if (startsWith(bytes, [0xff, 0xd8, 0xff])) {
        return 'image/jpeg';
    }

    if (startsWith(bytes, codes('GIF87a')) || startsWith(bytes, codes('GIF89a'))) {
        return 'image/gif';
    }

    if (startsWith(bytes, codes('RIFF')) && startsWith(bytes, codes('WEBP'), 8)) {
        return 'image/webp';
    }

    return null;
}

/**
 * Reads a file as an image: its type by its content, whatever the file claims,
 * and its name, the SHA-256 of its bytes. Null when it is not an image taken or
 * is over the size limit.
 */
export async function readImage(file: Blob) {
    if (file.size > MAX_IMAGE_BYTES) {
        return null;
    }

    const bytes = new Uint8Array(await file.arrayBuffer());
    const type = imageType(bytes);

    if (!type) {
        return null;
    }

    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    const hash = [...digest].map((byte) => byte.toString(16).padStart(2, '0')).join('');

    return { hash, type, bytes };
}

/** Asks for an image file; null when none is chosen. */
function pickFile(): Promise<Blob | null> {
    return new Promise((resolve) => {
        const input = document.createElement('input');

        input.type = 'file';
        input.accept = 'image/png,image/jpeg,image/gif,image/webp';
        input.onchange = () => resolve(input.files?.[0] ?? null);
        input.oncancel = () => resolve(null);
        input.click();
    });
}

/** An image's size in pixels. */
async function measureImage(image: Blob) {
    const bitmap = await createImageBitmap(image);
    const size = { width: bitmap.width, height: bitmap.height };

    bitmap.close();

    return size;
}

/** The root actions that apply a picked image. */
interface AssetActions {
    tools: {
        setImageToPlace: (image: ImageToPlace) => void;
        activateTool: (toolId: string) => void;
    };
    displayError: (message: string) => void;
}

/**
 * Images kept in the browser's database, for the documents that show them. An
 * image shape names its image `asset:<hash>`; image data never goes into a
 * document.
 */
export function createAssets({ pick = pickFile, measure = measureImage } = {}) {
    let database: Promise<DocumentDatabase | undefined> = Promise.resolve(undefined);
    let actions: AssetActions | undefined;
    let sync: AssetSync | undefined;
    const urls = new Map<string, Promise<string | undefined>>();
    const objectUrls = new Set<string>();
    let generation = 0;

    const revokeAll = () => {
        objectUrls.forEach((createdUrl) => URL.revokeObjectURL(createdUrl));
        objectUrls.clear();
    };

    /** Bytes from this browser or the document's authorized asset sync, never an external URL. */
    const read = async (hash: string, documentId?: string) => {
        const opened = await database;

        return (await opened?.asset(hash)) ?? sync?.download(documentId, hash, opened);
    };

    /** Keeps a file as an image to draw; throws `ImageRefused` saying why it cannot. */
    const add = async (file: Blob): Promise<ImageToPlace> => {
        const opened = await database;

        // Hashing needs a secure page: HTTPS, or localhost.
        if (!opened || !globalThis.crypto?.subtle) {
            throw new ImageRefused(NOT_KEPT);
        }

        const image = await readImage(file);
        const size =
            image &&
            (await measure(new Blob([image.bytes], { type: image.type })).catch(() => null));

        if (!image || !size || !(size.width > 0 && size.height > 0)) {
            throw new ImageRefused(NOT_AN_IMAGE);
        }

        await opened.putAsset(image).catch(() => {
            throw new ImageRefused(NOT_KEPT);
        });

        return { source: `${ASSET_PREFIX}${image.hash}`, ratio: size.width / size.height };
    };

    return {
        /** Keeps images in `opened`, the database of the documents shown. */
        use(opened: Promise<DocumentDatabase | undefined> | DocumentDatabase | undefined) {
            // A database that cannot be opened keeps no images.
            database = Promise.resolve(opened).catch(() => undefined);
            generation++;
            revokeAll();
            urls.clear();
        },

        connect(root: AssetActions) {
            actions = root;
        },

        /** Fetches images this browser lacks through the server's `next` sync once signed in. */
        useSync(next: AssetSync) {
            sync = next;
        },

        add,
        read,

        /**
         * Asks for an image and makes it the one the image tool draws. Without
         * one the select tool takes over, with a notice saying why a file was
         * not taken.
         */
        async pickImage() {
            const file = await pick();

            if (!file) {
                actions?.tools.activateTool('select');

                return;
            }

            try {
                actions?.tools.setImageToPlace(await add(file));
            } catch (error) {
                actions?.displayError(error instanceof ImageRefused ? error.message : NOT_KEPT);
                actions?.tools.activateTool('select');
            }
        },

        /**
         * An address the browser can show an image shape's `source` from: one
         * made from the kept bytes for an asset, else from the server's for
         * `documentId`, none when neither has it, and the source itself for
         * anything else.
         */
        url(source: string, documentId?: string): Promise<string | undefined> {
            if (!source.startsWith(ASSET_PREFIX)) {
                return Promise.resolve(source);
            }

            const hash = source.slice(ASSET_PREFIX.length);
            const known = urls.get(hash);

            if (known) {
                return known;
            }

            const currentGeneration = generation;
            const created = read(hash, documentId)
                .then((asset) => {
                    if (!asset) {
                        return undefined;
                    }
                    const createdUrl = URL.createObjectURL(
                        new Blob([asset.bytes], { type: asset.type })
                    );
                    if (currentGeneration !== generation) {
                        URL.revokeObjectURL(createdUrl);

                        return undefined;
                    }
                    objectUrls.add(createdUrl);

                    return createdUrl;
                })
                .catch(() => undefined);

            urls.set(hash, created);
            // An image not kept yet may arrive later, so only what was found is remembered.
            void created.then((resolved) => {
                if (!resolved && urls.get(hash) === created) {
                    urls.delete(hash);
                }
            });

            return created;
        }
    };
}

export const assets = createAssets();
