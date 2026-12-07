import { describe, expect, it } from "vitest";
import { compilePattern } from "./route-pattern.js";
import { Router } from "./router.js";
import type { Controller, Middleware } from "./types.js";

const controller: Controller = async () => ({
    format: "json",
    data: {},
});

describe("Router", () => {
    describe("déclarations", () => {
        it("déclare les méthodes HTTP", () => {
            const router = new Router();

            router.get("/get", controller);
            router.post("/post", controller);
            router.put("/put", controller);
            router.patch("/patch", controller);
            router.delete("/delete", controller);
            router.head("/head", controller);
            router.options("/options", controller);

            router.finalize("v1");

            expect(router.resolve("GET", "/v1/get").type).toBe("matched");
            expect(router.resolve("POST", "/v1/post").type).toBe("matched");
            expect(router.resolve("PUT", "/v1/put").type).toBe("matched");
            expect(router.resolve("PATCH", "/v1/patch").type).toBe("matched");
            expect(router.resolve("DELETE", "/v1/delete").type).toBe("matched");
            expect(router.resolve("HEAD", "/v1/head").type).toBe("matched");
            expect(router.resolve("OPTIONS", "/v1/options").type).toBe("matched");
        });

        it("refuse les déclarations après finalize", () => {
            const router = new Router();

            router.finalize("v1");

            expect(() => router.get("/users", controller)).toThrow(
                "Cannot declare a route after finalize()",
            );
        });
    });

    describe("groupes", () => {
        it("compose les préfixes des groupes imbriqués", () => {
            const router = new Router();

            router.group({ prefix: "/api" }, () => {
                router.group({ prefix: "/admin" }, () => {
                    router.get("/users", controller);
                });
            });

            router.finalize("v1");

            expect(
                router.resolve("GET", "/v1/api/admin/users").type,
            ).toBe("matched");
        });

        it("restaure le contexte après une exception du callback", () => {
            const router = new Router();

            expect(() => {
                router.group({ prefix: "/broken" }, () => {
                    router.get("/inside", controller);
                    throw new Error("group failure");
                });
            }).toThrow("group failure");

            router.get("/outside", controller);
            router.finalize("v1");

            expect(router.resolve("GET", "/v1/outside").type).toBe("matched");
            expect(router.resolve("GET", "/v1/broken/inside").type).toBe(
                "not_found",
            );
        });

        it("cumule les middlewares dans l'ordre parent, enfant, route", () => {
            const router = new Router();
            const parentMiddleware: Middleware = async (_context, next) => next(_context);
            const childMiddleware: Middleware = async (_context, next) => next(_context);
            const routeMiddleware: Middleware = async (_context, next) => next(_context);

            router.group({ middleware: [parentMiddleware] }, () => {
                router.group({ middleware: [childMiddleware] }, () => {
                    router.get("/users", controller)
                        .middleware(routeMiddleware);
                });
            });

            router.finalize("v1");

            const result = router.resolve("GET", "/v1/users");

            expect(result.type).toBe("matched");

            if (result.type === "matched") {
                expect(result.route.middleware).toEqual([
                    parentMiddleware,
                    childMiddleware,
                    routeMiddleware,
                ]);
            }
        });

        it("compose les préfixes de noms sans séparateur automatique", () => {
            const router = new Router();

            router.group({ namePrefix: "admin." }, () => {
                router.get("/users", controller).name("users.list");
            });

            router.finalize("v1");

            expect(router.url("admin.users.list")).toBe("/v1/users");
        });
    });

    describe("versions", () => {
        it("utilise la version par défaut", () => {
            const router = new Router();

            router.get("/users", controller);
            router.finalize("v1");

            expect(router.resolve("GET", "/v1/users").type).toBe("matched");
        });

        it("utilise la version définie sur le groupe", () => {
            const router = new Router();

            router.group({ version: "v2" }, () => {
                router.get("/users", controller);
            });

            router.finalize("v1");

            expect(router.resolve("GET", "/v2/users").type).toBe("matched");
        });

        it("permet à un groupe enfant de remplacer la version du parent", () => {
            const router = new Router();

            router.group({ version: "v2" }, () => {
                router.group({ version: "v3" }, () => {
                    router.get("/users", controller);
                });
            });

            router.finalize("v1");

            expect(router.resolve("GET", "/v3/users").type).toBe("matched");
        });

        it("permet à une route de remplacer la version du groupe", () => {
            const router = new Router();

            router.group({ version: "v2" }, () => {
                router.get("/users", controller).version("v3");
            });

            router.finalize("v1");

            expect(router.resolve("GET", "/v3/users").type).toBe("matched");
        });

        it("permet de déclarer une route sans version", () => {
            const router = new Router();

            router.get("/health", controller).unversioned();
            router.finalize("v1");

            expect(router.resolve("GET", "/health").type).toBe("matched");
            expect(router.resolve("GET", "/v1/health").type).toBe("not_found");
        });

        it("refuse une version invalide dans un groupe", () => {
            const router = new Router();

            expect(() => {
                router.group({ version: "version1" }, () => {
                    router.get("/users", controller);
                });
            }).toThrow('Invalid API version "version1"');
        });

        it("refuse une version invalide sur une route", () => {
            const router = new Router();

            expect(() => {
                router.get("/users", controller).version("version1");
            }).toThrow('Invalid API version "version1"');
        });
    });

    describe("noms", () => {
        it("génère une URL pour une route nommée", () => {
            const router = new Router();

            router.get("/users/{id}", controller).name("users.show");
            router.finalize("v1");

            expect(router.url("users.show", { id: 42 })).toBe("/v1/users/42");
        });

        it("refuse un nom vide", () => {
            const router = new Router();

            expect(() => {
                router.get("/users", controller).name("");
            }).toThrow("Route name cannot be empty");
        });

        it("détecte les noms en double à finalize", () => {
            const router = new Router();

            router.get("/users", controller).name("users");
            router.get("/members", controller).name("users");

            expect(() => router.finalize("v1")).toThrow(
                'Duplicate route name "users": "/v1/users" and "/v1/members"',
            );
        });

        it("n'ajoute pas automatiquement le préfixe de nom aux routes non nommées", () => {
            const router = new Router();

            router.group({ namePrefix: "admin." }, () => {
                router.get("/users", controller);
            });

            router.finalize("v1");

            expect(() => router.url("admin.users")).toThrow(
                'Unknown route name "admin.users".',
            );
        });
    });

    describe("génération d'URL", () => {
        it("génère une URL pour un paramètre simple", () => {
            const router = new Router();

            router.get("/users/{id}", controller).name("users.show");
            router.finalize("v1");

            expect(router.url("users.show", { id: "42" })).toBe(
                "/v1/users/42",
            );
        });

        it("encode les caractères spéciaux d'un paramètre", () => {
            const router = new Router();

            router.get("/users/{id}", controller).name("users.show");
            router.finalize("v1");

            const values = [
                "a b",
                "a/b",
                "a?b",
                "a#b",
                "a%b",
                "é",
                "東京",
            ];

            for (const value of values) {
                const url = router.url("users.show", { id: value });
                const result = router.resolve("GET", url);

                expect(result.type).toBe("matched");

                if (result.type === "matched") {
                    expect(result.params).toEqual({ id: value });
                }
            }
        });

        it("génère un paramètre avec suffixe", () => {
            const router = new Router();

            router.get("/files/{name}.json", controller).name("files.show");
            router.finalize("v1");

            expect(router.url("files.show", { name: "report" })).toBe(
                "/v1/files/report.json",
            );
        });

        it("génère un wildcard en encodant chaque segment", () => {
            const router = new Router();

            router.get("/files/{path*}", controller).name("files.show");
            router.finalize("v1");

            const url = router.url("files.show", {
                path: "documents/rapport final.pdf",
            });

            expect(url).toBe("/v1/files/documents/rapport%20final.pdf");

            const result = router.resolve("GET", url);

            expect(result.type).toBe("matched");

            if (result.type === "matched") {
                expect(result.params).toEqual({
                    path: "documents/rapport final.pdf",
                });
            }
        });

        it("refuse une valeur vide", () => {
            const router = new Router();

            router.get("/users/{id}", controller).name("users.show");
            router.finalize("v1");

            expect(() => router.url("users.show", { id: "" })).toThrow(
                'Route "users.show": invalid value for parameter "id".',
            );
        });

        it.each([".", "..", "\0"])(
            "refuse la valeur dangereuse %s",
            (value) => {
                const router = new Router();

                router.get("/users/{id}", controller).name("users.show");
                router.finalize("v1");

                expect(() => router.url("users.show", { id: value })).toThrow(
                    'Route "users.show": invalid value for parameter "id".',
                );
            },
        );

        it("refuse un wildcard contenant un segment vide", () => {
            const router = new Router();

            router.get("/files/{path*}", controller).name("files.show");
            router.finalize("v1");

            expect(() => {
                router.url("files.show", { path: "documents//report.pdf" });
            }).toThrow(
                'Route "files.show": invalid value for parameter "path".',
            );
        });

        it("refuse un wildcard contenant un segment relatif", () => {
            const router = new Router();

            router.get("/files/{path*}", controller).name("files.show");
            router.finalize("v1");

            expect(() => {
                router.url("files.show", { path: "documents/.." });
            }).toThrow(
                'Route "files.show": invalid value for parameter "path".',
            );
        });

        it("refuse un paramètre manquant", () => {
            const router = new Router();

            router.get("/users/{id}", controller).name("users.show");
            router.finalize("v1");

            expect(() => router.url("users.show")).toThrow(
                'Route "users.show": missing parameter "id".',
            );
        });

        it("refuse un paramètre supplémentaire", () => {
            const router = new Router();

            router.get("/users/{id}", controller).name("users.show");
            router.finalize("v1");

            expect(() => {
                router.url("users.show", { id: 1, extra: 2 });
            }).toThrow(
                'Route "users.show": extra parameter "extra".',
            );
        });

        it("refuse un nom inconnu", () => {
            const router = new Router();

            router.finalize("v1");

            expect(() => router.url("unknown")).toThrow(
                'Unknown route name "unknown".',
            );
        });

        it("refuse la génération avant finalize", () => {
            const router = new Router();

            expect(() => router.url("users.show")).toThrow(
                "Cannot generate URLs before finalize()",
            );
        });

        it("retourne / pour une route racine nommée et non versionnée", () => {
            const router = new Router();

            router.get("/", controller)
                .unversioned()
                .name("health");

            router.finalize("v1");

            expect(router.url("health")).toBe("/");
        });
    });

    describe("cycle de vie", () => {
        it("clear permet de déclarer et finaliser de nouvelles routes", () => {
            const router = new Router();

            router.get("/users", controller);
            router.finalize("v1");

            router.clear();

            router.get("/posts", controller);
            router.finalize("v2");

            expect(router.resolve("GET", "/v2/posts").type).toBe("matched");
            expect(router.resolve("GET", "/v1/users").type).toBe("not_found");
        });

        it("ne conserve pas le contexte d'un groupe après clear", () => {
            const router = new Router();

            router.group({ prefix: "/admin" }, () => {
                router.get("/users", controller);
            });

            router.clear();

            router.get("/users", controller);
            router.finalize("v1");

            expect(router.resolve("GET", "/v1/users").type).toBe("matched");
            expect(router.resolve("GET", "/v1/admin/users").type).toBe(
                "not_found",
            );
        });

        it("permet de corriger les déclarations après un échec de finalize", () => {
            const router = new Router();

            router.get("/users/", controller);

            expect(() => router.finalize("v1")).toThrow();

            router.clear();
            router.get("/users", controller);
            router.finalize("v1");

            expect(router.resolve("GET", "/v1/users").type).toBe("matched");
        });
    });
    describe("états interdits", () => {
        it("refuse un groupe après finalize", () => {
            const router = new Router();

            router.finalize("v1");

            expect(() => router.group({}, () => {})).toThrow(
                "Cannot declare a group after finalize()",
            );
        });

        it("refuse un second finalize", () => {
            const router = new Router();

            router.finalize("v1");

            expect(() => router.finalize("v1")).toThrow(
                "Router is already finalized",
            );
        });

        it("refuse une version par défaut que le type accepte mais pas le format", () => {
            const router = new Router();

            expect(() => router.finalize("v1.5")).toThrow(
                'Invalid default API version "v1.5"',
            );
        });

        it("refuse resolve avant finalize", () => {
            const router = new Router();

            expect(() => router.resolve("GET", "/v1/users")).toThrow(
                "Cannot resolve routes before finalize()",
            );
        });
    });

    describe("propriété aller-retour url / match", () => {
        it.each([
            ["/users/{id}", { id: "a b/c%d" }],
            ["/files/{name}.json", { name: "rapport final" }],
            ["/files/{path*}", { path: "dossier/sous dossier/f.txt" }],
            ["/users/{id}/posts/{postId}", { id: "42", postId: "é" }],
        ])("compilePattern(%s).match(url) redonne les paramètres", (pattern, params) => {
            const router = new Router();

            router.get(pattern, controller).name("route");
            router.finalize("v1");

            const url = router.url("route", params);

            expect(compilePattern(`/v1${pattern}`).match(url)).toEqual(params);
        });

        it("ne lit pas un paramètre hérité du prototype (constructor)", () => {
            const router = new Router();

            router.get("/items/{constructor}", controller).name("items.show");
            router.finalize("v1");

            expect(() => router.url("items.show")).toThrow(
                'Route "items.show": missing parameter "constructor".',
            );
        });
    });
});
