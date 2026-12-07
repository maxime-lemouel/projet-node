import type { ApiVersion } from "./types.js";

export function isApiVersion(value: string): value is ApiVersion {
    return /^v\d+$/.test(value);
}