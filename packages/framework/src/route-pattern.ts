export interface LiteralSegment {
    readonly type: "literal";
    readonly value: string;
}

export interface ParamSegment {
    readonly type: "param";
    readonly name: string;
    readonly suffix: string;
}

export interface WildcardSegment {
    readonly type: "wildcard";
    readonly name: string;
}

export type Segment = LiteralSegment | ParamSegment | WildcardSegment;

export interface PreparedPath {
    readonly raw: readonly string[];
    readonly decoded: readonly string[];
}

export interface CompiledPattern {
    readonly source: string;
    readonly segments: readonly Segment[];
    readonly paramNames: readonly string[];
    readonly isStatic: boolean;
    match(pathname: string): Record<string, string> | null;
    matchPreparedPath(path: PreparedPath): Record<string, string> | null;
}

function isLetter(character: string): boolean {
    const code = character.charCodeAt(0);

    return (
        (code >= 65 && code <= 90) ||
        (code >= 97 && code <= 122)
    );
}

function isDigit(character: string): boolean {
    const code = character.charCodeAt(0);

    return code >= 48 && code <= 57;
}

function isValidParameterName(name: string): boolean {
    if (name.length === 0 || name === "__proto__") {
        return false;
    }

    let firstCharacter = true;

    for (const character of name) {
        if (firstCharacter) {
            if (!isLetter(character) && character !== "_") {
                return false;
            }

            firstCharacter = false;
            continue;
        }

        if (
            !isLetter(character) &&
            !isDigit(character) &&
            character !== "_"
        ) {
            return false;
        }
    }

    return true;
}

function isForbiddenLiteralCharacter(character: string): boolean {
    return (
        character === "?" ||
        character === "#" ||
        character === "%" ||
        character === "\\" ||
        character === " "
    );
}

function containsForbiddenLiteralCharacter(value: string): boolean {
    for (const character of value) {
        if (isForbiddenLiteralCharacter(character)) {
            return true;
        }
    }

    return false;
}

function invalidPattern(source: string, issue: string): TypeError {
    return new TypeError(`Invalid route pattern "${source}": ${issue}`);
}

function validateLiteral(source: string, value: string): void {
    if (value === "." || value === "..") {
        throw invalidPattern(
            source,
            `"." and ".." segments are not allowed`,
        );
    }

    if (containsForbiddenLiteralCharacter(value)) {
        throw invalidPattern(source, "forbidden character");
    }
}

function parseSegment(source: string, segment: string): Segment {
    const openingBrace = segment.indexOf("{");

    if (openingBrace === -1) {
        if (segment.includes("}")) {
            throw invalidPattern(source, "unexpected closing brace");
        }

        validateLiteral(source, segment);

        return {
            type: "literal",
            value: segment,
        };
    }

    if (openingBrace !== 0) {
        throw invalidPattern(
            source,
            "parameter must start the segment",
        );
    }

    const closingBrace = segment.indexOf("}");

    if (closingBrace === -1) {
        throw invalidPattern(source, "unclosed parameter");
    }

    if (segment.indexOf("{", 1) !== -1) {
        throw invalidPattern(
            source,
            "only one parameter is allowed per segment",
        );
    }

    const parameterContent = segment.slice(1, closingBrace);
    const suffix = segment.slice(closingBrace + 1);

    if (parameterContent.length === 0) {
        throw invalidPattern(source, "parameter name is empty");
    }

    const wildcard = parameterContent.endsWith("*");
    const name = wildcard
        ? parameterContent.slice(0, -1)
        : parameterContent;

    if (!isValidParameterName(name)) {
        throw invalidPattern(source, "invalid parameter name");
    }

    if (segment.indexOf("}", closingBrace + 1) !== -1) {
        throw invalidPattern(source, "unexpected closing brace");
    }

    if (wildcard) {
        if (suffix.length > 0) {
            throw invalidPattern(source, "wildcard cannot have a suffix");
        }

        return {
            type: "wildcard",
            name,
        };
    }

    if (suffix.length > 0) {
        if (suffix[0] !== ".") {
            throw invalidPattern(
                source,
                "parameter suffix must start with '.'",
            );
        }

        if (containsForbiddenLiteralCharacter(suffix)) {
            throw invalidPattern(source, "invalid parameter suffix");
        }

        if (suffix === "." || suffix === "..") {
            throw invalidPattern(source, "invalid parameter suffix");
        }
    }

    return {
        type: "param",
        name,
        suffix,
    };
}

function containsEncodedSlash(value: string): boolean {
    for (let index = 0; index < value.length - 2; index += 1) {
        if (value.slice(index, index + 3).toLowerCase() === "%2f") {
            return true;
        }
    }

    return false;
}

