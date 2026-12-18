// Personal and client settings live in config.local.json (git-ignored); config.example.json shows the shape.

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const FILE = join(HERE, "config.local.json");

if (!existsSync(FILE)) throw new Error(`Missing ${FILE}. Copy config.example.json to config.local.json and fill it in.`);

const settings = JSON.parse(readFileSync(FILE, "utf8"));
settings.reposRoot = settings.reposRoot.replace(/^~(?=\/|$)/, homedir());

export default settings;
