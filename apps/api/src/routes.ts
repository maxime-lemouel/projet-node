import { Route } from "@carnet/framework";

Route.get("/health", async () => ({
    format: "json",
    data: { status: "ok" },
}))
    .name("health")
    .unversioned();