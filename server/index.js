const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const crypto = require("crypto");
require("dotenv").config();

const app = express();

const PORT = process.env.PORT || 5000;
const CLIENT_ORIGIN = process.env.CLIENT_ORIGIN || "http://localhost:5173";
const MAIL_API_BASE = process.env.MAIL_API_BASE || "https://api.mail.tm";

app.use(
  helmet({
    crossOriginResourcePolicy: false
  })
);

app.use(
  cors({
    origin: CLIENT_ORIGIN,
    credentials: true
  })
);

app.use(express.json({ limit: "1mb" }));

const generalLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 120,
  standardHeaders: true,
  legacyHeaders: false
});

const createLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: "Too many email generation requests. Please wait a moment."
  }
});

app.use("/api", generalLimiter);

function getBearerToken(req) {
  const header = req.headers.authorization || "";
  if (!header.startsWith("Bearer ")) return null;
  return header.slice("Bearer ".length).trim();
}

function normalizeList(payload) {
  if (!payload) return [];
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload["hydra:member"])) return payload["hydra:member"];
  if (Array.isArray(payload.member)) return payload.member;
  if (Array.isArray(payload.items)) return payload.items;
  return [];
}

function randomUsername(length = 12) {
  return crypto
    .randomBytes(length)
    .toString("base64url")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .slice(0, length);
}

function randomPassword(length = 20) {
  const chars =
    "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*_-+=";

  let password = "";
  const bytes = crypto.randomBytes(length);

  for (let i = 0; i < length; i++) {
    password += chars[bytes[i] % chars.length];
  }

  return password;
}

function sanitizeUsername(value) {
  if (!value || typeof value !== "string") return "";

  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9._-]/g, "")
    .replace(/^[._-]+/, "")
    .replace(/[._-]+$/, "")
    .slice(0, 32);
}

async function mailApi(path, options = {}) {
  const { method = "GET", token, body } = options;

  const headers = {
    Accept: "application/json"
  };

  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const response = await fetch(`${MAIL_API_BASE}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });

  const text = await response.text();

  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }

  if (!response.ok) {
    const message =
      data?.["hydra:description"] ||
      data?.detail ||
      data?.message ||
      data?.error ||
      `Mail API request failed with status ${response.status}`;

    const err = new Error(message);
    err.status = response.status;
    err.data = data;
    throw err;
  }

  return data;
}

function sendError(res, error) {
  const status = error.status && Number.isInteger(error.status) ? error.status : 500;

  res.status(status).json({
    error: error.message || "Something went wrong"
  });
}

app.get("/api/health", (req, res) => {
  res.json({
    ok: true,
    service: "temporary-email-backend"
  });
});

app.get("/api/domains", async (req, res) => {
  try {
    const payload = await mailApi("/domains?page=1");
    const domains = normalizeList(payload)
      .filter((domain) => domain?.domain)
      .map((domain) => ({
        id: domain.id,
        domain: domain.domain,
        isActive: domain.isActive,
        isPrivate: domain.isPrivate
      }));

    res.json({ domains });
  } catch (error) {
    sendError(res, error);
  }
});

app.post("/api/email/generate", createLimiter, async (req, res) => {
  try {
    const requestedUsername = sanitizeUsername(req.body?.username);
    const requestedDomain = req.body?.domain;

    const domainsPayload = await mailApi("/domains?page=1");
    const domains = normalizeList(domainsPayload).filter((domain) => domain?.domain);

    if (!domains.length) {
      return res.status(503).json({
        error: "No temporary email domains are currently available."
      });
    }

    const activeDomains = domains.filter(
      (domain) => domain.isActive !== false && domain.isPrivate !== true
    );

    const availableDomains = activeDomains.length ? activeDomains : domains;

    const selectedDomain =
      availableDomains.find((domain) => domain.domain === requestedDomain) ||
      availableDomains[0];

    const password = randomPassword();

    let account = null;
    let address = null;
    let lastError = null;

    const maxAttempts = requestedUsername ? 1 : 5;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const username = requestedUsername || randomUsername(12 + attempt);
      address = `${username}@${selectedDomain.domain}`;

      try {
        account = await mailApi("/accounts", {
          method: "POST",
          body: {
            address,
            password
          }
        });

        break;
      } catch (error) {
        lastError = error;
      }
    }

    if (!account) {
      if (requestedUsername) {
        return res.status(409).json({
          error:
            lastError?.message ||
            "That email username is not available. Please try another one."
        });
      }

      throw lastError || new Error("Could not create a temporary email account.");
    }

    const tokenPayload = await mailApi("/token", {
      method: "POST",
      body: {
        address,
        password
      }
    });

    res.json({
      account: {
        id: account.id,
        address,
        password,
        token: tokenPayload.token,
        createdAt: account.createdAt || new Date().toISOString()
      }
    });
  } catch (error) {
    sendError(res, error);
  }
});

app.post("/api/email/login", async (req, res) => {
  try {
    const { address, password } = req.body || {};

    if (!address || !password) {
      return res.status(400).json({
        error: "Address and password are required."
      });
    }

    const tokenPayload = await mailApi("/token", {
      method: "POST",
      body: {
        address,
        password
      }
    });

    res.json({
      token: tokenPayload.token
    });
  } catch (error) {
    sendError(res, error);
  }
});

app.delete("/api/email/account", async (req, res) => {
  try {
    const token = getBearerToken(req);
    const { accountId } = req.body || {};

    if (!token) {
      return res.status(401).json({
        error: "Missing authorization token."
      });
    }

    if (!accountId) {
      return res.status(400).json({
        error: "Missing account ID."
      });
    }

    await mailApi(`/accounts/${encodeURIComponent(accountId)}`, {
      method: "DELETE",
      token
    });

    res.json({
      ok: true
    });
  } catch (error) {
    sendError(res, error);
  }
});

app.get("/api/messages", async (req, res) => {
  try {
    const token = getBearerToken(req);

    if (!token) {
      return res.status(401).json({
        error: "Missing authorization token."
      });
    }

    const payload = await mailApi("/messages?page=1", {
      token
    });

    const messages = normalizeList(payload).map((message) => ({
      id: message.id,
      subject: message.subject || "(No subject)",
      intro: message.intro || "",
      from: message.from || null,
      to: message.to || [],
      seen: Boolean(message.seen),
      hasAttachments: Boolean(message.hasAttachments),
      createdAt: message.createdAt
    }));

    res.json({
      messages
    });
  } catch (error) {
    sendError(res, error);
  }
});

app.get("/api/messages/:id", async (req, res) => {
  try {
    const token = getBearerToken(req);

    if (!token) {
      return res.status(401).json({
        error: "Missing authorization token."
      });
    }

    const message = await mailApi(`/messages/${encodeURIComponent(req.params.id)}`, {
      token
    });

    res.json({
      message
    });
  } catch (error) {
    sendError(res, error);
  }
});

app.delete("/api/messages/:id", async (req, res) => {
  try {
    const token = getBearerToken(req);

    if (!token) {
      return res.status(401).json({
        error: "Missing authorization token."
      });
    }

    await mailApi(`/messages/${encodeURIComponent(req.params.id)}`, {
      method: "DELETE",
      token
    });

    res.json({
      ok: true
    });
  } catch (error) {
    sendError(res, error);
  }
});

app.use((req, res) => {
  res.status(404).json({
    error: "Route not found"
  });
});

app.listen(PORT, () => {
  console.log(`Temporary email backend running on http://localhost:${PORT}`);
});