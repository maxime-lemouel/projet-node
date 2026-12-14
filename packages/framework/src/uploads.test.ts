import { mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createKernel, type Kernel } from "./kernel.js";
import { Route } from "./router.js";
import type {
    FrameworkConfig,
    Next,
    RequestContext,
    RunChain,
    UploadConfig,
} from "./types.js";
import { createUploads, type StoredFile, type Uploads } from "./uploads.js";

const PNG = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.from("fake png body"),
]);
const PDF = Buffer.from("%PDF-1.7 fake");

const runChain: RunChain = (middlewares, context, final) =>
    middlewares.reduceRight<Next>(
        (downstream, middleware) => (c) => middleware(c, downstream),
        final,
    )(context);

let directory: string;
let uploads: Uploads;
let kernel: Kernel;
let base: string;

async function setup(overrides: Partial<UploadConfig> = {}): Promise<void> {
    const config: UploadConfig = {
        directory,
        maxFileSizeBytes: 1024,
        allowedTypes: {
            "image/png": ".png",
            "application/pdf": ".pdf",
            "text/plain": ".txt",
        },
        ...overrides,
    };

    uploads = createUploads(config);
    Route.post("/files", uploads.save).name("files.store");
    Route.get("/files/{name}", () => Promise.reject(new Error("unreachable")))
        .middleware(uploads.serve)
        .name("files.show");
    // HEAD n'est jamais ajouté automatiquement : on le déclare.
    Route.head("/files/{name}", () => Promise.reject(new Error("unreachable")))
        .middleware(uploads.serve);

    const frameworkConfig: FrameworkConfig = {
        server: {
            host: "127.0.0.1",
            port: 0,
            shutdownTimeoutMs: 250,
            trustProxy: false,
        },
        routing: { defaultVersion: "v1" },
        uploads: config,
    };

    kernel = createKernel({
        config: frameworkConfig,
        runChain,
        serialize: (response) => Promise.resolve({
            status: response.status ?? 200,
            headers: { "content-type": "application/json" },
            body: new TextEncoder().encode(JSON.stringify(response.data)),
        }),
        onBoot: () => uploads.init(),
    });
    await kernel.boot();

    const address = await kernel.start();

    base = `http://127.0.0.1:${String(address.port)}/v1/files`;
}

function rawContext(
    headers: Readonly<Record<string, string>>,
    body: AsyncIterable<Uint8Array>,
): RequestContext {
    return {
        method: "POST",
        url: new URL(base),
        headers,
        params: {},
        query: new URLSearchParams(),
        ip: "127.0.0.1",
        routeName: "files.store",
        version: "v1",
        body,
    };
}

function upload(
    body: Buffer | string,
    type: string | undefined,
): Promise<Response> {
    return fetch(base, {
        method: "POST",
        headers: type === undefined ? {} : { "content-type": type },
        body: typeof body === "string" ? body : new Uint8Array(body),
    });
}

async function storedFile(response: Response): Promise<StoredFile> {
    const value: unknown = await response.json();

    if (
        typeof value !== "object"
        || value === null
        || !("name" in value)
        || typeof value.name !== "string"
        || !("type" in value)
        || typeof value.type !== "string"
        || !("size" in value)
        || typeof value.size !== "number"
    ) {
        throw new Error("Expected stored file metadata");
    }

    return {
        name: value.name,
        type: value.type,
        size: value.size,
    };
}

beforeEach(async () => {
    directory = join(await mkdtemp(join(tmpdir(), "uploads-")), "store");
});

afterEach(async () => {
    await kernel.stop();
    Route.clear();
    await rm(join(directory, ".."), { recursive: true, force: true });
});

