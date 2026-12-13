import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";
import { constants, createWriteStream } from "node:fs";
import {
    type FileHandle,
    mkdir,
    open,
    rename,
    rm,
} from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

import { errorResponse } from "./http/error-response.js";
import type {
    Controller,
    ControllerResponse,
    ErrorBody,
    Middleware,
    RequestContext,
    UploadConfig,
} from "./types.js";

/**
 * Format de l'envoi : le corps de la requête EST le fichier (envoi "brut"),
 * son type est donné par l'en-tête Content-Type. Le fichier n'est jamais
 * chargé en mémoire : il est écrit sur disque au fil de la réception.
 *
 *   curl -X POST --data-binary @photo.png -H "Content-Type: image/png" …
 */

export interface StoredFile {
    /** Nom généré (UUID + extension), à utiliser pour relire le fichier. */
    readonly name: string;
    readonly type: string;
    readonly size: number;
}

export interface Uploads {
    /** Crée le répertoire de stockage. À appeler depuis `onBoot`. */
    init(): Promise<void>;
    /** Contrôleur POST : enregistre le fichier reçu, répond 201 avec StoredFile. */
    readonly save: Controller;
    /**
     * Middleware GET/HEAD : lit le paramètre de route `name` et renvoie le
     * fichier en streaming. Il répond lui-même et n'appelle jamais `next`.
     */
    readonly serve: Middleware;
}

class UploadError extends Error {
    constructor(
        readonly status: number,
        readonly code: string,
        message: string,
    ) {
        super(message);
    }
}

/**
 * Signatures ("magic numbers") des types courants. Le Content-Type est
 * déclaré par le client, donc falsifiable : quand une signature est connue,
 * le début du fichier doit la respecter.
 */
const SIGNATURES: Readonly<
    Record<string, (head: Buffer) => boolean>
> = {
    "image/png": (head) => head.subarray(0, 8).equals(
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    ),
    "image/jpeg": (head) => head.length >= 3
        && head[0] === 0xff
        && head[1] === 0xd8
        && head[2] === 0xff,
    "image/gif": (head) => {
        const start = head.subarray(0, 6).toString("latin1");

        return start === "GIF87a" || start === "GIF89a";
    },
    "image/webp": (head) => head.length >= 12
        && head.subarray(0, 4).toString("latin1") === "RIFF"
        && head.subarray(8, 12).toString("latin1") === "WEBP",
    "application/pdf": (head) =>
        head.subarray(0, 5).toString("latin1") === "%PDF-",
};

const SIGNATURE_BYTES = 12;

const STORED_NAME_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[a-z0-9]{1,10}$/;

function parseContentType(header: string | undefined): string | undefined {
    const type = header?.split(";")[0]?.trim().toLowerCase();

    return type === undefined || type === "" ? undefined : type;
}

function failure(error: UploadError): ControllerResponse {
    const body: ErrorBody = {
        error: { code: error.code, message: error.message, details: [] },
    };

    return { format: "json", status: error.status, data: body };
}

function isInterruptedUpload(error: unknown): boolean {
    const code = errorCode(error);

    return code === "ECONNRESET"
        || code === "ERR_STREAM_PREMATURE_CLOSE"
        || code === "ECONNABORTED";
}

function errorCode(error: unknown): string | undefined {
    if (
        typeof error !== "object"
        || error === null
        || !("code" in error)
        || typeof error.code !== "string"
    ) {
        return undefined;
    }

    return error.code;
}

