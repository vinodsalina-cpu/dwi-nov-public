import { startBff } from "./index.js";

process.on("disconnect", () => process.exit(0));

try {
  const server = await startBff({ authToken: process.env.DWI_CONTEXT_TOKEN });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("The Project Context service has no TCP address.");
  console.log(`Project Context BFF listening on http://${address.address}:${address.port}`);
} catch (error) {
  console.error(error);
  process.disconnect?.();
  process.exitCode = 1;
}