describe("save", () => {
    it("creates the directory at boot", async () => {
        await setup();
        expect(await readdir(directory)).toEqual([]);
    });

    it("stores the file under a generated name and answers 201", async () => {
        await setup();

        const response = await upload(PNG, "image/png");
        const stored = await storedFile(response);

        expect(response.status).toBe(201);
        expect(stored.name).toMatch(/^[0-9a-f-]{36}\.png$/);
        expect(stored.type).toBe("image/png");
        expect(stored.size).toBe(PNG.length);
        expect(await readFile(join(directory, stored.name))).toEqual(PNG);
        expect(await readdir(directory)).toEqual([stored.name]);
    });

    it("never uses a client-supplied name or extension", async () => {
        await setup();

        const response = await fetch(base, {
            method: "POST",
            headers: {
                "content-type": "image/png",
                "content-disposition": 'attachment; filename="../../evil.php"',
            },
            body: PNG,
        });
        const stored = await storedFile(response);

        expect(stored.name).not.toContain("evil");
        expect(stored.name.endsWith(".png")).toBe(true);
    });

    it("ignores Content-Type parameters and case", async () => {
        await setup();
        expect((await upload("hello", "TEXT/Plain; charset=utf-8")).status)
            .toBe(201);
    });

    it("answers 415 for a missing or disallowed type", async () => {
        await setup();

        for (const type of [undefined, "text/html", "image/svg+xml", "constructor"]) {
            const response = await upload(PNG, type);

            expect(response.status).toBe(415);
        }

        expect(await readdir(directory)).toEqual([]);
    });

    it("answers 415 when content does not match the declared type", async () => {
        await setup();

        expect((await upload("<script>alert(1)</script>", "image/png")).status)
            .toBe(415);
        expect((await upload(PNG, "application/pdf")).status).toBe(415);
        expect((await upload("ab", "image/png")).status).toBe(415);
        expect(await readdir(directory)).toEqual([]);
    });

    it("accepts a signature-checked file", async () => {
        await setup();
        expect((await upload(PDF, "application/pdf")).status).toBe(201);
    });

    it.each([
        {
            type: "image/jpeg",
            extension: ".jpg",
            body: Buffer.from([0xff, 0xd8, 0xff, 0x00]),
        },
        {
            type: "image/gif",
            extension: ".gif",
            body: Buffer.from("GIF87a content"),
        },
        {
            type: "image/gif",
            extension: ".gif",
            body: Buffer.from("GIF89a content"),
        },
        {
            type: "image/webp",
            extension: ".webp",
            body: Buffer.concat([
                Buffer.from("RIFF"),
                Buffer.from([0x04, 0x00, 0x00, 0x00]),
                Buffer.from("WEBP"),
            ]),
        },
    ])("accepts a valid $type signature", async ({ type, extension, body }) => {
        await setup({ allowedTypes: { [type]: extension } });

        expect((await upload(body, type)).status).toBe(201);
    });

    it.each([
        {
            type: "image/jpeg",
            extension: ".jpg",
            body: Buffer.from([0xff, 0xd8]),
        },
        {
            type: "image/jpeg",
            extension: ".jpg",
            body: Buffer.from([0xff, 0xd8, 0x00]),
        },
        {
            type: "image/gif",
            extension: ".gif",
            body: Buffer.from("GIF99a content"),
        },
        {
            type: "image/webp",
            extension: ".webp",
            body: Buffer.from("RIFF"),
        },
        {
            type: "image/webp",
            extension: ".webp",
            body: Buffer.concat([
                Buffer.from("NOPE"),
                Buffer.alloc(4),
                Buffer.from("WEBP"),
            ]),
        },
        {
            type: "image/webp",
            extension: ".webp",
            body: Buffer.concat([
                Buffer.from("RIFF"),
                Buffer.alloc(4),
                Buffer.from("NOPE"),
            ]),
        },
    ])("rejects an invalid $type signature", async ({ type, extension, body }) => {
        await setup({ allowedTypes: { [type]: extension } });

        expect((await upload(body, type)).status).toBe(415);
        expect(await readdir(directory)).toEqual([]);
    });

    it("accepts a valid body when Content-Length is not numeric", async () => {
        await setup();

        const response = await uploads.save(rawContext(
            {
                "content-type": "text/plain",
                "content-length": "unknown",
            },
            (async function* () {
                yield Buffer.from("hello");
            })(),
        ));

        expect(response.status).toBe(201);
    });

    it("returns 400 and removes partial files when the client disconnects", async () => {
        await setup();
        const interrupted = Object.assign(
            new Error("client disconnected"),
            { code: "ECONNRESET" },
        );

        const response = await uploads.save(rawContext(
            { "content-type": "text/plain" },
            (async function* () {
                yield Buffer.from("partial");
                throw interrupted;
            })(),
        ));

        expect(response.status).toBe(400);
        expect(await readdir(directory)).toEqual([]);
    });

    it("answers 413 from Content-Length without storing anything", async () => {
        await setup({ maxFileSizeBytes: 20 });

        const response = await upload(Buffer.alloc(21, 0x61), "text/plain");

        expect(response.status).toBe(413);
        expect(await readdir(directory)).toEqual([]);
    });

    it("answers 413 for a chunked body that grows past the limit and cleans up", async () => {
        await setup({ maxFileSizeBytes: 20 });

        const status = await new Promise<number>((resolve, reject) => {
            const address = new URL(base);
            const req = request({
                host: address.hostname,
                port: address.port,
                path: address.pathname,
                method: "POST",
                headers: {
                    "content-type": "text/plain",
                    "transfer-encoding": "chunked",
                },
            }, (res) => {
                res.resume();
                resolve(res.statusCode ?? 0);
            });

            req.on("error", reject);
            req.write("a".repeat(15));
            req.write("a".repeat(15));
            req.end();
        });

        expect(status).toBe(413);
        expect(await readdir(directory)).toEqual([]);
    });

    it("answers 400 for an empty file", async () => {
        await setup();
        expect((await upload("", "text/plain")).status).toBe(400);
        expect(await readdir(directory)).toEqual([]);
    });
});