/**
 * Découpe et décode un pathname une seule fois.
 * Retourne null pour un chemin relatif, un encodage invalide,
 * un segment vide ou un octet nul.
 */
export function preparePath(pathname: string): PreparedPath | null {
    if (pathname.length === 0 || pathname[0] !== "/") {
        return null;
    }

    const rawSegments = pathname === "/"
        ? []
        : pathname.slice(1).split("/");

    const decodedSegments: string[] = [];

    for (const rawSegment of rawSegments) {
        if (rawSegment.length === 0) {
            return null;
        }

        try {
            const decodedSegment = decodeURIComponent(rawSegment);

            if (decodedSegment.includes("\0")) {
                return null;
            }

            decodedSegments.push(decodedSegment);
        } catch {
            return null;
        }
    }

    return {
        raw: rawSegments,
        decoded: decodedSegments,
    };
}

function matchSegments(
    segments: readonly Segment[],
    rawSegments: readonly string[],
    decodedSegments: readonly string[],
): Record<string, string> | null {
    const params: Record<string, string> = {};
    let pathIndex = 0;

    for (const segment of segments) {
        if (segment.type === "wildcard") {
            if (pathIndex >= rawSegments.length) {
                return null;
            }

            const wildcardRawSegments = rawSegments.slice(pathIndex);
            const wildcardDecodedSegments = decodedSegments.slice(pathIndex);

            for (const rawSegment of wildcardRawSegments) {
                if (containsEncodedSlash(rawSegment)) {
                    return null;
                }
            }

            for (const decodedSegment of wildcardDecodedSegments) {
                if (decodedSegment === "." || decodedSegment === "..") {
                    return null;
                }
            }

            params[segment.name] = wildcardDecodedSegments.join("/");
            pathIndex = rawSegments.length;
            break;
        }

        const rawValue = rawSegments[pathIndex];
        const decodedValue = decodedSegments[pathIndex];

        if (rawValue === undefined || decodedValue === undefined) {
            return null;
        }

        if (segment.type === "literal") {
            if (rawValue !== segment.value) {
                return null;
            }
        } else {
            let parameterValue: string;

            if (segment.suffix.length > 0) {
                if (
                    !rawValue.endsWith(segment.suffix) ||
                    rawValue.length <= segment.suffix.length
                ) {
                    return null;
                }

                parameterValue = decodedValue.slice(
                    0,
                    -segment.suffix.length,
                );
            } else {
                parameterValue = decodedValue;
            }

            params[segment.name] = parameterValue;
        }

        pathIndex += 1;
    }

    if (pathIndex !== rawSegments.length) {
        return null;
    }

    return params;
}

export function compilePattern(source: string): CompiledPattern {
    if (source.length === 0 || source[0] !== "/") {
        throw invalidPattern(source, 'pattern must start with "/"');
    }

    if (source === "/") {
        return {
            source,
            segments: [],
            paramNames: [],
            isStatic: true,
            match(pathname: string): Record<string, string> | null {
                const prepared = preparePath(pathname);

                if (prepared === null) {
                    return null;
                }

                return matchSegments([], prepared.raw, prepared.decoded);
            },
            matchPreparedPath(path: PreparedPath): Record<string, string> | null {
                return matchSegments([], path.raw, path.decoded);
            },
        };
    }

    const rawSegments = source.slice(1).split("/");
    const segments: Segment[] = [];
    const paramNames: string[] = [];

    for (const [index, rawSegment] of rawSegments.entries()) {
        if (rawSegment.length === 0) {
            throw invalidPattern(source, "empty segment is not allowed");
        }

        const segment = parseSegment(source, rawSegment);

        if (
            segment.type === "wildcard" &&
            index !== rawSegments.length - 1
        ) {
            throw invalidPattern(
                source,
                "wildcard must be the last segment",
            );
        }

        if (segment.type === "param" || segment.type === "wildcard") {
            if (paramNames.includes(segment.name)) {
                throw invalidPattern(
                    source,
                    `duplicate parameter name "${segment.name}"`,
                );
            }

            paramNames.push(segment.name);
        }

        segments.push(segment);
    }

    const isStatic = paramNames.length === 0;

    return {
        source,
        segments,
        paramNames,
        isStatic,
        match(pathname: string): Record<string, string> | null {
            const prepared = preparePath(pathname);

            if (prepared === null) {
                return null;
            }

            return matchSegments(
                segments,
                prepared.raw,
                prepared.decoded,
            );
        },
        matchPreparedPath(path: PreparedPath): Record<string, string> | null {
            return matchSegments(segments, path.raw, path.decoded);
        },
    };
}
