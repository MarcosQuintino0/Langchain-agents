import http from "node:http";

async function bodyOf(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const text = Buffer.concat(chunks).toString("utf8");
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function send(response, status, body, contentType = "application/json") {
  response.statusCode = status;
  if (body === null || body === undefined) return response.end();
  response.setHeader("content-type", contentType);
  response.end(contentType.includes("json") ? JSON.stringify(body) : String(body));
}

export async function startMockApi() {
  const state = { users: new Map(), nextId: 1, config: { enabled: false } };
  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, "http://localhost");
    if (request.method === "POST" && url.pathname === "/users") {
      const body = await bodyOf(request);
      if (!body || body.name === undefined || body.name === null || body.name === "")
        return send(response, 400, { error: "name required" });
      const id = state.nextId++;
      const user = { id, name: String(body.name), ...(body.admin === true ? { admin: true } : {}) };
      state.users.set(id, user);
      if (body.name === "persist-then-reject")
        return send(response, 400, { error: "rejected after persistence" });
      return send(response, 201, user);
    }
    if (request.method === "POST" && url.pathname === "/secure-users") {
      const body = await bodyOf(request);
      const id = state.nextId++;
      const user = { id, name: String(body?.name || "secure") };
      state.users.set(id, user);
      if (request.headers.authorization !== "Bearer valid")
        return send(response, 401, { error: "unauthorized" });
      return send(response, 201, user);
    }
    const userByNameMatch = /^\/users\/by-name\/(.+)$/.exec(url.pathname);
    if (userByNameMatch && request.method === "GET") {
      const name = decodeURIComponent(userByNameMatch[1]);
      const user = [...state.users.values()].find((item) => item.name === name);
      return user ? send(response, 200, user) : send(response, 404, { error: "not found" });
    }
    const userMatch = /^\/users\/(\d+)$/.exec(url.pathname);
    if (userMatch && request.method === "GET") {
      const user = state.users.get(Number(userMatch[1]));
      return user ? send(response, 200, user) : send(response, 404, { error: "not found" });
    }
    if (userMatch && request.method === "DELETE") {
      const deleted = state.users.delete(Number(userMatch[1]));
      if (!deleted)
        return send(response, 404, {
          error: "internal.EntityNotFoundException",
          message: "user not found",
        });
      return send(response, 204);
    }
    if (url.pathname === "/config" && request.method === "GET")
      return send(response, 200, state.config);
    if (url.pathname === "/config" && request.method === "PUT") {
      state.config = { ...(await bodyOf(request)) };
      return send(response, 200, state.config);
    }
    if (url.pathname === "/leak")
      return send(response, 500, { stackTrace: "at internal.Controller(run.js:10)" });
    if (url.pathname === "/secure") {
      if (request.headers.authorization !== "Bearer valid")
        return send(response, 401, { error: "unauthorized" });
      return send(response, 200, { ok: true });
    }
    return send(response, 404, { error: "route not found" });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    state,
    close: () =>
      new Promise((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      ),
  };
}