describe("serve", () => {
    async function store(): Promise<StoredFile> {
        return storedFile(await upload(PNG, "image/png"));
    }

    it("streams the file with safe headers", async () => {
        await setup();

        const stored = await store();
        const response = await fetch(`${base}/${stored.name}`);

        expect(response.status).toBe(200);
        expect(response.headers.get("content-type")).toBe("image/png");
        expect(response.headers.get("content-length")).toBe(String(PNG.length));
        expect(response.headers.get("x-content-type-options")).toBe("nosniff");
        expect(response.headers.get("content-security-policy")).toContain(
            "default-src 'none'",
        );
        expect(Buffer.from(await response.arrayBuffer())).toEqual(PNG);
    });

    it("supports HEAD without a body", async () => {
        await setup();

        const stored = await store();
        const response = await fetch(`${base}/${stored.name}`, { method: "HEAD" });

        expect(response.status).toBe(200);
        expect(response.headers.get("content-length")).toBe(String(PNG.length));
        expect((await response.arrayBuffer()).byteLength).toBe(0);
    });

    it("answers 404 for an unknown file", async () => {
        await setup();
        expect((await fetch(
            `${base}/123e4567-e89b-42d3-a456-426614174000.png`,
        )).status).toBe(404);
    });

    it.each([
        "..%2F..%2Fetc%2Fpasswd",
        "%2e%2e%2f%2e%2e%2fetc%2fpasswd",
        "..%5C..%5Cwindows",
        "..",
        ".hidden",
        "a.png",
        "123e4567-e89b-42d3-a456-426614174000.php",
        "123e4567-e89b-42d3-a456-426614174000.png%2F..",
        "123e4567-e89b-42d3-a456-426614174000.png.part",
    ])("answers 404 for %s", async (name) => {
        await setup();
        await writeFile(join(directory, "secret.txt"), "top secret");

        const response = await fetch(`${base}/${name}`);

        expect([400, 404]).toContain(response.status);
        expect(await response.text()).not.toContain("top secret");
    });

    it.skipIf(process.platform === "win32")(
        "does not follow a symbolic link planted in the directory",
        async () => {
            await setup();

            const target = join(directory, "..", "outside.txt");
            const name = "123e4567-e89b-42d3-a456-426614174000.txt";

            await writeFile(target, "outside");
            await symlink(target, join(directory, name));

            const response = await fetch(`${base}/${name}`);

            expect(response.status).toBe(404);
            expect(await response.text()).not.toContain("outside");
        },
    );

    it("does not serve a directory", async () => {
        await setup();
        await import("node:fs/promises").then(({ mkdir }) =>
            mkdir(join(directory, "123e4567-e89b-42d3-a456-426614174000.png")));

        expect((await fetch(
            `${base}/123e4567-e89b-42d3-a456-426614174000.png`,
        )).status).toBe(404);
    });

    it("refuses to serve an extension that is not allowed anymore", async () => {
        await setup({ allowedTypes: { "image/png": ".png" } });

        const name = "123e4567-e89b-42d3-a456-426614174000.pdf";

        await writeFile(join(directory, name), PDF);
        expect((await fetch(`${base}/${name}`)).status).toBe(404);
    });
});
