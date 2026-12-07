import { describe, expect, it } from "vitest";

import { validateFrameworkConfig } from "./config.js";
import type { FrameworkConfig } from "./types.js";

describe("validateFrameworkConfig", () => {
    const validConfig: FrameworkConfig = {
        server: {
            host: "0.0.0.0",
            port: 3000,
            shutdownTimeoutMs: 10000,
            trustProxy: false,
        },
        routing: {
            defaultVersion: "v1",
        },
    };

    it("accepts a valid configuration", () => {
        expect(() => {
            validateFrameworkConfig(validConfig);
        }).not.toThrow();
    });

    it("accepts port 0 for automatic port assignment", () => {
        const config: FrameworkConfig = {
            ...validConfig,
            server: {
                ...validConfig.server,
                port: 0,
            },
        };

        expect(() => {
            validateFrameworkConfig(config);
        }).not.toThrow();
    });

    it("accepts trustProxy set to true", () => {
        const config: FrameworkConfig = {
            ...validConfig,
            server: {
                ...validConfig.server,
                trustProxy: true,
            },
        };

        expect(() => {
            validateFrameworkConfig(config);
        }).not.toThrow();
    });

    it("rejects a configuration that is not an object", () => {
        expect(() => {
            validateFrameworkConfig(null);
        }).toThrow("config must be an object");
    });

    it("rejects an array as configuration", () => {
        expect(() => {
            validateFrameworkConfig([]);
        }).toThrow("config must be an object");
    });

    it("rejects a missing server section", () => {
        expect(() => {
            validateFrameworkConfig({
                routing: validConfig.routing,
            });
        }).toThrow("server must be an object");
    });

    it("rejects a string as server section", () => {
        expect(() => {
            validateFrameworkConfig({
                ...validConfig,
                server: "invalid",
            });
        }).toThrow("server must be an object");
    });

    it("rejects an empty host", () => {
        const config = {
            ...validConfig,
            server: {
                ...validConfig.server,
                host: "   ",
            },
        };

        expect(() => {
            validateFrameworkConfig(config);
        }).toThrow(
            "server.host must be a non-empty string",
        );
    });

    it("rejects a non-string host", () => {
        const config = {
            ...validConfig,
            server: {
                ...validConfig.server,
                host: 123,
            },
        };

        expect(() => {
            validateFrameworkConfig(config);
        }).toThrow(
            "server.host must be a non-empty string",
        );
    });

    it("rejects a negative port", () => {
        const config = {
            ...validConfig,
            server: {
                ...validConfig.server,
                port: -1,
            },
        };

        expect(() => {
            validateFrameworkConfig(config);
        }).toThrow(
            "server.port must be an integer between 0 and 65535",
        );
    });

    it("rejects a port greater than 65535", () => {
        const config = {
            ...validConfig,
            server: {
                ...validConfig.server,
                port: 65536,
            },
        };

        expect(() => {
            validateFrameworkConfig(config);
        }).toThrow(
            "server.port must be an integer between 0 and 65535",
        );
    });

    it("rejects a decimal port", () => {
        const config = {
            ...validConfig,
            server: {
                ...validConfig.server,
                port: 3000.5,
            },
        };

        expect(() => {
            validateFrameworkConfig(config);
        }).toThrow(
            "server.port must be an integer between 0 and 65535",
        );
    });

    it("rejects a string as port", () => {
        expect(() => {
            validateFrameworkConfig({
                ...validConfig,
                server: {
                    ...validConfig.server,
                    port: "3000",
                },
            });
        }).toThrow(
            "server.port must be an integer between 0 and 65535",
        );
    });

    it("rejects a missing shutdown timeout", () => {
        const config = {
            ...validConfig,
            server: {
                host: validConfig.server.host,
                port: validConfig.server.port,
                trustProxy: validConfig.server.trustProxy,
            },
        };

        expect(() => {
            validateFrameworkConfig(config);
        }).toThrow(
            "server.shutdownTimeoutMs must be a positive integer",
        );
    });

    it("rejects a zero shutdown timeout", () => {
        const config = {
            ...validConfig,
            server: {
                ...validConfig.server,
                shutdownTimeoutMs: 0,
            },
        };

        expect(() => {
            validateFrameworkConfig(config);
        }).toThrow(
            "server.shutdownTimeoutMs must be a positive integer",
        );
    });

    it("rejects a negative shutdown timeout", () => {
        const config = {
            ...validConfig,
            server: {
                ...validConfig.server,
                shutdownTimeoutMs: -100,
            },
        };

        expect(() => {
            validateFrameworkConfig(config);
        }).toThrow(
            "server.shutdownTimeoutMs must be a positive integer",
        );
    });

    it("rejects a decimal shutdown timeout", () => {
        const config = {
            ...validConfig,
            server: {
                ...validConfig.server,
                shutdownTimeoutMs: 100.5,
            },
        };

        expect(() => {
            validateFrameworkConfig(config);
        }).toThrow(
            "server.shutdownTimeoutMs must be a positive integer",
        );
    });

    it("rejects a string as shutdown timeout", () => {
        expect(() => {
            validateFrameworkConfig({
                ...validConfig,
                server: {
                    ...validConfig.server,
                    shutdownTimeoutMs: "10000",
                },
            });
        }).toThrow(
            "server.shutdownTimeoutMs must be a positive integer",
        );
    });

    it("rejects a missing trustProxy", () => {
        const config = {
            ...validConfig,
            server: {
                host: validConfig.server.host,
                port: validConfig.server.port,
                shutdownTimeoutMs: validConfig.server.shutdownTimeoutMs,
            },
        };

        expect(() => {
            validateFrameworkConfig(config);
        }).toThrow(
            "server.trustProxy must be a boolean",
        );
    });

    it("rejects a non-boolean trustProxy", () => {
        const config = {
            ...validConfig,
            server: {
                ...validConfig.server,
                trustProxy: "true",
            },
        };

        expect(() => {
            validateFrameworkConfig(config);
        }).toThrow(
            "server.trustProxy must be a boolean",
        );
    });

    it("rejects a missing routing section", () => {
        expect(() => {
            validateFrameworkConfig({
                server: validConfig.server,
            });
        }).toThrow("routing must be an object");
    });

    it("rejects an invalid default version", () => {
        const config = {
            ...validConfig,
            routing: {
                defaultVersion: "version1",
            },
        };

        expect(() => {
            validateFrameworkConfig(config);
        }).toThrow(
            "routing.defaultVersion must match the format v followed by an integer",
        );
    });

    it("rejects a non-string default version", () => {
        expect(() => {
            validateFrameworkConfig({
                ...validConfig,
                routing: {
                    defaultVersion: 1,
                },
            });
        }).toThrow(
            "routing.defaultVersion must match the format v followed by an integer",
        );
    });

    it("rejects a decimal default version", () => {
        expect(() => {
            validateFrameworkConfig({
                ...validConfig,
                routing: {
                    defaultVersion: "v1.5",
                },
            });
        }).toThrow(
            "routing.defaultVersion must match the format v followed by an integer",
        );
    });

    it("rejects a version without a number", () => {
        expect(() => {
            validateFrameworkConfig({
                ...validConfig,
                routing: {
                    defaultVersion: "v",
                },
            });
        }).toThrow(
            "routing.defaultVersion must match the format v followed by an integer",
        );
    });

    it("accepts additional configuration sections", () => {
        const config = {
            ...validConfig,
            cors: {
                enabled: true,
            },
            rateLimit: {
                enabled: true,
            },
        };

        expect(() => {
            validateFrameworkConfig(config);
        }).not.toThrow();
    });
});