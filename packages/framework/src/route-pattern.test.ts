import { describe, expect, it } from "vitest";
import { compilePattern, preparePath } from "./route-pattern.js";

describe("preparePath", () => {
    it("prépare la racine", () => {
        expect(preparePath("/")).toEqual({ raw: [], decoded: [] });
    });

    it("découpe et décode les segments une seule fois", () => {
        expect(preparePath("/users/Jean%20Dupont")).toEqual({
            raw: ["users", "Jean%20Dupont"],
            decoded: ["users", "Jean Dupont"],
        });
    });

    it.each(["", "users", "/users/", "/users//posts", "/%ZZ", "/%00"])(
        "renvoie null pour un chemin invalide : %s",
        (pathname) => {
            expect(preparePath(pathname)).toBeNull();
        },
    );
});

describe("compilePattern", () => {
    describe("compilation des motifs valides", () => {
        it("compile la racine", () => {
            const compiled = compilePattern("/");

            expect(compiled.source).toBe("/");
            expect(compiled.segments).toEqual([]);
            expect(compiled.paramNames).toEqual([]);
            expect(compiled.isStatic).toBe(true);
        });

        it("compile un motif statique", () => {
            const compiled = compilePattern("/users/posts");

            expect(compiled.segments).toEqual([
                { type: "literal", value: "users" },
                { type: "literal", value: "posts" },
            ]);
            expect(compiled.paramNames).toEqual([]);
            expect(compiled.isStatic).toBe(true);
        });

        it("refuse la racine / pour un motif non racine", () => {
            const compiled = compilePattern("/users");

            expect(compiled.match("/")).toBeNull();
        });

        it("compile un paramètre simple", () => {
            const compiled = compilePattern("/users/{id}");

            expect(compiled.segments).toEqual([
                { type: "literal", value: "users" },
                { type: "param", name: "id", suffix: "" },
            ]);
            expect(compiled.paramNames).toEqual(["id"]);
            expect(compiled.isStatic).toBe(false);
        });

        it("accepte les underscores et les chiffres après le premier caractère", () => {
            const compiled = compilePattern("/users/{user_id}/{user2}");

            expect(compiled.paramNames).toEqual(["user_id", "user2"]);
        });

        it("compile un paramètre avec une extension fixe", () => {
            const compiled = compilePattern("/files/{name}.json");

            expect(compiled.segments[1]).toEqual({
                type: "param",
                name: "name",
                suffix: ".json",
            });
        });

        it("compile un suffixe composé de plusieurs extensions", () => {
            const compiled = compilePattern("/files/{name}.tar.gz");

            expect(compiled.segments[1]).toEqual({
                type: "param",
                name: "name",
                suffix: ".tar.gz",
            });
        });

        it("compile plusieurs paramètres dans des segments distincts", () => {
            const compiled = compilePattern("/users/{id}/posts/{postId}");

            expect(compiled.paramNames).toEqual(["id", "postId"]);
            expect(compiled.isStatic).toBe(false);
        });

        it("compile un wildcard final", () => {
            const compiled = compilePattern("/files/{path*}");

            expect(compiled.segments[1]).toEqual({
                type: "wildcard",
                name: "path",
            });
            expect(compiled.paramNames).toEqual(["path"]);
        });
    });

    describe("erreurs de compilation", () => {
        it.each([
            ["", 'pattern must start with "/"'],
            ["users", 'pattern must start with "/"'],
            ["/users//posts", "empty segment is not allowed"],
            ["/users/", "empty segment is not allowed"],
            ["/.", '"." and ".." segments are not allowed'],
            ["/..", '"." and ".." segments are not allowed'],
            ["/users/../admin", '"." and ".." segments are not allowed'],
            ["/users/{}", "parameter name is empty"],
            ["/users/{id", "unclosed parameter"],
            ["/users/id}", "unexpected closing brace"],
            ["/users/{id}}", "unexpected closing brace"],
            ["/users/{name-id}", "invalid parameter name"],
            ["/users/{name?}", "invalid parameter name"],
            ["/users/{2name}", "invalid parameter name"],
            ["/users/{__proto__}", "invalid parameter name"],
            ["/users/{*}", "invalid parameter name"],
            ["/users/{id}/{id}", 'duplicate parameter name "id"'],
            ["/users/{id}.{format}", "only one parameter is allowed per segment"],
            ["/users/prefix-{id}", "parameter must start the segment"],
            ["/users/{id}-suffix", "parameter suffix must start with '.'"],
            ["/users/{id}.json?", "invalid parameter suffix"],
            ["/users/{id}.json#", "invalid parameter suffix"],
            ["/users/{id}.json%", "invalid parameter suffix"],
            ["/users/{id}.json\\", "invalid parameter suffix"],
            ["/users/{id}.json ", "invalid parameter suffix"],
            ["/users/{id}.", "invalid parameter suffix"],
            ["/users/{id}..", "invalid parameter suffix"],
            ["/users/{path*}/posts", "wildcard must be the last segment"],
            ["/files/{a*}/{b*}", "wildcard must be the last segment"],
            ["/files/{path*}/{path*}", "wildcard must be the last segment"],
            ["/files/{path*}.json", "wildcard cannot have a suffix"],
            ["/users/name?sort=1", "forbidden character"],
            ["/users/name#section", "forbidden character"],
            ["/users/100%", "forbidden character"],
            ["/users/a\\b", "forbidden character"],
            ["/users/Jean Dupont", "forbidden character"],
        ])("rejette %s avec le message attendu", (source, issue) => {
            expect(() => compilePattern(source)).toThrow(
                `Invalid route pattern "${source}": ${issue}`,
            );
        });
    });

    describe("matching de la racine et des chemins statiques", () => {
        it("fait correspondre la racine uniquement avec /", () => {
            const compiled = compilePattern("/");

            expect(compiled.match("/")).toEqual({});
            expect(compiled.match("/users")).toBeNull();
            expect(compiled.match("")).toBeNull();
            expect(compiled.match("//")).toBeNull();
        });

        it("fait correspondre un chemin statique exact", () => {
            const compiled = compilePattern("/users/posts");

            expect(compiled.match("/users/posts")).toEqual({});
            expect(compiled.match("/users")).toBeNull();
            expect(compiled.match("/users/posts/")).toBeNull();
            expect(compiled.match("/users/posts/42")).toBeNull();
        });

        it("respecte la casse des segments littéraux", () => {
            const compiled = compilePattern("/Users");

            expect(compiled.match("/Users")).toEqual({});
            expect(compiled.match("/users")).toBeNull();
        });
    });

    describe("matching des paramètres", () => {
        it("récupère un paramètre simple", () => {
            const compiled = compilePattern("/users/{id}");

            expect(compiled.match("/users/42")).toEqual({ id: "42" });
        });

        it("décode les espaces dans un paramètre", () => {
            const compiled = compilePattern("/users/{id}");

            expect(compiled.match("/users/Jean%20Dupont")).toEqual({
                id: "Jean Dupont",
            });
        });

        it("accepte %2F dans un paramètre simple", () => {
            const compiled = compilePattern("/users/{id}");

            expect(compiled.match("/users/a%2Fb")).toEqual({ id: "a/b" });
        });

        it("récupère un paramètre suivi d'une extension fixe", () => {
            const compiled = compilePattern("/files/{name}.json");

            expect(compiled.match("/files/test.json")).toEqual({ name: "test" });
        });

        it("décode le paramètre avant de retirer le suffixe fixe", () => {
            const compiled = compilePattern("/files/{name}.json");

            expect(compiled.match("/files/mon%20fichier.json")).toEqual({
                name: "mon fichier",
            });
        });

        it("refuse un paramètre vide avant une extension", () => {
            const compiled = compilePattern("/files/{name}.json");

            expect(compiled.match("/files/.json")).toBeNull();
        });

        it("récupère un paramètre avec une extension composée", () => {
            const compiled = compilePattern("/files/{name}.tar.gz");

            expect(compiled.match("/files/archive.tar.gz")).toEqual({ name: "archive" });
        });

        it("refuse un suffixe qui ne correspond pas exactement", () => {
            const compiled = compilePattern("/files/{name}.json");

            expect(compiled.match("/files/test.xml")).toBeNull();
            expect(compiled.match("/files/test.json.gz")).toBeNull();
        });

        it("récupère plusieurs paramètres dans l'ordre", () => {
            const compiled = compilePattern("/users/{id}/posts/{postId}");

            expect(compiled.match("/users/42/posts/100")).toEqual({
                id: "42",
                postId: "100",
            });
        });

        it("refuse un paramètre vide", () => {
            const compiled = compilePattern("/users/{id}");

            expect(compiled.match("/users/")).toBeNull();
        });

        it("refuse un paramètre manquant", () => {
            const compiled = compilePattern("/users/{id}");

            expect(compiled.match("/users")).toBeNull();
        });

        it("refuse un segment supplémentaire", () => {
            const compiled = compilePattern("/users/{id}");

            expect(compiled.match("/users/42/posts")).toBeNull();
        });

        it("refuse un slash final", () => {
            const compiled = compilePattern("/users/{id}");

            expect(compiled.match("/users/42/")).toBeNull();
        });

        it("refuse les doubles slash", () => {
            const compiled = compilePattern("/users/{id}");

            expect(compiled.match("/users//42")).toBeNull();
        });

        it("refuse un chemin relatif", () => {
            const compiled = compilePattern("/users/{id}");

            expect(compiled.match("users/42")).toBeNull();
        });
    });

    describe("matching des wildcards", () => {
        it("récupère plusieurs segments", () => {
            const compiled = compilePattern("/files/{path*}");

            expect(compiled.match("/files/a/b/c.txt")).toEqual({ path: "a/b/c.txt" });
        });

        it("récupère un seul segment", () => {
            const compiled = compilePattern("/files/{path*}");

            expect(compiled.match("/files/a")).toEqual({ path: "a" });
        });

        it("décode les espaces dans les segments du wildcard", () => {
            const compiled = compilePattern("/files/{path*}");

            expect(compiled.match("/files/mon%20dossier/mon%20fichier.txt")).toEqual({
                path: "mon dossier/mon fichier.txt",
            });
        });

        it("refuse un wildcard sans segment", () => {
            const compiled = compilePattern("/files/{path*}");

            expect(compiled.match("/files")).toBeNull();
        });

        it("refuse un wildcard avec un segment final vide", () => {
            const compiled = compilePattern("/files/{path*}");

            expect(compiled.match("/files/")).toBeNull();
            expect(compiled.match("/files/a/")).toBeNull();
        });

        it("refuse %2F dans un wildcard même dans un segment unique", () => {
            const compiled = compilePattern("/files/{path*}");

            expect(compiled.match("/files/a%2Fb")).toBeNull();
        });

        it("refuse %2F dans un wildcard contenant plusieurs segments", () => {
            const compiled = compilePattern("/files/{path*}");

            expect(compiled.match("/files/a%2Fb/c.txt")).toBeNull();
        });

        it("refuse %2f en minuscules dans un wildcard", () => {
            const compiled = compilePattern("/files/{path*}");

            expect(compiled.match("/files/a%2fb")).toBeNull();
        });

        it("refuse un segment wildcard décodé égal à .", () => {
            const compiled = compilePattern("/files/{path*}");

            expect(compiled.match("/files/%2E/secret")).toBeNull();
        });

        it("refuse un segment wildcard décodé égal à ..", () => {
            const compiled = compilePattern("/files/{path*}");

            expect(compiled.match("/files/%2E%2E/secret")).toBeNull();
        });

        it("accepte un segment contenant un point mais différent de . et ..", () => {
            const compiled = compilePattern("/files/{path*}");

            expect(compiled.match("/files/..hidden/secret")).toEqual({
                path: "..hidden/secret",
            });
        });
    });

    describe("encodage des chemins", () => {
        it("renvoie null pour un encodage invalide dans un paramètre", () => {
            const compiled = compilePattern("/users/{id}");

            expect(compiled.match("/users/%ZZ")).toBeNull();
        });

        it("renvoie null pour un encodage invalide dans un littéral", () => {
            const compiled = compilePattern("/users");

            expect(compiled.match("/us%ZZers")).toBeNull();
        });

        it("renvoie null pour un octet nul encodé dans un paramètre", () => {
            const compiled = compilePattern("/users/{id}");

            expect(compiled.match("/users/%00")).toBeNull();
        });

        it("renvoie null pour un octet nul encodé dans un littéral", () => {
            const compiled = compilePattern("/users");

            expect(compiled.match("/us%00ers")).toBeNull();
        });

        it("renvoie null pour un encodage invalide dans un wildcard", () => {
            const compiled = compilePattern("/files/{path*}");

            expect(compiled.match("/files/%ZZ")).toBeNull();
        });

        it("renvoie null pour un octet nul encodé dans un wildcard", () => {
            const compiled = compilePattern("/files/{path*}");

            expect(compiled.match("/files/%00")).toBeNull();
        });

        it("renvoie null pour un encodage invalide dans un suffixe de paramètre", () => {
            const compiled = compilePattern("/files/{name}.json");

            expect(compiled.match("/files/test%ZZ.json")).toBeNull();
        });
    });

    describe("matching avec un chemin préparé", () => {
        it("réutilise un chemin préparé pour un motif statique", () => {
            const compiled = compilePattern("/users");
            const prepared = preparePath("/users");

            expect(prepared).not.toBeNull();

            if (prepared === null) {
                throw new Error("Le chemin de test devrait être préparé");
            }

            expect(compiled.matchPreparedPath(prepared)).toEqual({});
        });

        it("réutilise un chemin préparé pour des paramètres", () => {
            const compiled = compilePattern("/users/{id}");
            const prepared = preparePath("/users/Jean%20Dupont");

            expect(prepared).not.toBeNull();

            if (prepared === null) {
                throw new Error("Le chemin de test devrait être préparé");
            }

            expect(compiled.matchPreparedPath(prepared)).toEqual({
                id: "Jean Dupont",
            });
        });

        it("réutilise un chemin préparé pour un wildcard", () => {
            const compiled = compilePattern("/files/{path*}");
            const prepared = preparePath("/files/a/b.txt");

            expect(prepared).not.toBeNull();

            if (prepared === null) {
                throw new Error("Le chemin de test devrait être préparé");
            }

            expect(compiled.matchPreparedPath(prepared)).toEqual({
                path: "a/b.txt",
            });
        });

        it("renvoie null si le chemin préparé ne correspond pas", () => {
            const compiled = compilePattern("/users/{id}");
            const prepared = preparePath("/posts/42");

            expect(prepared).not.toBeNull();

            if (prepared === null) {
                throw new Error("Le chemin de test devrait être préparé");
            }

            expect(compiled.matchPreparedPath(prepared)).toBeNull();
        });

        it("réutilise un chemin préparé pour la racine", () => {
            const compiled = compilePattern("/");
            const prepared = preparePath("/");

            expect(prepared).not.toBeNull();

            if (prepared === null) {
                throw new Error("Le chemin de test devrait être préparé");
            }

            expect(compiled.matchPreparedPath(prepared)).toEqual({});
        });
    });
});