export function createUploads(config: UploadConfig): Uploads {
    const root = resolve(config.directory);
    const extensionToType = new Map<string, string>();

    for (const [type, extension] of Object.entries(config.allowedTypes)) {
        extensionToType.set(extension, type);
    }

    /**
     * Limite la taille, vérifie la signature, compte les octets.
     * Lever une erreur ici interrompt la lecture de la requête.
     */
    async function* guard(
        source: AsyncIterable<Uint8Array>,
        type: string,
        counter: { size: number },
    ): AsyncGenerator<Buffer> {
        const matchesSignature = SIGNATURES[type];
        let head: Buffer = Buffer.alloc(0);
        let verified = matchesSignature === undefined;

        const verify = (): void => {
            if (matchesSignature !== undefined && !matchesSignature(head)) {
                throw new UploadError(
                    415,
                    "UNSUPPORTED_MEDIA_TYPE",
                    "File content does not match its declared type",
                );
            }
        };

        for await (const chunk of source) {
            counter.size += chunk.byteLength;

            if (counter.size > config.maxFileSizeBytes) {
                throw new UploadError(
                    413,
                    "PAYLOAD_TOO_LARGE",
                    `File exceeds the maximum size of ${
                        String(config.maxFileSizeBytes)
                    } bytes`,
                );
            }

            const buffer = Buffer.from(chunk);

            if (verified) {
                yield buffer;
                continue;
            }

            // On garde les premiers octets jusqu'à pouvoir lire la signature.
            head = Buffer.concat([head, buffer]);

            if (head.length >= SIGNATURE_BYTES) {
                verify();
                verified = true;
                yield head;
            }
        }

        if (counter.size === 0) {
            throw new UploadError(400, "BAD_REQUEST", "File is empty");
        }

        if (!verified) {
            verify();
            yield head;
        }
    }

    const save: Controller = async (context: RequestContext) => {
        const type = parseContentType(context.headers["content-type"]);
        // hasOwn : "constructor" ou "__proto__" ne doivent pas passer pour des types.
        const extension = type !== undefined
            && Object.hasOwn(config.allowedTypes, type)
            ? config.allowedTypes[type]
            : undefined;

        if (type === undefined || extension === undefined) {
            return failure(new UploadError(
                415,
                "UNSUPPORTED_MEDIA_TYPE",
                `Content-Type must be one of: ${
                    Object.keys(config.allowedTypes).join(", ")
                }`,
            ));
        }

        // Refus immédiat, avant de lire un seul octet, quand la taille est annoncée.
        const announced = Number(context.headers["content-length"]);

        if (
            context.headers["content-length"] !== undefined
            && Number.isFinite(announced)
            && announced > config.maxFileSizeBytes
        ) {
            return failure(new UploadError(
                413,
                "PAYLOAD_TOO_LARGE",
                `File exceeds the maximum size of ${
                    String(config.maxFileSizeBytes)
                } bytes`,
            ));
        }

        const name = `${randomUUID()}${extension}`;
        const finalPath = join(root, name);
        // Écrit sous un nom temporaire : un fichier incomplet n'est jamais servi.
        const partialPath = `${finalPath}.part`;
        const counter = { size: 0 };

        try {
            await pipeline(
                Readable.from(guard(context.body, type, counter)),
                createWriteStream(partialPath, { flags: "wx", mode: 0o640 }),
            );
            await rename(partialPath, finalPath);
        } catch (error) {
            await rm(partialPath, { force: true });

            if (error instanceof UploadError) {
                return failure(error);
            }

            if (isInterruptedUpload(error)) {
                return failure(new UploadError(
                    400,
                    "BAD_REQUEST",
                    "Upload was interrupted",
                ));
            }

            throw error;
        }

        const stored: StoredFile = { name, type, size: counter.size };

        return { format: "json", status: 201, data: stored };
    };

    const notFound = (): ReturnType<typeof errorResponse> =>
        errorResponse(404, "NOT_FOUND", "File not found");

    const serve: Middleware = async (context) => {
        const name = context.params["name"];

        // Format strict : un nom généré par save(). Rien d'autre n'est lu,
        // ce qui exclut "..", les séparateurs et les noms de fichiers cachés.
        if (name === undefined || !STORED_NAME_PATTERN.test(name)) {
            return notFound();
        }

        const type = extensionToType.get(name.slice(name.lastIndexOf(".")));

        if (type === undefined) {
            return notFound();
        }

        const path = resolve(root, name);

        // Défense en plus du format : le fichier doit être directement dans le répertoire.
        if (dirname(path) !== root) {
            return notFound();
        }

        let handle: FileHandle;

        try {
            // O_NOFOLLOW : un lien symbolique placé dans le répertoire n'est pas suivi.
            handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
        } catch (error) {
            const code = errorCode(error);

            if (code === "ENOENT" || code === "ELOOP" || code === "EISDIR") {
                return notFound();
            }

            throw error;
        }

        try {
            const stats = await handle.stat();

            if (!stats.isFile()) {
                await handle.close();
                return notFound();
            }

            const headers = {
                "content-type": type,
                "content-length": String(stats.size),
                "content-disposition": "inline",
                "x-content-type-options": "nosniff",
                "content-security-policy": "default-src 'none'; sandbox",
                "cache-control": "private, max-age=3600",
            };

            if (context.method === "HEAD") {
                await handle.close();
                return { status: 200, headers, body: new Uint8Array(0) };
            }

            // Le flux ferme le fichier quand il est lu en entier ou abandonné.
            return {
                status: 200,
                headers,
                body: handle.createReadStream(),
            };
        } catch (error) {
            await handle.close().catch(() => {});
            throw error;
        }
    };

    async function init(): Promise<void> {
        await mkdir(root, { recursive: true, mode: 0o750 });
    }

    return { init, save, serve };
}
