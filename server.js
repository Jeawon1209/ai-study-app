const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const generateQuiz = require("./api/generate.js");
const records = require("./api/records.js");

const PORT = 3001;
const PUBLIC_DIR = path.join(__dirname, "public");
const MAX_BODY_BYTES = 16 * 1024;
const MIME_TYPES = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
};

function loadLocalEnvironment() {
  const envFile = path.join(__dirname, ".env.local");
  const contents = fs.readFileSync(envFile, "utf8").replace(/^\uFEFF/, "");

  for (const line of contents.split(/\r?\n/)) {
    const match = line.match(/^\s*(?:export\s+)?([\w.-]+)\s*=\s*(.*?)\s*$/);
    if (!match) {
      continue;
    }

    const key = match[1];
    let value = match[2];

    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      if (value.startsWith('"')) {
        try {
          value = JSON.parse(value);
        } catch {
          throw new Error(`Invalid quoted value for ${key} in .env.local`);
        }
      } else {
        value = value.slice(1, -1);
      }
    } else {
      value = value.replace(/\s+#.*$/, "").trim();
    }

    if (process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

function sendJson(res, statusCode, payload) {
  res.statusCode = statusCode;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(payload));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let tooLarge = false;
    const chunks = [];

    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        tooLarge = true;
        return;
      }
      if (!tooLarge) {
        chunks.push(chunk);
      }
    });

    req.on("end", () => {
      if (tooLarge) {
        reject(Object.assign(new Error("Request body too large"), { statusCode: 413 }));
        return;
      }
      if (size === 0) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(Object.assign(new Error("Invalid JSON body"), { statusCode: 400 }));
      }
    });

    req.on("error", reject);
  });
}

async function servePublicFile(req, res, pathname) {
  let decodedPath;
  try {
    decodedPath = decodeURIComponent(pathname);
  } catch {
    res.statusCode = 404;
    res.end("Not Found");
    return;
  }

  const relativePath =
    decodedPath === "/" ? "index.html" : decodedPath.replace(/^[/\\]+/, "");
  const publicRoot = await fs.promises.realpath(PUBLIC_DIR);
  const requestedPath = path.resolve(publicRoot, relativePath);
  const rootPrefix = `${publicRoot}${path.sep}`.toLowerCase();

  if (
    requestedPath.toLowerCase() !== publicRoot.toLowerCase() &&
    !requestedPath.toLowerCase().startsWith(rootPrefix)
  ) {
    res.statusCode = 404;
    res.end("Not Found");
    return;
  }

  try {
    const realPath = await fs.promises.realpath(requestedPath);
    if (!realPath.toLowerCase().startsWith(rootPrefix)) {
      res.statusCode = 404;
      res.end("Not Found");
      return;
    }

    const stats = await fs.promises.stat(realPath);
    if (!stats.isFile()) {
      res.statusCode = 404;
      res.end("Not Found");
      return;
    }

    res.statusCode = 200;
    res.setHeader(
      "Content-Type",
      MIME_TYPES[path.extname(realPath).toLowerCase()] || "application/octet-stream"
    );
    res.setHeader("Content-Length", stats.size);
    if (req.method === "HEAD") {
      res.end();
      return;
    }
    fs.createReadStream(realPath).pipe(res);
  } catch (error) {
    if (["ENOENT", "ENOTDIR", "EACCES"].includes(error.code)) {
      res.statusCode = 404;
      res.end("Not Found");
      return;
    }
    throw error;
  }
}

async function handleRequest(req, res) {
  let pathname;
  try {
    pathname = new URL(req.url, "http://localhost").pathname;
  } catch {
    res.statusCode = 404;
    res.end("Not Found");
    return;
  }

  if (pathname === "/api/generate") {
    if (req.method === "POST") {
      try {
        req.body = await readJsonBody(req);
      } catch (error) {
        if (!error.statusCode) {
          throw error;
        }
        return sendJson(res, error.statusCode, {
          success: false,
          error:
            error.statusCode === 413
              ? "요청 내용이 너무 큽니다."
              : "JSON 요청 본문을 확인해 주세요.",
        });
      }
    }
    return generateQuiz(req, res);
  }

  if (pathname === "/api/records") {
    if (req.method === "POST") {
      try {
        req.body = await readJsonBody(req);
      } catch (error) {
        if (!error.statusCode) {
          throw error;
        }
        return sendJson(res, error.statusCode, {
          success: false,
          error:
            error.statusCode === 413
              ? "요청 내용이 너무 큽니다."
              : "JSON 요청 본문을 확인해 주세요.",
        });
      }
    }
    return records(req, res);
  }

  if (req.method !== "GET" && req.method !== "HEAD") {
    res.statusCode = 404;
    res.end("Not Found");
    return;
  }

  await servePublicFile(req, res, pathname);
}

try {
  loadLocalEnvironment();
} catch (error) {
  console.error("Could not load .env.local:", error.message);
  process.exitCode = 1;
  return;
}

const server = http.createServer((req, res) => {
  handleRequest(req, res).catch((error) => {
    console.error("Request failed:", error.message);
    if (!res.headersSent && !res.destroyed) {
      sendJson(res, 500, {
        success: false,
        error: "서버 오류가 발생했습니다.",
      });
    } else if (!res.destroyed) {
      res.destroy();
    }
  });
});

server.listen(PORT, () => {
  console.log(`Server listening at http://localhost:${PORT}`);
});
