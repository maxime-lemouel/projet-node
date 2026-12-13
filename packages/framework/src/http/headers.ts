export function lowerCaseHeaders(
    headers: Readonly<Record<string, string>>,
): Record<string, string> {
    return Object.fromEntries(
        Object.entries(headers).map(
            ([name, value]) => [name.toLowerCase(), value],
        ),
    );
}

/** Ajoute une valeur à l'en-tête Vary sans doublon ni écrasement. */
export function appendVary(
    headers: Readonly<Record<string, string>>,
    value: string,
): Record<string, string> {
    const result = lowerCaseHeaders(headers);
    const values = (result["vary"] ?? "")
        .split(",")
        .map((item) => item.trim())
        .filter((item) => item !== "");
    const present = values.some(
        (item) => item === "*" || item.toLowerCase() === value.toLowerCase(),
    );

    if (!present) {
        values.push(value);
    }

    result["vary"] = values.join(", ");
    return result;
}
