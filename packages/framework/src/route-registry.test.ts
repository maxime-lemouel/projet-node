import { describe, expect, it } from "vitest";
import type { Controller, HttpMethod, Middleware } from "./types.js";
import { RouteRegistry, type RouteDefinition } from "./route-registry.js";

const controller: Controller = async () => ({
    format: "json",
    data: {},
});

const middleware: Middleware = async (_context, _next) => {
    throw new Error("Le registre ne doit jamais exécuter les middlewares");
};

function definition(
    method: HttpMethod,
    pattern: string,
    selectedController: Controller = controller,
    selectedMiddleware: readonly Middleware[] = [],
): RouteDefinition {
    return {
        method,
        pattern,
        controller: selectedController,
        middleware: selectedMiddleware,
        name: undefined,
        version: undefined,
    };
}

describe("RouteRegistry", () => {
    describe("cycle de vie", () => {
        it("refuse resolve avant finalize", () => {
            const registry = new RouteRegistry();

            expect(() => registry.resolve("GET", "/users")).toThrow(
                "Cannot resolve routes before finalize()",
            );
        });

        it("refuse register après finalize", () => {
            const registry = new RouteRegistry();
            registry.finalize();

            expect(() => registry.register(definition("GET", "/users"))).toThrow(
                "Cannot register a route after finalize(); call clear() first",
            );
        });

        it("refuse un second finalize", () => {
            const registry = new RouteRegistry();
            registry.finalize();

            expect(() => registry.finalize()).toThrow(
                "RouteRegistry is already finalized",
            );
        });

        it("clear remet le registre à zéro et permet un nouveau cycle", () => {
            const registry = new RouteRegistry();

            registry.register(definition("GET", "/users"));
            registry.finalize();
            registry.clear();

            expect(() => registry.resolve("GET", "/users")).toThrow(
                "Cannot resolve routes before finalize()",
            );

            registry.register(definition("POST", "/posts"));
            registry.finalize();

            expect(registry.resolve("POST", "/posts").type).toBe("matched");
            expect(registry.resolve("GET", "/users").type).toBe("not_found");
        });
    });

    describe("register et finalize", () => {
        it("stocke controller et middlewares sans les exécuter", () => {
            const registry = new RouteRegistry();
            registry.register(definition("GET", "/users", controller, [middleware]));
            registry.finalize();

            const result = registry.resolve("GET", "/users");

            expect(result.type).toBe("matched");

            if (result.type === "matched") {
                expect(result.route.controller).toBe(controller);
                expect(result.route.middleware).toEqual([middleware]);
            }
        });

        it("accepte un registre vide", () => {
            const registry = new RouteRegistry();
            registry.finalize();

            expect(registry.resolve("GET", "/users")).toEqual({
                type: "not_found",
            });
        });

        it("détecte un doublon exact à finalize avec les deux motifs", () => {
            const registry = new RouteRegistry();

            registry.register(definition("GET", "/users/{id}"));
            registry.register(definition("GET", "/users/{id}"));

            expect(() => registry.finalize()).toThrow(
                'Duplicate route for method GET: "/users/{id}" and "/users/{id}"',
            );
        });

        it("détecte un doublon dont seul le nom du paramètre diffère", () => {
            const registry = new RouteRegistry();

            registry.register(definition("GET", "/users/{id}"));
            registry.register(definition("GET", "/users/{userId}"));

            expect(() => registry.finalize()).toThrow(
                'Duplicate route for method GET: "/users/{id}" and "/users/{userId}"',
            );
        });

        it("détecte les doublons en conservant le suffixe du paramètre", () => {
            const registry = new RouteRegistry();

            registry.register(definition("GET", "/files/{name}.json"));
            registry.register(definition("GET", "/files/{file}.json"));

            expect(() => registry.finalize()).toThrow("Duplicate route");
        });

        it("autorise le même motif avec deux méthodes différentes", () => {
            const registry = new RouteRegistry();

            registry.register(definition("GET", "/users/{id}"));
            registry.register(definition("POST", "/users/{userId}"));
            registry.finalize();

            expect(registry.resolve("GET", "/users/1").type).toBe("matched");
            expect(registry.resolve("POST", "/users/1").type).toBe("matched");
        });

        it("détecte les erreurs de compilation pendant finalize", () => {
            const registry = new RouteRegistry();
            registry.register(definition("GET", "/users/{id"));

            expect(() => registry.finalize()).toThrow(
                'Invalid route pattern "/users/{id": unclosed parameter',
            );
        });

        it("permet de corriger les déclarations après un échec de finalize via clear", () => {
            const registry = new RouteRegistry();
            registry.register(definition("GET", "/users/{id}"));
            registry.register(definition("GET", "/users/{name}"));

            expect(() => registry.finalize()).toThrow("Duplicate route");

            registry.clear();
            registry.register(definition("GET", "/users/{id}"));
            registry.finalize();

            expect(registry.resolve("GET", "/users/42").type).toBe("matched");
        });
    });

    describe("résolution statique", () => {
        it("résout un chemin statique exact", () => {
            const registry = new RouteRegistry();
            registry.register(definition("GET", "/users"));
            registry.finalize();

            const result = registry.resolve("GET", "/users");

            expect(result.type).toBe("matched");

            if (result.type === "matched") {
                expect(result.params).toEqual({});
                expect(result.route.pattern.source).toBe("/users");
            }
        });

        it("résout la racine", () => {
            const registry = new RouteRegistry();
            registry.register(definition("GET", "/"));
            registry.finalize();

            expect(registry.resolve("GET", "/").type).toBe("matched");
        });

        it("ne confond pas les chemins statiques proches", () => {
            const registry = new RouteRegistry();
            registry.register(definition("GET", "/users"));
            registry.finalize();

            expect(registry.resolve("GET", "/Users").type).toBe("not_found");
            expect(registry.resolve("GET", "/users/").type).toBe("not_found");
        });

        it("donne la priorité au statique sur le dynamique même si le statique est déclaré après", () => {
            const registry = new RouteRegistry();

            registry.register(definition("GET", "/users/{id}"));
            registry.register(definition("GET", "/users/me"));
            registry.finalize();

            const result = registry.resolve("GET", "/users/me");

            expect(result.type).toBe("matched");

            if (result.type === "matched") {
                expect(result.route.pattern.source).toBe("/users/me");
                expect(result.params).toEqual({});
            }
        });
    });

    describe("résolution dynamique", () => {
        it("résout un paramètre et renvoie ses valeurs", () => {
            const registry = new RouteRegistry();
            registry.register(definition("GET", "/users/{id}"));
            registry.finalize();

            const result = registry.resolve("GET", "/users/42");

            expect(result.type).toBe("matched");

            if (result.type === "matched") {
                expect(result.params).toEqual({ id: "42" });
            }
        });

        it("respecte l'ordre d'enregistrement entre motifs dynamiques", () => {
            const registry = new RouteRegistry();

            registry.register(definition("GET", "/{first}/posts"));
            registry.register(definition("GET", "/users/{second}"));
            registry.finalize();

            const result = registry.resolve("GET", "/users/posts");

            expect(result.type).toBe("matched");

            if (result.type === "matched") {
                expect(result.route.pattern.source).toBe("/{first}/posts");
                expect(result.params).toEqual({ first: "users" });
            }
        });

        it("résout un wildcard", () => {
            const registry = new RouteRegistry();
            registry.register(definition("GET", "/files/{path*}"));
            registry.finalize();

            const result = registry.resolve("GET", "/files/a/b.txt");

            expect(result.type).toBe("matched");

            if (result.type === "matched") {
                expect(result.params).toEqual({ path: "a/b.txt" });
            }
        });

        it("fusionne les dynamiques fixes et wildcards selon leur ordre", () => {
            const registry = new RouteRegistry();

            registry.register(definition("GET", "/files/{path*}"));
            registry.register(definition("GET", "/{first}/{second}"));
            registry.finalize();

            const result = registry.resolve("GET", "/files/a");

            expect(result.type).toBe("matched");

            if (result.type === "matched") {
                expect(result.route.pattern.source).toBe("/files/{path*}");
            }
        });

        it("ignore les dynamiques ayant un autre nombre de segments", () => {
            const registry = new RouteRegistry();
            registry.register(definition("GET", "/users/{id}/posts"));
            registry.register(definition("GET", "/users/{id}"));
            registry.finalize();

            expect(registry.resolve("GET", "/users/42").type).toBe("matched");
        });

        it("renvoie not_found pour un chemin mal encodé ou contenant un octet nul", () => {
            const registry = new RouteRegistry();
            registry.register(definition("GET", "/users/{id}"));
            registry.finalize();

            expect(registry.resolve("GET", "/users/%ZZ")).toEqual({ type: "not_found" });
            expect(registry.resolve("GET", "/users/%00")).toEqual({ type: "not_found" });
        });
    });

    describe("méthodes HTTP et Allow", () => {
        it("renvoie method_not_allowed avec les méthodes triées", () => {
            const registry = new RouteRegistry();

            registry.register(definition("POST", "/users"));
            registry.register(definition("GET", "/users"));
            registry.register(definition("DELETE", "/users"));
            registry.finalize();

            expect(registry.resolve("PATCH", "/users")).toEqual({
                type: "method_not_allowed",
                allow: ["DELETE", "GET", "POST"],
            });
        });

        it("déduplique Allow entre motifs statiques et dynamiques", () => {
            const registry = new RouteRegistry();

            registry.register(definition("GET", "/users/me"));
            registry.register(definition("GET", "/users/{id}"));
            registry.register(definition("POST", "/users/{userId}"));
            registry.finalize();

            expect(registry.resolve("PATCH", "/users/me")).toEqual({
                type: "method_not_allowed",
                allow: ["GET", "POST"],
            });
        });

        it("renvoie not_found si aucun motif ne correspond au chemin", () => {
            const registry = new RouteRegistry();
            registry.register(definition("GET", "/users/{id}"));
            registry.finalize();

            expect(registry.resolve("GET", "/posts/1")).toEqual({
                type: "not_found",
            });
        });

        it("ne synthétise ni HEAD ni OPTIONS", () => {
            const registry = new RouteRegistry();
            registry.register(definition("GET", "/users"));
            registry.finalize();

            expect(registry.resolve("HEAD", "/users")).toEqual({
                type: "method_not_allowed",
                allow: ["GET"],
            });
            expect(registry.resolve("OPTIONS", "/users")).toEqual({
                type: "method_not_allowed",
                allow: ["GET"],
            });
        });

        it("une route dynamique de la méthode demandée peut être choisie si le statique n'a pas cette méthode", () => {
            const registry = new RouteRegistry();

            registry.register(definition("GET", "/users/me"));
            registry.register(definition("POST", "/users/{id}"));
            registry.finalize();

            const result = registry.resolve("POST", "/users/me");

            expect(result.type).toBe("matched");

            if (result.type === "matched") {
                expect(result.route.method).toBe("POST");
                expect(result.route.pattern.source).toBe("/users/{id}");
            }
        });

        it("conserve le nom et la version de la route enregistrée", () => {
            const registry = new RouteRegistry();

            registry.register({
                ...definition("GET", "/v1/users"),
                name: "users.list",
                version: "v1",
            });

            registry.finalize();

            const result = registry.resolve("GET", "/v1/users");

            expect(result.type).toBe("matched");

            if (result.type === "matched") {
                expect(result.route.name).toBe("users.list");
                expect(result.route.version).toBe("v1");
            }
        });
    });
});
