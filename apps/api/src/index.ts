
import { createServer } from "node:http";

const port = Number(process.env["PORT"] ?? 3000);

const server = createServer((request, response) => {
    if (request.url === "/health") {
        response.writeHead(200, {
            "Content-Type": "application/json",
        });

        response.end(JSON.stringify({
            status: "ok",
        }));

        return;
    }

    response.writeHead(404, {
        "Content-Type": "application/json",
    });

    response.end(JSON.stringify({
        error: "Not Found",
    }));
});

server.listen(port, "0.0.0.0", () => {
    console.log(`API WSL2 hot reload on port ${port}`);
});
