import { startSandbox } from "./server.js";

const port = Number(process.env.PORT || 4477);
const sandbox = await startSandbox(port);
console.log(`Sandbox job board running at ${sandbox.url}`);
